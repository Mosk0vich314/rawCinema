import { parametricCurveLut, pointCurveLut } from './curves'

const ZERO = { shadows: 0, darks: 0, lights: 0, highlights: 0, shadowSplit: 0, midtoneSplit: 0, highlightSplit: 0 }
const DEFAULT_SPLITS = { shadowSplit: 25, midtoneSplit: 50, highlightSplit: 75 }

const isMonotone = (lut: Float32Array) => lut.every((v, i) => i === 0 || v >= lut[i - 1])

describe('pointCurveLut', () => {
  it('gives the identity for undefined points', () => {
    const lut = pointCurveLut(undefined)
    expect(lut.length).toBe(256)
    // A Float32Array holds i/255 rounded to single precision.
    lut.forEach((v, i) => expect(v).toBe(Math.fround(i / 255)))
  })

  it('passes through the points with a monotone natural spline', () => {
    const lut = pointCurveLut([[0, 0], [128, 160], [255, 255]])
    expect(Math.abs(lut[128] - 160 / 255)).toBeLessThan(1e-6)
    expect(lut[0]).toBe(0)
    expect(lut[255]).toBe(1)
    expect(isMonotone(lut)).toBe(true)
    // A curve, not two straight segments: the spline bends smoothly through the middle point.
    expect(Math.abs(lut[64] - 80 / 255)).toBeGreaterThan(1 / 255)
  })

  it('keeps raised blacks and lowered whites', () => {
    const lut = pointCurveLut([[0, 2], [255, 251]])
    expect(lut[0]).toBeCloseTo(2 / 255, 7)
    expect(lut[255]).toBeCloseTo(251 / 255, 7)
  })

  it('holds the end values outside the first and last point and clamps to 0..1', () => {
    const lut = pointCurveLut([[32, 10], [128, 255], [224, 0]])
    lut.slice(0, 33).forEach((v) => expect(v).toBeCloseTo(10 / 255, 6))
    lut.slice(224).forEach((v) => expect(v).toBeCloseTo(0, 6))
    expect(Math.max(...lut)).toBeLessThanOrEqual(1)
    expect(Math.min(...lut)).toBeGreaterThanOrEqual(0)
  })

  it('accepts unsorted points and another size', () => {
    const lut = pointCurveLut([[255, 255], [0, 0], [128, 160]], 1024)
    expect(lut.length).toBe(1024)
    expect(lut[1023]).toBe(1)
    expect(isMonotone(lut)).toBe(true)
  })
})

describe('parametricCurveLut', () => {
  it('is the identity when every value is zero', () => {
    const lut = parametricCurveLut(ZERO)
    expect(lut.length).toBe(256)
    lut.forEach((v, i) => expect(v).toBe(Math.fround(i / 255)))
  })

  it('raises the lights region and keeps the end points', () => {
    const lut = parametricCurveLut({ ...ZERO, ...DEFAULT_SPLITS, lights: 50 })
    expect(lut[160]).toBeGreaterThan(160 / 255 + 2 / 255)
    expect(lut[0]).toBe(0)
    expect(lut[255]).toBe(1)
    // Outside the lights region (midtone split to highlight split) nothing moves.
    expect(lut[100]).toBe(Math.fround(100 / 255))
    expect(lut[200]).toBe(Math.fround(200 / 255))
  })

  it('stays monotone with every region at its extreme', () => {
    for (const sign of [1, -1]) {
      const lut = parametricCurveLut({ ...DEFAULT_SPLITS, shadows: 100 * sign, darks: -100 * sign, lights: 100 * sign, highlights: -100 * sign })
      expect(isMonotone(lut)).toBe(true)
    }
  })

  it('lowers the shadows region for a negative value', () => {
    const lut = parametricCurveLut({ ...ZERO, ...DEFAULT_SPLITS, shadows: -100 })
    expect(lut[32]).toBeLessThan(32 / 255 - 2 / 255)
    expect(lut[0]).toBe(0)
  })
})
