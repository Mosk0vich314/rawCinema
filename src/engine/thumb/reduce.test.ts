import { describe, expect, it } from 'vitest'
import { areaResample, frameSize, reduceFraming } from './reduce'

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
