import { PROPHOTO_TO_SRGB } from './renderer'

type M = number[]
const xyz = ([x, y]: number[]) => [x / y, 1, (1 - x - y) / y]
const apply = (m: M, v: number[]) => [0, 1, 2].map((r) => m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2])
const multiply = (a: M, b: M): M =>
  Array.from({ length: 9 }, (_, i) => {
    const r = Math.floor(i / 3)
    const c = i % 3
    return a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]
  })
function invert(m: M): M {
  const [a, b, c, d, e, f, g, h, k] = m
  const det = a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g)
  return [e * k - f * h, c * h - b * k, b * f - c * e, f * g - d * k, a * k - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map(
    (v) => v / det,
  )
}
/** RGB to XYZ of a colour space from the xy of its primaries and white point. */
function rgbToXyz(primaries: number[][], white: number[]): M {
  const [r, g, b] = primaries.map(xyz)
  const p = [r[0], g[0], b[0], r[1], g[1], b[1], r[2], g[2], b[2]]
  const s = apply(invert(p), xyz(white))
  return p.map((v, i) => v * s[i % 3])
}

describe('PROPHOTO_TO_SRGB', () => {
  it('matches an independent derivation from the primaries with Bradford adaptation from D65 to D50', () => {
    const d50 = [0.3457, 0.3585]
    const d65 = [0.3127, 0.329]
    // Bradford cone response matrix.
    const bradford = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296]
    const [to, from] = [apply(bradford, xyz(d50)), apply(bradford, xyz(d65))]
    const adapt = multiply(invert(bradford), multiply([to[0] / from[0], 0, 0, 0, to[1] / from[1], 0, 0, 0, to[2] / from[2]], bradford))
    const srgb = multiply(adapt, rgbToXyz([[0.64, 0.33], [0.3, 0.6], [0.15, 0.06]], d65))
    const proPhoto = rgbToXyz([[0.7347, 0.2653], [0.1596, 0.8404], [0.0366, 0.0001]], d50)
    const expected = multiply(invert(srgb), proPhoto)
    // The SDK's matrices are rounded to 4 decimals, so the two agree to about 3e-4.
    PROPHOTO_TO_SRGB.forEach((v, i) => expect(Math.abs(v - expected[i])).toBeLessThan(1e-3))
  })

  it('maps ProPhoto white to sRGB white exactly', () => {
    apply(PROPHOTO_TO_SRGB, [1, 1, 1]).forEach((v) => expect(v).toBeCloseTo(1, 12))
  })
})
