// CPU side of the table pass: what the DNG SDK (dng_rgb_to_rgb_table_data in dng_big_table.cpp, Adobe DNG SDK 1.7.1)
// derives from a table's codes. The pass works on linear ProPhoto: a matrix into the table's primaries (none for
// ProPhoto) with clipping to 0..1, the table's gamma encoding, the table at the given amount, then back. With gamut
// extension the part clipped off by the matrix is added back after decoding.

import { TABLE_GAMMAS, TABLE_PRIMARIES, type RgbTable } from '../../domain/crs/rgbTable'
import {
  ADOBE_RGB_TO_PCS,
  DISPLAY_P3_TO_PCS,
  invert,
  multiply,
  PROPHOTO_TO_PCS,
  REC2020_TO_PCS,
  SRGB_TO_PCS,
} from './colorSpace'

/** Intervals of the gamma lookup tables; the textures hold GAMMA_LUT_SIZE + 1 entries per row. */
export const GAMMA_LUT_SIZE = 1024

const PRIMARIES_TO_PCS: Record<(typeof TABLE_PRIMARIES)[number], number[] | null> = {
  sRGB: SRGB_TO_PCS,
  'Adobe RGB': ADOBE_RGB_TO_PCS,
  ProPhoto: null,
  'Display P3': DISPLAY_P3_TO_PCS,
  'Rec. 2020': REC2020_TO_PCS,
}

/** dng_spline.h EvaluateSplineSegment: the cubic through (x0, y0) and (x1, y1) with slopes s0 and s1. */
function splineSegment(x: number, x0: number, y0: number, s0: number, x1: number, y1: number, s1: number): number {
  const a = x1 - x0
  const b = (x - x0) / a
  const c = (x1 - x) / a
  return (y0 * (2 - c + b) + s0 * a * b) * c * c + (y1 * (2 - b + c) - s1 * a * c) * b * b
}

/** A power law whose toe is the SDK's spline from slope 32 at 0 (dng_function_GammaEncode_1_8 and _2_2). */
function toedPower(gamma: number, x1: number, y1: number, slope1: number): (x: number) => number {
  return (x) => (x <= x1 ? splineSegment(x, 0, 0, 32, x1, y1, slope1) : x ** gamma)
}

/** Encoding functions of the gamma codes (dng_color_space.cpp and .h); null for linear. */
const GAMMA_ENCODE: Record<(typeof TABLE_GAMMAS)[number], ((x: number) => number) | null> = {
  linear: null,
  sRGB: (x) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055),
  '1.8': toedPower(1 / 1.8, 8.2118790552e-4, 0.019310851, 13.064306598),
  '2.2': toedPower(1 / 2.2, 0.0034800731, 0.0763027458, 9.9661890075),
  'Rec. 709': (x) => (x <= 0.0180539685108078 ? 4.5 * x : 1.0992968268094429 * x ** 0.45 - 0.0992968268094429),
}

/** Inverse of an increasing function of 0..1 onto 0..1, by bisection. */
function inverse(f: (x: number) => number, y: number): number {
  let lo = 0
  let hi = 1
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2
    if (f(mid) < y) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

export interface TableUniforms {
  /** Linear ProPhoto to the table's linear primaries and back, row-major; null for ProPhoto primaries. */
  encodeMatrix: number[] | null
  decodeMatrix: number[] | null
  extendGamut: boolean
  /** Two rows of GAMMA_LUT_SIZE + 1 values: the encoding at i / GAMMA_LUT_SIZE, then its inverse; null for linear. */
  gammaLut: Float32Array | null
}

/** The pass's values for a table the SDK supports (isSupportedRgbTable); the amount is set per render. */
export function tableUniforms(table: RgbTable): TableUniforms {
  const toPcs = PRIMARIES_TO_PCS[TABLE_PRIMARIES[table.primaries]]
  const encodeMatrix = toPcs ? multiply(invert(toPcs), PROPHOTO_TO_PCS) : null
  const encode = GAMMA_ENCODE[TABLE_GAMMAS[table.gamma]]
  let gammaLut: Float32Array | null = null
  if (encode) {
    gammaLut = new Float32Array(2 * (GAMMA_LUT_SIZE + 1))
    for (let i = 0; i <= GAMMA_LUT_SIZE; i++) {
      gammaLut[i] = encode(i / GAMMA_LUT_SIZE)
      gammaLut[GAMMA_LUT_SIZE + 1 + i] = inverse(encode, i / GAMMA_LUT_SIZE)
    }
  }
  return {
    encodeMatrix,
    decodeMatrix: toPcs ? multiply(invert(PROPHOTO_TO_PCS), toPcs) : null,
    // The SDK ignores the gamut option without a matrix.
    extendGamut: toPcs !== null && table.gamut === 1,
    gammaLut,
  }
}
