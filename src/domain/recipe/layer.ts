// Settings layers: the global controls of one Adobe settings file (a look's sliders, or a film profile's own sliders)
// as renderer parameters, and the recipe the renderer draws.

import type { RgbTable } from '../crs/rgbTable'
import type { LookSettings } from '../look/look'
import { parametricCurveLut, pointCurveLut } from './curves'

type Triple = [number, number, number]

export interface LayerParams {
  /** EV. */
  exposure: number
  /** -1..1. */
  contrast: number
  highlights: number
  shadows: number
  whites: number
  blacks: number
  /** -1..1. */
  texture: number
  clarity: number
  dehaze: number
  vibrance: number
  saturation: number
  /** 256 x 4: master (parametric curve composed in), then red, green, blue; outputs 0..1. */
  curveLut: Float32Array
  /** 8 bands x (hue, saturation, luminance), -1..1; bands red, orange, yellow, green, aqua, blue, purple, magenta. */
  hsl: Float32Array
  /** Each triple: hue in degrees, saturation 0..1, luminance -1..1. blending 0..1, balance -1..1. */
  grade: { shadows: Triple; midtones: Triple; highlights: Triple; global: Triple; blending: number; balance: number }
  /** Hue and saturation shifts, -1..1. */
  calibration: { shadowTint: number; red: [number, number]; green: [number, number]; blue: [number, number] }
  grayscale: boolean
  /** 0..1. */
  grain: { amount: number; size: number; roughness: number }
  /** amount -1..1, midpoint and feather 0..1, roundness -1..1. */
  vignette: { amount: number; midpoint: number; feather: number; roundness: number }
}

export interface RecipeTable {
  table: RgbTable
  amount: number
  /** Number of layers drawn before this table (0: before every layer; layers.length or more: after all of them). */
  after: number
}

export interface RenderRecipe {
  /** Applied in array order. */
  layers: LayerParams[]
  /** In drawing order: after never decreases along the array. */
  tables: RecipeTable[]
  seed: number
  baseCurveEnabled: boolean
}

const HSL_BANDS = ['Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple', 'Magenta'] as const
const HSL_CHANNELS = ['HueAdjustment', 'SaturationAdjustment', 'LuminanceAdjustment'] as const

/** Entries per curve in curveLut, which holds four curves. */
export const CURVE_SIZE = 256

/**
 * The master curve of a look as CURVE_SIZE entries (outputs 0..1): the point curve with the parametric curve composed
 * in. layerFromSettings puts it first in curveLut; the banco draws it.
 */
export function masterCurveLut(s: LookSettings): Float32Array {
  const raw = (key: string, fallback = 0) => s.values[key] ?? fallback
  const regions = { shadows: raw('ParametricShadows'), darks: raw('ParametricDarks'), lights: raw('ParametricLights'), highlights: raw('ParametricHighlights') }
  const master = pointCurveLut(s.curves.master, CURVE_SIZE)
  // Assumption to verify against Lightroom (Task 11): the parametric curve is applied before the point curve.
  if (!Object.values(regions).some((v) => v !== 0)) return master
  const parametric = parametricCurveLut({
    ...regions,
    shadowSplit: raw('ParametricShadowSplit', 25),
    midtoneSplit: raw('ParametricMidtoneSplit', 50),
    highlightSplit: raw('ParametricHighlightSplit', 75),
  }, CURVE_SIZE)
  return compose(master, parametric)
}

/** Maps the crs settings onto a layer; missing values are neutral (Adobe's defaults for shape values). */
export function layerFromSettings(s: LookSettings): LayerParams {
  const raw = (key: string, fallback = 0) => s.values[key] ?? fallback
  const pct = (key: string, fallback = 0) => raw(key, fallback) / 100

  const curveLut = new Float32Array(CURVE_SIZE * 4)
  curveLut.set(masterCurveLut(s), 0)
  curveLut.set(pointCurveLut(s.curves.red, CURVE_SIZE), CURVE_SIZE)
  curveLut.set(pointCurveLut(s.curves.green, CURVE_SIZE), CURVE_SIZE * 2)
  curveLut.set(pointCurveLut(s.curves.blue, CURVE_SIZE), CURVE_SIZE * 3)

  const hsl = new Float32Array(HSL_BANDS.length * 3)
  HSL_BANDS.forEach((band, b) => HSL_CHANNELS.forEach((channel, c) => (hsl[b * 3 + c] = pct(channel + band))))

  return {
    exposure: raw('Exposure2012'),
    contrast: pct('Contrast2012'),
    highlights: pct('Highlights2012'),
    shadows: pct('Shadows2012'),
    whites: pct('Whites2012'),
    blacks: pct('Blacks2012'),
    texture: pct('Texture'),
    clarity: pct('Clarity2012'),
    dehaze: pct('Dehaze'),
    vibrance: pct('Vibrance'),
    saturation: pct('Saturation'),
    curveLut,
    hsl,
    grade: {
      // Lightroom keeps the shadow and highlight wheels in the older split-toning fields.
      shadows: [raw('SplitToningShadowHue'), pct('SplitToningShadowSaturation'), pct('ColorGradeShadowLum')],
      midtones: [raw('ColorGradeMidtoneHue'), pct('ColorGradeMidtoneSat'), pct('ColorGradeMidtoneLum')],
      highlights: [raw('SplitToningHighlightHue'), pct('SplitToningHighlightSaturation'), pct('ColorGradeHighlightLum')],
      global: [raw('ColorGradeGlobalHue'), pct('ColorGradeGlobalSat'), pct('ColorGradeGlobalLum')],
      blending: pct('ColorGradeBlending', 50),
      balance: pct('SplitToningBalance'),
    },
    calibration: {
      shadowTint: pct('ShadowTint'),
      red: [pct('RedHue'), pct('RedSaturation')],
      green: [pct('GreenHue'), pct('GreenSaturation')],
      blue: [pct('BlueHue'), pct('BlueSaturation')],
    },
    grayscale: s.flags.ConvertToGrayscale ?? false,
    grain: { amount: pct('GrainAmount'), size: pct('GrainSize', 25), roughness: pct('GrainFrequency', 50) },
    vignette: {
      amount: pct('PostCropVignetteAmount'),
      midpoint: pct('PostCropVignetteMidpoint', 50),
      feather: pct('PostCropVignetteFeather', 50),
      roundness: pct('PostCropVignetteRoundness'),
    },
  }
}

