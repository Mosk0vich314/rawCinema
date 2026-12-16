// CPU side of the adjust pass: the uniform values of one settings layer. The formulas are approximations of
// Lightroom's sliders (Adobe does not publish them); their strengths live in tuning.ts.

import { CURVE_SIZE, type LayerParams } from '../../domain/recipe/layer'
import {
  BLACKS_RANGE,
  CALIBRATION_HUE_STRENGTH,
  CALIBRATION_SATURATION_STRENGTH,
  CONTRAST_STOPS,
  GRADE_BALANCE_SHIFT,
  GRADE_BLENDING_STOPS,
  GRADE_LUMINANCE_RANGE,
  CLARITY_STRENGTH,
  DEHAZE_SATURATION,
  DEHAZE_STRENGTH,
  GRADE_TINT_STRENGTH,
  HIGHLIGHTS_START,
  HIGHLIGHTS_STOPS,
  HSL_HUE_RANGE_DEGREES,
  HSL_LUMINANCE_RANGE,
  HSL_SATURATION_GAIN,
  SATURATION_GAIN,
  SHADOW_TINT_STRENGTH,
  SHADOWS_END,
  SHADOWS_STOPS,
  TEXTURE_STRENGTH,
  VIBRANCE_STRENGTH,
  WHITES_RANGE,
} from '../tuning'

/** Luminance weights of ProPhoto (the Y row of its D50 matrix); adjust.frag.glsl uses the same. */
export const PROPHOTO_LUMA = [0.288, 0.7119, 0.0001] as const

export interface AdjustUniforms {
  /** Exposure change where the coarse map is 1 (highlights) or 0 (shadows). */
  highlightsStops: number
  shadowsStops: number
  /** Coarse-map luminance where the highlights weight starts rising and where the shadows weight reaches 0. */
  toneZones: [number, number]
  /** Haze per unit of local luminance, positive to remove it, and the accompanying saturation change. */
  dehaze: number
  dehazeSaturation: number
  /** Gains of the luminance detail above the coarse (clarity) and fine (texture) maps. */
  clarity: number
  texture: number
  /** Encoded black and white points. */
  levels: [number, number]
  contrastExponent: number
  /** False when the four curves are the identity. */
  curves: boolean
  /** Linear ProPhoto matrix, row-major, rows summing to 1; null for the identity. */
  calibration: number[] | null
  /** Encoded chroma added at black, fading to zero at white. */
  shadowTint: [number, number, number]
  /** 8 x (hue shift in HSV hue units of 60 degrees, saturation change, luminance change); null when all zero. */
  hsl: Float32Array | null
  /** Saturation gain of a grey-ish colour; the gain falls linearly to 0 at full saturation. */
  vibrance: number
  saturationFactor: number
  /** Four zones (shadows, midtones, highlights, global), each encoded chroma xyz and luminance w; null when inactive. */
  grade: { zones: Float32Array; pivot: number; exponent: number } | null
  grayscale: boolean
}

/** Uniform values of a layer; srgbToProPhoto (linear, row-major) places the hues of the grading wheels. */
export function adjustUniforms(p: LayerParams, srgbToProPhoto: readonly number[]): AdjustUniforms {
  const zones = [p.grade.shadows, p.grade.midtones, p.grade.highlights, p.grade.global]
  const gradeActive = zones.some(([, sat, lum]) => sat !== 0 || lum !== 0)
  const hslActive = p.hsl.some((v) => v !== 0)
  return {
    highlightsStops: HIGHLIGHTS_STOPS * p.highlights,
    shadowsStops: SHADOWS_STOPS * p.shadows,
    toneZones: [HIGHLIGHTS_START, SHADOWS_END],
    dehaze: DEHAZE_STRENGTH * p.dehaze,
    dehazeSaturation: DEHAZE_SATURATION * p.dehaze,
    clarity: CLARITY_STRENGTH * p.clarity,
    texture: TEXTURE_STRENGTH * p.texture,
    levels: [-BLACKS_RANGE * p.blacks, 1 - WHITES_RANGE * p.whites],
    contrastExponent: 2 ** (CONTRAST_STOPS * p.contrast),
    curves: !isIdentityCurve(p.curveLut),
    calibration: calibrationMatrix(p.calibration),
    shadowTint: scale(hueChroma(300, srgbToProPhoto), SHADOW_TINT_STRENGTH * p.calibration.shadowTint),
    hsl: hslActive
      ? p.hsl.map((v, i) => [v * (HSL_HUE_RANGE_DEGREES / 60), v < 0 ? v : v * HSL_SATURATION_GAIN, v * HSL_LUMINANCE_RANGE][i % 3])
      : null,
    vibrance: VIBRANCE_STRENGTH * p.vibrance,
    saturationFactor: p.saturation < 0 ? 1 + p.saturation : 1 + SATURATION_GAIN * p.saturation,
    grade: gradeActive
      ? {
          zones: Float32Array.from(
            zones.flatMap(([hue, sat, lum]) => [...scale(hueChroma(hue, srgbToProPhoto), GRADE_TINT_STRENGTH * sat), GRADE_LUMINANCE_RANGE * lum]),
          ),
          pivot: Math.min(0.95, Math.max(0.05, 0.5 - GRADE_BALANCE_SHIFT * p.grade.balance)),
          exponent: 2 ** (1 + GRADE_BLENDING_STOPS * (0.5 - p.grade.blending)),
        }
      : null,
    grayscale: p.grayscale,
  }
}

