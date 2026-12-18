// Renders the frames of a reel (the open photo's reduced copy through each look, grain off) one at a time in the
// background, in a WebGL context of its own, and hands each frame over as an ImageBitmap. Frames are rendered outwards
// from the strip's centre and at most a capped number are kept (frameQueue). Every await is followed by a check of the
// generation, which setReel, setPhoto and destroy bump, so a frame finished for a reel or photo that is no longer
// current is closed instead of shown. A lost context is replaced by a fresh one; after three losses in a row the strip
// stops rendering until the next reel or photo.

import type { LookRecipe } from '../../data/lookRecipes'
import type { CameraTransform } from '../../domain/dcp/cameraTransform'
import type { Look } from '../../domain/look/look'
import { withoutGrain } from '../../domain/recipe/variants'
import { ContextLost, createRenderer, type Renderer, type SourceImage } from '../gl/renderer'
import { createFrameQueue, FRAME_CAP } from './frameQueue'

/** Context losses in a row after which rendering stops until the next setReel or setPhoto. */
const MAX_LOSSES_IN_A_ROW = 3

export interface StripTimings {
  /** Milliseconds from setReel to the first frame, to all frames in view, to the whole reel; null until reached. */
  firstFrameMs: number | null
  visibleMs: number | null
  reelMs: number | null
  /** Frames in the reel, and the size of each in device pixels (the reduced copy's size). */
  frames: number
  frameWidth: number
  frameHeight: number
  /** WebGL context losses since the strip renderer was made. */
  contextLosses: number
}

export interface StripRenderer {
  /** The reduced copy of the open photo and its camera transform; drops every frame. */
  setPhoto(image: SourceImage, camera: CameraTransform | null): void
  /** Starts rendering this reel around centre; inView frames either side of the centre count as "visible". Drops the frames of the previous reel. */
  setReel(frames: (Look | null)[], centre: number, inView: number): void
  setCentre(index: number): void
  /** bitmap null: the frame was dropped. The receiver owns the bitmap until it is told null, then the renderer closes it. */
  onFrame(cb: (index: number, bitmap: ImageBitmap | null) => void): void
  timings(): StripTimings
  /** Frees the context and every bitmap; a destroyed strip renderer is not reused. */
  destroy(): void
}

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas

function newRenderer(): { renderer: Renderer; canvas: AnyCanvas } {
  const canvas = document.createElement('canvas')
  return { renderer: createRenderer(canvas), canvas }
}

const nextAnimationFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()))