/** The layer that changes nothing. */
export function neutralLayer(): LayerParams {
  return layerFromSettings({ values: {}, flags: {}, curves: {} })
}

/**
 * Scales every departure from neutral by k (0..1): amounts, shifts and curves move towards neutral; hues and shape
 * values (grade hues, blending and balance, grain size and roughness, vignette midpoint, feather and roundness) and the
 * grayscale flag stay as they are while k > 0, since they only matter through the amounts, and take their neutral
 * values at k = 0, which gives exactly the neutral layer.
 */
export function scaleLayer(p: LayerParams, k: number): LayerParams {
  const n = neutralLayer()
  const amount = (neutral: number, v: number) => neutral + k * (v - neutral)
  const shape = <T>(neutral: T, v: T): T => (k === 0 ? neutral : v)
  const zone = (neutral: Triple, v: Triple): Triple => [shape(neutral[0], v[0]), amount(neutral[1], v[1]), amount(neutral[2], v[2])]
  const pair = (neutral: [number, number], v: [number, number]): [number, number] => [amount(neutral[0], v[0]), amount(neutral[1], v[1])]
  return {
    exposure: amount(n.exposure, p.exposure),
    contrast: amount(n.contrast, p.contrast),
    highlights: amount(n.highlights, p.highlights),
    shadows: amount(n.shadows, p.shadows),
    whites: amount(n.whites, p.whites),
    blacks: amount(n.blacks, p.blacks),
    texture: amount(n.texture, p.texture),
    clarity: amount(n.clarity, p.clarity),
    dehaze: amount(n.dehaze, p.dehaze),
    vibrance: amount(n.vibrance, p.vibrance),
    saturation: amount(n.saturation, p.saturation),
    curveLut: n.curveLut.map((v, i) => amount(v, p.curveLut[i])),
    hsl: n.hsl.map((v, i) => amount(v, p.hsl[i])),
    grade: {
      shadows: zone(n.grade.shadows, p.grade.shadows),
      midtones: zone(n.grade.midtones, p.grade.midtones),
      highlights: zone(n.grade.highlights, p.grade.highlights),
      global: zone(n.grade.global, p.grade.global),
      blending: shape(n.grade.blending, p.grade.blending),
      balance: shape(n.grade.balance, p.grade.balance),
    },
    calibration: {
      shadowTint: amount(n.calibration.shadowTint, p.calibration.shadowTint),
      red: pair(n.calibration.red, p.calibration.red),
      green: pair(n.calibration.green, p.calibration.green),
      blue: pair(n.calibration.blue, p.calibration.blue),
    },
    grayscale: shape(n.grayscale, p.grayscale),
    grain: {
      amount: amount(n.grain.amount, p.grain.amount),
      size: shape(n.grain.size, p.grain.size),
      roughness: shape(n.grain.roughness, p.grain.roughness),
    },
    vignette: {
      amount: amount(n.vignette.amount, p.vignette.amount),
      midpoint: shape(n.vignette.midpoint, p.vignette.midpoint),
      feather: shape(n.vignette.feather, p.vignette.feather),
      roundness: shape(n.vignette.roundness, p.vignette.roundness),
    },
  }
}

/** outer(inner(x)) for two LUTs of the same size, interpolating outer linearly. */
function compose(outer: Float32Array, inner: Float32Array): Float32Array {
  const last = outer.length - 1
  return inner.map((x) => {
    const p = Math.min(1, Math.max(0, x)) * last
    const i = Math.min(Math.floor(p), last - 1)
    return outer[i] + (outer[i + 1] - outer[i]) * (p - i)
  })
}
