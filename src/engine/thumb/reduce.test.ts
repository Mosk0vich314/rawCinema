import { describe, expect, it, vi } from 'vitest'
import { areaResample, frameSize, reduceFraming, reduceImage } from './reduce'

const whole = (width: number, height: number) => ({ left: 0, top: 0, width, height })

describe('areaResample', () => {
  it('reduces a 4x4 single-channel ramp to the four block means', () => {
    const src = Array.from({ length: 16 }, (_, i) => i)
    const out = areaResample(src, 4, 1, whole(4, 4), 2, 2)
    expect(Array.from(out)).toEqual([2.5, 4.5, 10.5, 12.5])
  })

  it('ignores the pixels outside the rectangle', () => {
    const width = 6
    const src = new Array(width * 6).fill(1000)
    for (let y = 2; y < 4; y++) for (let x = 1; x < 3; x++) src[y * width + x] = 7
    const out = areaResample(src, width, 1, { left: 1, top: 2, width: 2, height: 2 }, 1, 1)
    expect(out[0]).toBeCloseTo(7, 6)
  })

  it('keeps a constant image constant at a non-integer ratio', () => {
    const src = new Array(5 * 3 * 2).fill(123)
    const out = areaResample(src, 5, 2, whole(5, 3), 2, 2)
    expect(out).toHaveLength(8)
    for (const v of out) expect(v).toBeCloseTo(123, 4)
  })
})

describe('reduceImage', () => {
  /** A pseudo-random 3-channel image (fixed seed), values over the whole 16-bit range. */
  function noise(width: number, height: number, seed = 7): Uint16Array {
    let state = seed
    return Uint16Array.from({ length: width * height * 3 }, () => {
      state = (state * 1103515245 + 12345) >>> 0
      return state >>> 16
    })
  }
  const reference = (src: Uint16Array, width: number, height: number, w: number, h: number) =>
    Array.from(areaResample(src, width, 3, whole(width, height), w, h), (v) => Math.round(v))

  it.each([
    [97, 61, 41, 26],
    [97, 61, 97, 61],
    [50, 40, 7, 3],
    [64, 32, 16, 8],
    [10, 9, 1, 1],
  ])('gives what areaResample gives, rounded, for %ix%i to %ix%i', async (width, height, w, h) => {
    const src = noise(width, height)
    const out = await reduceImage(src, width, height, w, h)
    expect(out).toBeInstanceOf(Uint16Array)
    expect(Array.from(out)).toEqual(reference(src, width, height, w, h))
  })

  it('pauses during a long reduction and gives the same values', async () => {
    const src = noise(300, 200)
    let pauses = 0
    let clock = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 10))
    try {
      const out = await reduceImage(src, 300, 200, 120, 80, async () => void pauses++)
      expect(pauses).toBeGreaterThan(10)
      expect(Array.from(out)).toEqual(reference(src, 300, 200, 120, 80))
    } finally {
      vi.restoreAllMocks()
    }
  })

  it('refuses sizes that are not positive whole numbers and data of the wrong length', async () => {
    await expect(reduceImage(new Uint16Array(12), 2, 2, 0, 1)).rejects.toThrow(/w must be/)
    await expect(reduceImage(new Uint16Array(12), 2, 2, 1.5, 1)).rejects.toThrow(/w must be/)
    await expect(reduceImage(new Uint16Array(11), 2, 2, 1, 1)).rejects.toThrow(/wrong length/)
  })
})

describe('frameSize', () => {
  it('follows the crop aspect at the given height', () => {
    expect(frameSize({ width: 2752, height: 2064 }, 84, 3)).toEqual([336, 252])
    expect(frameSize({ width: 2064, height: 2752 }, 84, 3)).toEqual([189, 252])
  })

  it('caps the height at 360 device pixels', () => {
    expect(frameSize({ width: 2752, height: 2064 }, 84, 5)).toEqual([480, 360])
  })

  it('is at least one pixel each way', () => {
    expect(frameSize({ width: 1, height: 1000 }, 1, 1)).toEqual([1, 1])
  })
})

describe('reduceFraming', () => {
  it('area-averages the crop of a 3-channel image into a source image with no crop', () => {
    const width = 4
    const height = 4
    const data = new Uint16Array(width * height * 3)
    for (let i = 0; i < width * height; i++) data.set([i, 2 * i, 100], i * 3)
    const out = reduceFraming({ width, height, data, crop: whole(width, height) }, 2, 2)
    expect(out.width).toBe(2)
    expect(out.height).toBe(2)
    expect(out.crop).toBeUndefined()
    expect(out.data).toBeInstanceOf(Uint16Array)
    expect(out.data).toHaveLength(2 * 2 * 3)
    // First block holds pixels 0, 1, 4, 5: mean 2.5 (rounded to 3), 5, 100.
    expect(Array.from(out.data.slice(0, 3))).toEqual([3, 5, 100])
  })

  it('reads only the crop', () => {
    const data = new Uint16Array(4 * 2 * 3).fill(60000)
    for (const p of [1, 2, 5, 6]) data.set([10, 20, 30], p * 3)
    const out = reduceFraming({ width: 4, height: 2, data, crop: { left: 1, top: 0, width: 2, height: 2 } }, 1, 1)
    expect(Array.from(out.data)).toEqual([10, 20, 30])
  })
})
