import { describe, expect, it } from 'vitest'
import { ciede2000, srgbToLab } from './ciede2000'
import { boxDownscale, DELTA_E_MAP_FULL, factorFor, measureImages } from './measure'

/** An RGBA image of the given size whose pixel (x, y) has grey value v(x, y). */
function grey(width: number, height: number, v: (x: number, y: number) => number): Uint8Array {
  const out = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out.set([v(x, y), v(x, y), v(x, y), 255], (y * width + x) * 4)
  return out
}

describe('boxDownscale', () => {
  it('averages each block per channel, rounds, and sets alpha to 255', () => {
    // 4x2 image, two 2x2 blocks: the first averages to (1.5 -> 2, 10, 101), the second to (200, 0, 51).
    const rgba = Uint8Array.from([
      0, 10, 100, 0,  1, 10, 102, 0,  200, 0, 50, 9,  200, 0, 52, 9,
      2, 10, 100, 0,  3, 10, 102, 0,  200, 0, 50, 9,  200, 0, 52, 9,
    ])
    expect([...boxDownscale(rgba, 4, 2, 2)]).toEqual([2, 10, 101, 255, 200, 0, 51, 255])
  })

  it('keeps the image at factor 1 (alpha aside) and rejects a size the factor does not divide', () => {
    expect([...boxDownscale(Uint8Array.from([5, 6, 7, 0]), 1, 1, 1)]).toEqual([5, 6, 7, 255])
    expect(() => boxDownscale(new Uint8Array(3 * 2 * 4), 3, 2, 2)).toThrow(/does not divide/)
  })
})

describe('factorFor', () => {
  it('gives the whole factor to the long edge for the half-size render and the full-size export', () => {
    expect(factorFor(2752, 2064, 1376, 'render')).toBe(2)
    expect(factorFor(5504, 4128, 1376, 'reference')).toBe(4)
    expect(factorFor(2064, 2752, 1376, 'portrait')).toBe(2)
  })

  it('rejects a size with no whole factor', () => {
    expect(() => factorFor(5500, 4128, 1376, 'reference')).toThrow(/reference is 5500x4128/)
  })
})

describe('measureImages', () => {
  // Render 8x4, a pixel checker of 100 and 156 (each 2x2 block averages to 128); reference 16x8, 128 on the left half
  // and 110 on the right (below the map's white); both reduce to 4x2.
  const render = { rgba: grey(8, 4, (x, y) => ((x + y) % 2 ? 156 : 100)), width: 8, height: 4 }
  const reference = { rgba: grey(16, 8, (x) => (x < 8 ? 128 : 110)), width: 16, height: 8 }
  const d = ciede2000(srgbToLab([128 / 255, 128 / 255, 128 / 255]), srgbToLab([110 / 255, 110 / 255, 110 / 255]))

  it('downscales both, then reports mean, p95 and mean L* of the difference', () => {
    const m = measureImages(render, reference, 4)
    expect([m.width, m.height]).toEqual([4, 2])
    expect(m.mean).toBeCloseTo(d / 2, 4)
    expect(m.p95).toBeCloseTo(d, 4)
    const l128 = srgbToLab([128 / 255, 128 / 255, 128 / 255])[0]
    const l110 = srgbToLab([110 / 255, 110 / 255, 110 / 255])[0]
    expect(m.meanLightness.render).toBeCloseTo(l128, 4)
    expect(m.meanLightness.reference).toBeCloseTo((l128 + l110) / 2, 4)
  })

  it('lays out render, reference and the difference map side by side', () => {
    const m = measureImages(render, reference, 4)
    const at = (x: number, y: number) => [...m.side.subarray((y * 12 + x) * 4, (y * 12 + x) * 4 + 4)]
    const map = Math.round((d / DELTA_E_MAP_FULL) * 255)
    expect(map).toBeGreaterThan(0)
    expect(map).toBeLessThan(255)
    for (const y of [0, 1]) {
      expect([0, 1, 2, 3].map((x) => at(x, y))).toEqual(Array(4).fill([128, 128, 128, 255]))
      expect([4, 5, 6, 7].map((x) => at(x, y))).toEqual([[128, 128, 128, 255], [128, 128, 128, 255], [110, 110, 110, 255], [110, 110, 110, 255]])
      expect([8, 9, 10, 11].map((x) => at(x, y))).toEqual([[0, 0, 0, 255], [0, 0, 0, 255], [map, map, map, 255], [map, map, map, 255]])
    }
    expect(m.side.length).toBe(12 * 2 * 4)
  })

  it('rejects a reference of another shape', () => {
    const wide = { rgba: grey(16, 4, () => 0), width: 16, height: 4 }
    expect(() => measureImages(render, wide, 4)).toThrow(/differ in shape/)
  })
})