export function createStripRenderer(deps: {
  recipes: { get(look: Look | null): Promise<LookRecipe> }
  /** Default: createRenderer on a new canvas. */
  makeRenderer?: () => { renderer: Renderer; canvas: AnyCanvas }
  /** Default: createImageBitmap. */
  toBitmap?: (canvas: AnyCanvas) => Promise<ImageBitmap>
  /** Waited for after each frame; default: one animation frame. */
  pause?: () => Promise<void>
  now?: () => number
  cap?: number
}): StripRenderer {
  const makeRenderer = deps.makeRenderer ?? newRenderer
  const toBitmap = deps.toBitmap ?? ((canvas: AnyCanvas) => createImageBitmap(canvas))
  const pause = deps.pause ?? nextAnimationFrame
  const now = deps.now ?? (() => performance.now())
  const queue = createFrameQueue(deps.cap ?? FRAME_CAP)

  let photo: { image: SourceImage; camera: CameraTransform | null } | null = null
  let frames: (Look | null)[] | null = null
  let centre = 0
  let inView = 0
  let current: { renderer: Renderer; canvas: AnyCanvas } | null = null
  /** The bitmaps the receiver holds, by frame index. */
  const bitmaps = new Map<number, ImageBitmap>()
  let listener: ((index: number, bitmap: ImageBitmap | null) => void) | null = null
  /** Bumped by setReel, setPhoto and destroy: work begun under an older generation is stale. */
  let generation = 0
  /** Generation of the rendering loop now running, or null when none runs. */
  let running: number | null = null
  let destroyed = false
  let lossesInARow = 0
  /** Set after too many losses in a row (or when no renderer can be made): nothing renders until setReel or setPhoto. */
  let halted = false

  let startedAt = 0
  let firstFrameMs: number | null = null
  let visibleMs: number | null = null
  let reelMs: number | null = null
  let contextLosses = 0
  /** Frames rendered, or given up on, since the last setReel or setPhoto (frames dropped since included). */
  const done = new Set<number>()

  const report = (index: number, bitmap: ImageBitmap | null) => listener?.(index, bitmap)

  function dropFrames(): void {
    for (const [index, bitmap] of bitmaps) {
      report(index, null)
      bitmap.close()
    }
    bitmaps.clear()
  }

  function dropRenderer(): void {
    current?.renderer.destroy()
    current = null
  }

  /** The current renderer, made and given the photo when there is none. */
  function rendererNow(image: SourceImage, camera: CameraTransform | null): { renderer: Renderer; canvas: AnyCanvas } {
    if (current) return current
    const made = makeRenderer()
    try {
      made.renderer.setImage(image)
      made.renderer.setCamera(camera)
    } catch (e) {
      made.renderer.destroy()
      throw e
    }
    current = made
    return made
  }

  /** Every frame dropped and none rendered: a new generation, with its own timings. */
  function restart(): void {
    generation++
    dropFrames()
    halted = false
    lossesInARow = 0
    startedAt = now()
    firstFrameMs = visibleMs = reelMs = null
    done.clear()
    queue.reset(frames?.length ?? 0, centre)
    kick()
  }

  function kick(): void {
    if (destroyed || halted || !photo || !frames || running === generation) return
    void loop(generation, photo, frames)
  }

  /** Records a frame as rendered (bitmap null: given up on) and hands it over unless the cap drops it at once. */
  function finish(index: number, bitmap: ImageBitmap | null, count: number): void {
    done.add(index)
    let keep = bitmap !== null
    for (const dropped of queue.rendered(index)) {
      if (dropped === index) {
        // Finished after the centre moved away: the farthest frame, dropped before anyone saw it.
        bitmap?.close()
        keep = false
        continue
      }
      const old = bitmaps.get(dropped)
      if (!old) continue
      bitmaps.delete(dropped)
      report(dropped, null)
      old.close()
    }
    if (bitmap && keep) {
      bitmaps.set(index, bitmap)
      firstFrameMs ??= now() - startedAt
      report(index, bitmap)
    }
    const c = Math.min(Math.max(centre, 0), count - 1)
    let inViewDone = true
    for (let i = Math.max(0, c - inView); i <= Math.min(count - 1, c + inView); i++) inViewDone &&= done.has(i)
    if (inViewDone) visibleMs ??= now() - startedAt
    if (done.size === count) reelMs ??= now() - startedAt
  }

  async function loop(gen: number, shot: { image: SourceImage; camera: CameraTransform | null }, reel: (Look | null)[]): Promise<void> {
    running = gen
    try {
      for (let index = queue.next(); index !== null && gen === generation && !halted; index = queue.next()) {
        let recipe: LookRecipe
        try {
          recipe = await deps.recipes.get(reel[index])
        } catch {
          // The look's recipe could not be read: its frame keeps its title only.
          if (gen !== generation) return
          finish(index, null, reel.length)
          continue
        }
        if (gen !== generation) return

        let made: { renderer: Renderer; canvas: AnyCanvas }
        try {
          made = rendererNow(shot.image, shot.camera)
        } catch (e) {
          console.error('strip renderer: no renderer', e)
          halted = true
          return
        }
        let bitmap: ImageBitmap
        try {
          made.renderer.setRecipe(withoutGrain(recipe.recipe))
          made.renderer.render()
          // A lost context renders nothing without any error.
          if (made.renderer.isContextLost()) throw new ContextLost()
          bitmap = await toBitmap(made.canvas)
        } catch (e) {
          if (gen !== generation) return
          if (e instanceof ContextLost || made.renderer.isContextLost()) {
            contextLosses++
            if (current === made) dropRenderer()
            if (++lossesInARow >= MAX_LOSSES_IN_A_ROW) {
              halted = true
              return
            }
            // The same frame again, on a fresh renderer.
            await pause()
            continue
          }
          console.error('strip renderer: frame', index, e)
          finish(index, null, reel.length)
          continue
        }
        if (gen !== generation) {
          bitmap.close()
          return
        }
        lossesInARow = 0
        finish(index, bitmap, reel.length)
        await pause()
      }
    } finally {
      if (running === gen) running = null
    }
  }

  return {
    setPhoto(image, camera) {
      if (destroyed) return
      photo = { image, camera }
      if (current) {
        try {
          current.renderer.setImage(image)
          current.renderer.setCamera(camera)
        } catch {
          // A lost context that is not restored yet refuses the image: the loop makes a fresh renderer for it.
          dropRenderer()
        }
      }
      restart()
    },

    setReel(newFrames, newCentre, newInView) {
      if (destroyed) return
      frames = newFrames
      centre = newCentre
      inView = newInView
      restart()
    },

    setCentre(index) {
      if (destroyed) return
      centre = index
      queue.setCentre(index)
      kick()
    },

    onFrame(cb) {
      listener = cb
    },

    timings() {
      return {
        firstFrameMs,
        visibleMs,
        reelMs,
        frames: frames?.length ?? 0,
        frameWidth: photo?.image.width ?? 0,
        frameHeight: photo?.image.height ?? 0,
        contextLosses,
      }
    },

    destroy() {
      if (destroyed) return
      destroyed = true
      generation++
      dropFrames()
      dropRenderer()
      photo = null
      frames = null
    },
  }
}
