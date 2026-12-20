// Renders the frames of a reel (the open photo's reduced copy through each look, and through the stock on top when one
// is set, grain off) one at a time in the background, in a WebGL context of its own, and hands each frame over as an
// ImageBitmap. Frames are rendered outwards from the strip's centre and at most a capped number are kept (frameQueue).
// Every await is followed by a check of the generation, which setReel, setPhoto, setOver and destroy bump, so a frame
// finished for a reel, photo or stock on top that is no longer current is closed instead of shown. setReel and setPhoto
// drop every frame; setOver is a refresh: the frames on screen become stale and each stays until its index gets a new
// bitmap (or is given up on, or dropped by the cap), and the stale ones left when the refresh has nothing more to render
// are dropped. A lost context is replaced by a fresh one; after three losses in a row the strip stops rendering until
// the next reel, photo or stock on top.

import type { LookRecipe } from '../../data/lookRecipes'
import type { CameraTransform } from '../../domain/dcp/cameraTransform'
import type { Look } from '../../domain/look/look'
import type { RenderRecipe } from '../../domain/recipe/layer'
import { stackRecipes, withoutGrain } from '../../domain/recipe/variants'
import { ContextLost, createRenderer, type Renderer, type SourceImage } from '../gl/renderer'
import { createFrameQueue, FRAME_CAP } from './frameQueue'

/** Context losses in a row after which rendering stops until the next setReel, setPhoto or setOver. */
const MAX_LOSSES_IN_A_ROW = 3

export interface StripTimings {
  /** Milliseconds from setReel (or setOver) to the first frame, to all frames in view, to the whole reel; null until
   *  reached. */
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
  /** The recipe drawn on top of every frame (null: none), at amount 0..1. Frames are rendered again; the ones on
   *  screen stay until their replacement arrives. */
  setOver(over: { recipe: RenderRecipe; amount: number } | null): void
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
  let over: { recipe: RenderRecipe; amount: number } | null = null
  /** The bitmaps the receiver holds, by frame index, rendered under the current generation. */
  const bitmaps = new Map<number, ImageBitmap>()
  /** The bitmaps the receiver holds from before the last refresh, by frame index; never an index of bitmaps. */
  const stale = new Map<number, ImageBitmap>()
  let listener: ((index: number, bitmap: ImageBitmap | null) => void) | null = null
  /** Bumped by setReel, setPhoto, setOver and destroy: work begun under an older generation is stale. */
  let generation = 0
  /** Generation of the rendering loop now running, or null when none runs. */
  let running: number | null = null
  let destroyed = false
  let lossesInARow = 0
  /** Set after too many losses in a row (or when no renderer can be made): nothing renders until the next generation. */
  let halted = false

  let startedAt = 0
  let firstFrameMs: number | null = null
  let visibleMs: number | null = null
  let reelMs: number | null = null
  let contextLosses = 0
  /** Frames rendered, or given up on, since the last setReel, setPhoto or setOver (frames dropped since included). */
  const done = new Set<number>()

  const report = (index: number, bitmap: ImageBitmap | null) => listener?.(index, bitmap)

  function dropFrames(): void {
    for (const [index, bitmap] of bitmaps) {
      report(index, null)
      bitmap.close()
    }
    bitmaps.clear()
    dropStale()
  }

  /** The receiver lets go of the stale bitmap of index, if there is one; it is then closed. */
  function dropStaleAt(index: number): void {
    const old = stale.get(index)
    if (!old) return
    stale.delete(index)
    report(index, null)
    old.close()
  }

  function dropStale(): void {
    for (const index of [...stale.keys()]) dropStaleAt(index)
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
    dropFrames()
    begin()
  }

  /** The frames on screen kept as stale until each is replaced, and every frame rendered again: a new generation. */
  function refresh(): void {
    for (const [index, bitmap] of bitmaps) stale.set(index, bitmap)
    bitmaps.clear()
    begin()
  }

  function begin(): void {
    generation++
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
      dropStaleAt(dropped)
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
      // The receiver has replaced the stale bitmap of this index with the new one.
      stale.get(index)?.close()
      stale.delete(index)
    } else {
      dropStaleAt(index)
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
          const drawn = over ? stackRecipes(recipe.recipe, over.recipe, over.amount) : recipe.recipe
          made.renderer.setRecipe(withoutGrain(drawn))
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
      // Nothing more to render for the current generation (or it halted): the frames not rendered again go.
      if (gen === generation) dropStale()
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

    setOver(next) {
      if (destroyed) return
      if (next === over || (next && over && next.recipe === over.recipe && next.amount === over.amount)) return
      over = next
      refresh()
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