/** True when the layer has a control that reads the blurred luminance maps. */
export function usesLocalMaps(p: LayerParams): boolean {
  return p.highlights !== 0 || p.shadows !== 0 || p.dehaze !== 0 || p.clarity !== 0 || p.texture !== 0
}

function isIdentityCurve(lut: Float32Array): boolean {
  return lut.every((v, i) => v === Math.fround((i % CURVE_SIZE) / (CURVE_SIZE - 1)))
}

/**
 * Calibration as a matrix on linear ProPhoto: a hue shift mixes a neighbouring primary into each primary (red towards
 * yellow or magenta, green towards aqua or yellow, blue towards purple or aqua), a saturation shift scales the
 * primary's distance from grey, and the rows are then scaled to sum to 1 so that greys stay grey.
 */
function calibrationMatrix(c: LayerParams['calibration']): number[] | null {
  const [[rh, rs], [gh, gs], [bh, bs]] = [c.red, c.green, c.blue]
  if ([rh, rs, gh, gs, bh, bs].every((v) => v === 0)) return null
  const a = CALIBRATION_HUE_STRENGTH
  const plus = (v: number) => a * Math.max(v, 0)
  const minus = (v: number) => a * Math.max(-v, 0)
  // Columns: the image of each primary.
  const columns = [
    [1, plus(rh), minus(rh)],
    [minus(gh), 1, plus(gh)],
    [plus(bh), minus(bh), 1],
  ].map((col, j) => {
    const mean = (col[0] + col[1] + col[2]) / 3
    const k = 1 + CALIBRATION_SATURATION_STRENGTH * [rs, gs, bs][j]
    return col.map((v) => mean + (v - mean) * k)
  })
  const rows = [0, 1, 2].map((r) => columns.map((col) => col[r]))
  return rows.flatMap((row) => {
    const sum = row[0] + row[1] + row[2]
    return row.map((v) => v / sum)
  })
}

/**
 * Encoded ProPhoto chroma of a hue in degrees (the HSV hue of sRGB: 0 red, 120 green, 240 blue): the fully saturated
 * sRGB colour of that hue in encoded ProPhoto, minus its luminance, scaled so that max - min is 1.
 */
function hueChroma(hueDeg: number, srgbToProPhoto: readonly number[]): [number, number, number] {
  const srgb = hsvToRgb(((hueDeg % 360) + 360) % 360 / 60)
  const linear = srgb.map(decodeSrgb)
  const proPhoto = [0, 1, 2].map((r) => encodeSrgb(Math.max(0, srgbToProPhoto[r * 3] * linear[0] + srgbToProPhoto[r * 3 + 1] * linear[1] + srgbToProPhoto[r * 3 + 2] * linear[2])))
  const luma = PROPHOTO_LUMA[0] * proPhoto[0] + PROPHOTO_LUMA[1] * proPhoto[1] + PROPHOTO_LUMA[2] * proPhoto[2]
  const chroma = proPhoto.map((v) => v - luma)
  const range = Math.max(...chroma) - Math.min(...chroma)
  return chroma.map((v) => v / range) as [number, number, number]
}

/** Full saturation and value, hue 0..6. */
function hsvToRgb(h: number): number[] {
  const i = Math.floor(h) % 6
  const f = h - Math.floor(h)
  return [[1, f, 0], [1 - f, 1, 0], [0, 1, f], [0, 1 - f, 1], [f, 0, 1], [1, 0, 1 - f]][i]
}

function scale(v: [number, number, number], k: number): [number, number, number] {
  return [v[0] * k, v[1] * k, v[2] * k]
}

function decodeSrgb(v: number): number {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

function encodeSrgb(v: number): number {
  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055
}
