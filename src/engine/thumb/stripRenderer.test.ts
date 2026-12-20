import { describe, expect, it, vi } from 'vitest'
import type { LookRecipe } from '../../data/lookRecipes'
import type { Look } from '../../domain/look/look'
import { neutralLayer, type RenderRecipe } from '../../domain/recipe/layer'
import { stackRecipes, withoutGrain } from '../../domain/recipe/variants'
import { ContextLost, type Renderer, type SourceImage } from '../gl/renderer'
import { createStripRenderer } from './stripRenderer'

type FakeBitmap = { close: ReturnType<typeof vi.fn>; id: number }

const PHOTO: SourceImage = { width: 6, height: 4, data: new Uint16Array(6 * 4 * 3) }
const CAMERA = null

/** A recipe with grain, so the tests can see it removed. */
function grainyRecipe(): RenderRecipe {
  const layer = neutralLayer()
  return { layers: [{ ...layer, grain: { ...layer.grain, amount: 0.5 } }], tables: [], seed: 1, baseCurveEnabled: true }
}

const look = (id: string) => ({ id }) as Look

/** Lets every pending promise callback run. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function setup(options: { cap?: number; reject?: Set<string> } = {}) {
  let clock = 0
  /** Renders still to fail with ContextLost (thrown) before one succeeds. */
  let failRenders = 0
  /** Renders after which isContextLost() reports true. */
  let lostAfterRenders = 0
  const renderers: (Renderer & { [K in keyof Renderer]: ReturnType<typeof vi.fn> })[] = []
  const makeRenderer = vi.fn(() => {
    let lost = false
    const renderer = {
      setImage: vi.fn(),
      setCamera: vi.fn(),
      setRecipe: vi.fn(),
      render: vi.fn(() => {
        if (failRenders > 0) {
          failRenders--
          throw new ContextLost()
        }
        if (lostAfterRenders > 0) {
          lostAfterRenders--
          lost = true
        }
      }),
      readPixels: vi.fn(),
      isContextLost: vi.fn(() => lost),
      onContextRestored: vi.fn(),
      destroy: vi.fn(),
    }
    renderers.push(renderer as never)
    return { renderer: renderer as unknown as Renderer, canvas: {} as HTMLCanvasElement }
  })

  const bitmaps: FakeBitmap[] = []
  /** When set, the next toBitmap stays pending until release() is called. */
  let hold = false
  let held: (() => void) | null = null
  const toBitmap = vi.fn(() => {
    const bitmap: FakeBitmap = { close: vi.fn(), id: bitmaps.length }
    bitmaps.push(bitmap)
    clock += 10
    if (!hold) return Promise.resolve(bitmap as unknown as ImageBitmap)
    hold = false
    return new Promise<ImageBitmap>((resolve) => (held = () => resolve(bitmap as unknown as ImageBitmap)))
  })

  const pauses: (() => void)[] = []
  const pause = vi.fn(() => new Promise<void>((resolve) => pauses.push(resolve)))

  const recipe = grainyRecipe()
  const get = vi.fn((l: Look | null): Promise<LookRecipe> => {
    if (l && options.reject?.has(l.id)) return Promise.reject(new Error('profile read failed'))
    return Promise.resolve({ recipe, notes: [] })
  })

  const strip = createStripRenderer({ recipes: { get }, makeRenderer, toBitmap, pause, now: () => clock, cap: options.cap })
  const reports: [number, FakeBitmap | null][] = []
  strip.onFrame((index, bitmap) => reports.push([index, bitmap as unknown as FakeBitmap | null]))

  return {
    strip,
    reports,
    bitmaps,
    renderers,
    makeRenderer,
    toBitmap,
    pause,
    get,
    recipe,
    setClock: (t: number) => (clock = t),
    failNextRenders: (n: number) => (failRenders = n),
    loseAfterNextRenders: (n: number) => (lostAfterRenders = n),
    holdNextBitmap: () => (hold = true),
    releaseBitmap: () => held?.(),
    /** Runs pending work and releases every pause it reached, until nothing more happens. */
    async drain() {
      for (let i = 0; i < 100; i++) {
        await settle()
        if (pauses.length === 0) return
        pauses.splice(0).forEach((resolve) => resolve())
      }
      throw new Error('the strip renderer never went idle')
    },
    /** Runs pending work and releases one pause. */
    async step() {
      await settle()
      pauses.shift()?.()
      await settle()
    },
  }
}

