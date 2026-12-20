// Colour spaces of Adobe's DNG SDK 1.7.1 (dng_color_space.cpp): RGB to XYZ D50 ("PCS") matrices, each row scaled so
// that the space's white maps exactly to D50 as dng_color_space::SetMatrixToPCS does, and conversions between them.

const D50_XY = [0.3457, 0.3585]
const D50_XYZ = [D50_XY[0] / D50_XY[1], 1, (1 - D50_XY[0] - D50_XY[1]) / D50_XY[1]]

export const PROPHOTO_TO_PCS = whiteToD50([0.7977, 0.1352, 0.0313, 0.288, 0.7119, 0.0001, 0, 0, 0.8249])
export const SRGB_TO_PCS = whiteToD50([0.4361, 0.3851, 0.1431, 0.2225, 0.7169, 0.0606, 0.0139, 0.0971, 0.7141])
export const ADOBE_RGB_TO_PCS = whiteToD50([0.6097, 0.2053, 0.1492, 0.3111, 0.6257, 0.0632, 0.0195, 0.0609, 0.7446])
export const DISPLAY_P3_TO_PCS = whiteToD50([0.5151, 0.292, 0.1571, 0.2412, 0.6922, 0.0666, -0.001, 0.0419, 0.7843])
export const REC2020_TO_PCS = whiteToD50([0.6735, 0.1657, 0.1251, 0.2791, 0.6753, 0.0456, -0.0019, 0.03, 0.7971])

/** Linear ProPhoto to linear sRGB, row-major. */
export const PROPHOTO_TO_SRGB = multiply(invert(SRGB_TO_PCS), PROPHOTO_TO_PCS)
export const SRGB_TO_PROPHOTO = invert(PROPHOTO_TO_SRGB)
/** Linear Display P3 (D65, adapted to D50) to linear ProPhoto, row-major. */
export const DISPLAY_P3_TO_PROPHOTO = multiply(invert(PROPHOTO_TO_PCS), DISPLAY_P3_TO_PCS)

function whiteToD50(m: number[]): number[] {
  return m.map((v, i) => {
    const row = Math.floor(i / 3)
    return (v * D50_XYZ[row]) / (m[row * 3] + m[row * 3 + 1] + m[row * 3 + 2])
  })
}

/** a * b for row-major 3x3 matrices. */
export function multiply(a: number[], b: number[]): number[] {
  return Array.from({ length: 9 }, (_, i) => {
    const r = Math.floor(i / 3)
    const c = i % 3
    return a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]
  })
}

export function invert(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, k] = m
  const det = a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g)
  return [
    (e * k - f * h) / det,
    (c * h - b * k) / det,
    (b * f - c * e) / det,
    (f * g - d * k) / det,
    (a * k - c * g) / det,
    (c * d - a * f) / det,
    (d * h - e * g) / det,
    (b * g - a * h) / det,
    (a * e - b * d) / det,
  ]
}
