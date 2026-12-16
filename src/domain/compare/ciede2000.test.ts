import { describe, expect, it } from 'vitest'
import { ciede2000, compareImages, srgbToLab, type Lab } from './ciede2000'

describe('ciede2000', () => {
  it('gives 0 for identical colours', () => {
    expect(ciede2000([50, 2.6772, -79.7751], [50, 2.6772, -79.7751])).toBe(0)
    expect(ciede2000([0, 0, 0], [0, 0, 0])).toBe(0)
  })

  // Pairs from the Sharma, Wu and Dalal (2005) CIEDE2000 test data set; 13 to 16 exercise the hue-mean wrap-around.
  const pairs: [Lab, Lab, number][] = [
    [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
    [[50, 3.1571, -77.2803], [50, 0, -82.7485], 2.8615],
    [[50, 0, 0], [50, -1, 2], 2.3669],
    [[50, 2.49, -0.001], [50, -2.49, 0.0009], 7.1792],
    [[50, 2.49, -0.001], [50, -2.49, 0.001], 7.1792],
    [[50, 2.49, -0.001], [50, -2.49, 0.0011], 7.2195],
    [[50, 2.49, -0.001], [50, -2.49, 0.0012], 7.2195],
    [[50, 2.5, 0], [73, 25, -18], 27.1492],
  ]
  it.each(pairs)('%j against %j gives %f', (a, b, expected) => {
    expect(Math.abs(ciede2000(a, b) - expected)).toBeLessThan(1e-4)
    expect(Math.abs(ciede2000(b, a) - expected)).toBeLessThan(1e-4)
  })
})

describe('srgbToLab', () => {
  it('maps white to (100, 0, 0) and black to (0, 0, 0)', () => {
    const white = srgbToLab([1, 1, 1])
    expect(Math.abs(white[0] - 100)).toBeLessThan(1e-2)
    expect(Math.abs(white[1])).toBeLessThan(1e-2)
    expect(Math.abs(white[2])).toBeLessThan(1e-2)
    expect(srgbToLab([0, 0, 0]).map((v) => Math.abs(v) < 1e-9)).toEqual([true, true, true])
  })

  it('gives a grey no chroma and a red positive a', () => {
    const grey = srgbToLab([0.5, 0.5, 0.5])
    expect(Math.abs(grey[1]) + Math.abs(grey[2])).toBeLessThan(1e-2)
    expect(grey[0]).toBeGreaterThan(50)
    expect(grey[0]).toBeLessThan(56)
    const red = srgbToLab([1, 0, 0])
    expect(red[1]).toBeGreaterThan(70)
  })
})

describe('compareImages', () => {
  // Two 2x1 RGBA images: the first pixel identical, the second white against black.
  const render = Uint8Array.from([10, 20, 30, 255, 255, 255, 255, 255])
  const reference = Uint8Array.from([10, 20, 30, 255, 0, 0, 0, 255])

  it('reports per-pixel CIEDE2000, its mean and 95th percentile, and the mean lightness difference', () => {
    const r = compareImages(render, reference, 2, 1)
    const whiteBlack = ciede2000(srgbToLab([1, 1, 1]), srgbToLab([0, 0, 0]))
    expect(r.deltaE[0]).toBe(0)
    expect(r.deltaE[1]).toBeCloseTo(whiteBlack, 4)
    expect(r.mean).toBeCloseTo(whiteBlack / 2, 4)
    expect(r.p95).toBeCloseTo(whiteBlack, 4)
    expect(r.meanLightness.render - r.meanLightness.reference).toBeCloseTo(50, 2)
  })

  it('rejects images of different sizes', () => {
    expect(() => compareImages(render, reference.subarray(0, 4), 2, 1)).toThrow()
  })
})