const frames = (n: number) => Array.from({ length: n }, (_, i) => (i === 0 ? null : look(`look-${i}`)))

describe('strip renderer', () => {
  it('renders one frame at a time, in queue order from the centre', async () => {
    const t = setup()
    t.strip.setPhoto(PHOTO, CAMERA)
    t.strip.setReel(frames(5), 2, 1)
    await settle()
    // One frame, then it waits for the pause before the next.
    expect(t.reports.map(([i]) => i)).toEqual([2])
    expect(t.toBitmap).toHaveBeenCalledTimes(1)
    expect(t.pause).toHaveBeenCalledTimes(1)
    await t.drain()
    expect(t.reports.map(([i]) => i)).toEqual([2, 3, 1, 4, 0])
    expect(t.reports.every(([, b], k) => b === t.bitmaps[k])).toBe(true)
    expect(t.get.mock.calls.map(([l]) => l?.id ?? null)).toEqual(['look-2', 'look-3', 'look-1', 'look-4', null])
    // One renderer, given the photo once.
    expect(t.makeRenderer).toHaveBeenCalledTimes(1)
    expect(t.renderers[0].setImage).toHaveBeenCalledWith(PHOTO)
    expect(t.renderers[0].setCamera).toHaveBeenCalledWith(CAMERA)
    expect(t.renderers[0].render).toHaveBeenCalledTimes(5)
  })

  it('renders without grain and leaves the cached recipe untouched', async () => {
    const t = setup()
    t.strip.setPhoto(PHOTO, CAMERA)
    t.strip.setReel(frames(3), 0, 1)
    await t.drain()
    const given = t.renderers[0].setRecipe.mock.calls.map(([r]) => r as RenderRecipe)
    expect(given).toHaveLength(3)
    for (const r of given) expect(r.layers.every((layer) => layer.grain.amount === 0)).toBe(true)
    expect(t.recipe.layers[0].grain.amount).toBe(0.5)
  })

  it('waits for both a photo and a reel', async () => {
    const t = setup()
    t.strip.setReel(frames(3), 0, 1)
    await t.drain()
    expect(t.makeRenderer).not.toHaveBeenCalled()
    t.strip.setPhoto(PHOTO, CAMERA)
    await t.drain()
    expect(t.reports.map(([i]) => i)).toEqual([0, 1, 2])
  })

  it('closes a frame finished after setReel and reports only frames of the new reel', async () => {
    const t = setup()
    t.strip.setPhoto(PHOTO, CAMERA)
    t.holdNextBitmap()
    t.strip.setReel([null, look('old-1'), look('old-2')], 1, 1)
    await settle()
    expect(t.toBitmap).toHaveBeenCalledTimes(1)
    const stale = t.bitmaps[0]
    t.strip.setReel([null, look('new-1')], 1, 1)
    t.releaseBitmap()
    await t.drain()
    expect(stale.close).toHaveBeenCalled()
    expect(t.reports.map(([, b]) => b)).not.toContain(stale)
    expect(t.reports.map(([i]) => i)).toEqual([1, 0])
    expect(t.get.mock.calls.map(([l]) => l?.id ?? null)).toEqual(['old-1', 'new-1', null])
  })

  it('drops the frames of the previous reel and of the previous photo', async () => {
    const t = setup()
    t.strip.setPhoto(PHOTO, CAMERA)
    t.strip.setReel(frames(2), 0, 1)
    await t.drain()
    const [first, second] = t.bitmaps
    t.reports.length = 0
    t.strip.setReel(frames(3), 0, 1)
    expect(t.reports.slice(0, 2).sort()).toEqual([[0, null], [1, null]])
    expect(first.close).toHaveBeenCalled()
    expect(second.close).toHaveBeenCalled()
    await t.drain()
    expect(t.reports.slice(2).map(([i]) => i)).toEqual([0, 1, 2])

    t.reports.length = 0
    const other: SourceImage = { width: 3, height: 2, data: new Uint16Array(18) }
    t.strip.setPhoto(other, CAMERA)
    expect(t.reports.map(([, b]) => b)).toEqual([null, null, null])
    expect(t.bitmaps.slice(2).every((b) => b.close.mock.calls.length === 1)).toBe(true)
    expect(t.renderers[0].setImage).toHaveBeenLastCalledWith(other)
    await t.drain()
    expect(t.reports.slice(3).map(([i]) => i)).toEqual([0, 1, 2])
    expect(t.strip.timings().frameWidth).toBe(3)
  })

  it('drops a renderer that refuses the next photo and renders it on a fresh one', async () => {
    const t = setup()
    t.strip.setPhoto(PHOTO, CAMERA)
    t.strip.setReel(frames(2), 0, 1)
    await t.drain()
    // A lost context, not restored yet, refuses a new image.
    t.renderers[0].setImage.mockImplementation(() => {
      throw new Error('the image exceeds the GPU limit of null')
    })
    const other: SourceImage = { width: 3, height: 2, data: new Uint16Array(18) }
    expect(() => t.strip.setPhoto(other, CAMERA)).not.toThrow()
    expect(t.renderers[0].destroy).toHaveBeenCalledTimes(1)
    t.reports.length = 0
    await t.drain()
    expect(t.makeRenderer).toHaveBeenCalledTimes(2)
    expect(t.renderers[1].setImage).toHaveBeenCalledWith(other)
    expect(t.reports.map(([i]) => i)).toEqual([0, 1])
  })

  it('with cap 3, reports the frame dropped for a fourth one as null and closes its bitmap', async () => {
    const t = setup({ cap: 3 })
    t.strip.setPhoto(PHOTO, CAMERA)
    t.strip.setReel(frames(6), 0, 1)
    await t.drain()
    // The cap is full and the rest is farther away: nothing more is rendered.
    expect(t.reports.map(([i]) => i)).toEqual([0, 1, 2])
    t.strip.setCentre(3)
    await settle()
    expect(t.reports.slice(3)).toEqual([
      [0, null],
      [3, t.bitmaps[3]],
    ])
    expect(t.bitmaps[0].close).toHaveBeenCalledTimes(1)
    expect(t.bitmaps[1].close).not.toHaveBeenCalled()
  })

  it('closes a frame that the cap drops as soon as it is finished, without reporting it', async () => {
    const t = setup({ cap: 2 })
    t.strip.setPhoto(PHOTO, CAMERA)
    t.strip.setReel(frames(6), 0, 1)
    await t.drain()
    expect(t.reports.map(([i]) => i)).toEqual([0, 1])
    t.holdNextBitmap()
    t.strip.setCentre(5)
    await settle()
    expect(t.get).toHaveBeenLastCalledWith(look('look-5'))
    // The centre goes back before frame 5 is finished: kept, it would be the farthest frame.
    t.strip.setCentre(0)
    t.releaseBitmap()
    await t.drain()
    expect(t.bitmaps[2].close).toHaveBeenCalledTimes(1)
    expect(t.reports).toHaveLength(2)
    expect(t.toBitmap).toHaveBeenCalledTimes(3)
  })

  it('goes on after a look whose recipe cannot be read', async () => {
    const t = setup({ reject: new Set(['look-1']) })
    t.strip.setPhoto(PHOTO, CAMERA)
    t.strip.setReel(frames(4), 0, 1)
    await t.drain()
    expect(t.reports.map(([i]) => i)).toEqual([0, 2, 3])
    expect(t.get).toHaveBeenCalledTimes(4)
    expect(t.strip.timings().reelMs).not.toBeNull()
  })

  it('recovers from a lost context on a fresh renderer and retries the same frame', async () => {
    const t = setup()
    t.strip.setPhoto(PHOTO, CAMERA)
    t.failNextRenders(1)
    t.strip.setReel(frames(3), 1, 1)
    await t.drain()
    expect(t.makeRenderer).toHaveBeenCalledTimes(2)
    expect(t.renderers[0].destroy).toHaveBeenCalled()
    expect(t.renderers[1].setImage).toHaveBeenCalledWith(PHOTO)
    expect(t.renderers[1].setCamera).toHaveBeenCalledWith(CAMERA)
    expect(t.strip.timings().contextLosses).toBe(1)
    expect(t.reports.map(([i]) => i)).toEqual([1, 2, 0])
  })

  it('treats a context found lost after a render as a loss', async () => {
    const t = setup()
    t.strip.setPhoto(PHOTO, CAMERA)
    t.loseAfterNextRenders(1)
    t.strip.setReel(frames(2), 0, 1)
    await t.drain()
    expect(t.makeRenderer).toHaveBeenCalledTimes(2)
    expect(t.toBitmap).toHaveBeenCalledTimes(2)
    expect(t.strip.timings().contextLosses).toBe(1)
    expect(t.reports.map(([i]) => i)).toEqual([0, 1])
  })

  it('stops after three losses in a row until the next reel', async () => {
    const t = setup()
    t.strip.setPhoto(PHOTO, CAMERA)
    t.failNextRenders(100)
    t.strip.setReel(frames(3), 0, 1)
    await t.drain()
    expect(t.makeRenderer).toHaveBeenCalledTimes(3)
    expect(t.renderers.every((r) => r.destroy.mock.calls.length === 1)).toBe(true)
    expect(t.strip.timings().contextLosses).toBe(3)
    expect(t.reports).toEqual([])
    // Moving the strip does not start it again.
    t.strip.setCentre(2)
    await t.drain()
    expect(t.makeRenderer).toHaveBeenCalledTimes(3)

    t.failNextRenders(0)
    t.strip.setReel(frames(3), 0, 1)
    await t.drain()
    expect(t.reports.map(([i]) => i)).toEqual([0, 1, 2])
    expect(t.strip.timings().contextLosses).toBe(3)
  })

  it('counts only losses in a row: a rendered frame starts the count again', async () => {
    const t = setup()
    t.strip.setPhoto(PHOTO, CAMERA)
    t.failNextRenders(2)
    t.strip.setReel(frames(2), 0, 1)
    await t.step()
    await t.step()
    expect(t.reports.map(([i]) => i)).toEqual([0])
    t.failNextRenders(2)
    await t.drain()
    expect(t.reports.map(([i]) => i)).toEqual([0, 1])
    expect(t.strip.timings().contextLosses).toBe(4)
  })

  it('times the first frame, the frames in view and the whole reel from setReel', async () => {
    const t = setup()
    expect(t.strip.timings()).toEqual({ firstFrameMs: null, visibleMs: null, reelMs: null, frames: 0, frameWidth: 0, frameHeight: 0, contextLosses: 0 })
    t.strip.setPhoto(PHOTO, CAMERA)
    t.setClock(1000)
    // Every frame takes 10 ms on the manual clock (toBitmap advances it).
    t.strip.setReel(frames(5), 2, 1)
    await settle()
    expect(t.strip.timings()).toMatchObject({ firstFrameMs: 10, visibleMs: null, reelMs: null })
    await t.step()
    expect(t.strip.timings().visibleMs).toBeNull()
    // Frame 1 completes the view (centre 2 and one frame either side).
    await t.step()
    expect(t.strip.timings()).toMatchObject({ firstFrameMs: 10, visibleMs: 30, reelMs: null })
    await t.drain()
    expect(t.strip.timings()).toEqual({ firstFrameMs: 10, visibleMs: 30, reelMs: 50, frames: 5, frameWidth: 6, frameHeight: 4, contextLosses: 0 })
  })

  it('destroy closes every bitmap, destroys the renderer and reports nothing more', async () => {
    const t = setup()
    t.strip.setPhoto(PHOTO, CAMERA)
    t.strip.setReel(frames(4), 0, 1)
    await t.step()
    t.holdNextBitmap()
    await t.step()
    expect(t.toBitmap).toHaveBeenCalledTimes(3)
    t.reports.length = 0
    t.strip.destroy()
    expect(t.reports.sort()).toEqual([[0, null], [1, null]])
    t.releaseBitmap()
    await t.drain()
    expect(t.bitmaps.every((b) => b.close.mock.calls.length === 1)).toBe(true)
    expect(t.renderers[0].destroy).toHaveBeenCalledTimes(1)
    expect(t.reports).toHaveLength(2)
    expect(t.toBitmap).toHaveBeenCalledTimes(3)
  })
})

/** The stock drawn on top in the tests below: a layer of its own, with grain to see it removed too. */
function overRecipe(): RenderRecipe {
  const layer = neutralLayer()
  return { layers: [{ ...layer, saturation: -0.4, grain: { ...layer.grain, amount: 0.3 } }], tables: [], seed: 5, baseCurveEnabled: false }
}

/** The bitmaps a receiver that follows every report holds at the end, by frame index. */
function held(reports: [number, FakeBitmap | null][]): Map<number, FakeBitmap> {
  const map = new Map<number, FakeBitmap>()
  for (const [index, bitmap] of reports) {
    if (bitmap) map.set(index, bitmap)
    else map.delete(index)
  }
  return map
}

/** The fake bitmaps never closed, and a check that none was closed twice. */
function openBitmaps(bitmaps: FakeBitmap[]): FakeBitmap[] {
  for (const b of bitmaps) expect(b.close.mock.calls.length, `bitmap ${b.id} closed more than once`).toBeLessThanOrEqual(1)
  return bitmaps.filter((b) => b.close.mock.calls.length === 0)
}

const byId = (a: FakeBitmap, b: FakeBitmap) => a.id - b.id

describe('strip renderer with a stock on top', () => {
  it('draws every frame through the stock set before the reel', async () => {
    const t = setup()
    const over = overRecipe()
    t.strip.setOver({ recipe: over, amount: 0.5 })
    t.strip.setPhoto(PHOTO, CAMERA)
    t.strip.setReel(frames(3), 0, 1)
    await t.drain()
    const given = t.renderers[0].setRecipe.mock.calls.map(([r]) => r as RenderRecipe)
    expect(given).toHaveLength(3)
    for (const r of given) expect(r).toEqual(withoutGrain(stackRecipes(t.recipe, over, 0.5)))
    expect(t.reports.map(([i]) => i)).toEqual([0, 1, 2])
  })

  it('renders the frames again and replaces each one on screen only when its new bitmap arrives', async () => {
    const t = setup()
    t.strip.setPhoto(PHOTO, CAMERA)
    t.strip.setReel(frames(3), 1, 1)
    await t.drain()
    const old = new Map(t.reports.map(([i, b]) => [i, b as FakeBitmap]))
    const before = [...t.reports]
    t.reports.length = 0
    /** For each report, whether the old bitmap of that index was already closed when it was made. */
    const closedAtReport: boolean[] = []
    t.strip.onFrame((index, bitmap) => {
      closedAtReport.push(old.get(index)!.close.mock.calls.length > 0)
      t.reports.push([index, bitmap as unknown as FakeBitmap | null])
    })

    t.strip.setOver({ recipe: overRecipe(), amount: 0.5 })
    expect(t.reports).toEqual([])
    for (const b of old.values()) expect(b.close).not.toHaveBeenCalled()

    await settle()
    expect(t.reports).toEqual([[1, t.bitmaps[3]]])
    expect(old.get(1)!.close).toHaveBeenCalledTimes(1)
    expect(old.get(0)!.close).not.toHaveBeenCalled()
    expect(old.get(2)!.close).not.toHaveBeenCalled()

    await t.drain()
    expect(t.reports.map(([i]) => i)).toEqual([1, 2, 0])
    expect(t.reports.every(([, b]) => b !== null && !old.has(b.id))).toBe(true)
    expect(closedAtReport).toEqual([false, false, false])
    for (const b of old.values()) expect(b.close).toHaveBeenCalledTimes(1)
    expect(openBitmaps(t.bitmaps)).toEqual(t.bitmaps.slice(3))
    expect(held([...before, ...t.reports])).toEqual(new Map(t.reports.map(([i, b]) => [i, b!])))
  })

  it('renders the frames again with the look alone once the stock is taken off', async () => {
    const t = setup()
    t.strip.setPhoto(PHOTO, CAMERA)
    t.strip.setOver({ recipe: overRecipe(), amount: 1 })
    t.strip.setReel(frames(3), 0, 1)
    await t.drain()
    const setRecipe = t.renderers[0].setRecipe
    setRecipe.mockClear()
    t.strip.setOver(null)
    await t.drain()
    expect(setRecipe).toHaveBeenCalledTimes(3)
    for (const [r] of setRecipe.mock.calls) expect(r).toEqual(withoutGrain(t.recipe))
    expect(openBitmaps(t.bitmaps)).toEqual(t.bitmaps.slice(3))
  })

  it('does nothing when given the stock and amount it already has', async () => {
    const t = setup()
    const over = overRecipe()
    t.strip.setPhoto(PHOTO, CAMERA)
    t.strip.setReel(frames(3), 0, 1)
    await t.drain()
    t.strip.setOver(null)
    await t.drain()
    expect(t.renderers[0].setRecipe).toHaveBeenCalledTimes(3)
    t.strip.setOver({ recipe: over, amount: 0.5 })
    await t.drain()
    expect(t.renderers[0].setRecipe).toHaveBeenCalledTimes(6)
    t.reports.length = 0
    t.strip.setOver({ recipe: over, amount: 0.5 })
    await t.drain()
    expect(t.renderers[0].setRecipe).toHaveBeenCalledTimes(6)
    expect(t.reports).toEqual([])
    // Another amount of the same stock is a change.
    t.strip.setOver({ recipe: over, amount: 0.6 })
    await t.drain()
    expect(t.renderers[0].setRecipe).toHaveBeenCalledTimes(9)
  })

  it('with cap 2, drops the old frames that are not rendered again once the reel is done', async () => {
    const t = setup({ cap: 2 })
    t.strip.setPhoto(PHOTO, CAMERA)
    t.strip.setReel(frames(5), 0, 1)
    await t.drain()
    // Kept: 0 and 1; moving the centre to 2 renders 2 and drops 0, leaving 1 and 2.
    t.strip.setCentre(2)
    await t.drain()
    expect(held(t.reports)).toEqual(new Map([[1, t.bitmaps[1]], [2, t.bitmaps[2]]]))
    const before = [...t.reports]
    t.reports.length = 0

    t.strip.setOver({ recipe: overRecipe(), amount: 0.5 })
    await t.drain()
    // Around centre 2 the refresh renders 2 and 3; frame 1 is not rendered again.
    expect(t.reports).toEqual([
      [2, t.bitmaps[3]],
      [3, t.bitmaps[4]],
      [1, null],
    ])
    expect(t.bitmaps[1].close).toHaveBeenCalledTimes(1)
    expect(openBitmaps(t.bitmaps)).toEqual([t.bitmaps[3], t.bitmaps[4]])
    expect(held([...before, ...t.reports])).toEqual(new Map([[2, t.bitmaps[3]], [3, t.bitmaps[4]]]))
  })

  it.each([
    ['setReel', (t: ReturnType<typeof setup>) => t.strip.setReel(frames(2), 0, 1)],
    ['setPhoto', (t: ReturnType<typeof setup>) => t.strip.setPhoto({ width: 3, height: 2, data: new Uint16Array(18) }, CAMERA)],
    ['destroy', (t: ReturnType<typeof setup>) => t.strip.destroy()],
  ])('%s during a refresh closes every old and new bitmap once', async (_name, act) => {
    const t = setup()
    t.strip.setPhoto(PHOTO, CAMERA)
    t.strip.setReel(frames(3), 1, 1)
    await t.drain()
    t.strip.setOver({ recipe: overRecipe(), amount: 0.5 })
    // One frame replaced, the next one in flight.
    await settle()
    t.holdNextBitmap()
    await t.step()
    expect(t.toBitmap).toHaveBeenCalledTimes(5)
    const before = t.bitmaps.slice()
    act(t)
    t.releaseBitmap()
    await t.drain()
    for (const b of before) expect(b.close, `bitmap ${b.id}`).toHaveBeenCalledTimes(1)
    const open = openBitmaps(t.bitmaps)
    expect([...held(t.reports).values()].sort(byId)).toEqual(open)
  })

  it('drops the old frame of a look whose recipe cannot be read during a refresh', async () => {
    const t = setup()
    t.strip.setPhoto(PHOTO, CAMERA)
    t.strip.setReel(frames(3), 0, 1)
    await t.drain()
    const oldOfOne = t.bitmaps[1]
    t.get.mockImplementation((l: Look | null) =>
      l?.id === 'look-1' ? Promise.reject(new Error('profile read failed')) : Promise.resolve({ recipe: t.recipe, notes: [] }),
    )
    t.reports.length = 0
    t.strip.setOver({ recipe: overRecipe(), amount: 0.5 })
    await t.drain()
    expect(t.reports).toEqual([
      [0, t.bitmaps[3]],
      [1, null],
      [2, t.bitmaps[4]],
    ])
    expect(oldOfOne.close).toHaveBeenCalledTimes(1)
    expect(openBitmaps(t.bitmaps)).toEqual([t.bitmaps[3], t.bitmaps[4]])
  })

  it('times the refresh from setOver', async () => {
    const t = setup()
    t.strip.setPhoto(PHOTO, CAMERA)
    t.strip.setReel(frames(3), 1, 1)
    await t.drain()
    expect(t.strip.timings().reelMs).toBe(30)
    t.setClock(2000)
    t.strip.setOver({ recipe: overRecipe(), amount: 0.5 })
    expect(t.strip.timings()).toMatchObject({ firstFrameMs: null, visibleMs: null, reelMs: null, frames: 3 })
    await settle()
    expect(t.strip.timings()).toMatchObject({ firstFrameMs: 10, visibleMs: null, reelMs: null })
    await t.drain()
    expect(t.strip.timings()).toMatchObject({ firstFrameMs: 10, visibleMs: 30, reelMs: 30 })
  })
})
