import type { LookSettings } from '../look/look'
import { pointCurveLut } from './curves'
import { layerFromSettings, masterCurveLut, neutralLayer, scaleLayer, type LayerParams } from './layer'

const settings = (values: Record<string, number> = {}, flags: Record<string, boolean> = {}, curves: LookSettings['curves'] = {}): LookSettings => ({
  values,
  flags,
  curves,
})

/** A layer with every field away from neutral. */
function busyLayer(): LayerParams {
  return layerFromSettings(
    settings(
      {
        Exposure2012: 0.65, Contrast2012: 12, Highlights2012: -25, Shadows2012: 30, Whites2012: -10, Blacks2012: 8,
        Texture: 10, Clarity2012: 15, Dehaze: 5, Vibrance: -20, Saturation: 10,
        ParametricShadows: 10, ParametricDarks: -5, ParametricLights: 20, ParametricHighlights: -15,
        ParametricShadowSplit: 20, ParametricMidtoneSplit: 45, ParametricHighlightSplit: 80,
        HueAdjustmentRed: 5, SaturationAdjustmentBlue: -30, LuminanceAdjustmentMagenta: 12,
        SplitToningShadowHue: 213, SplitToningShadowSaturation: 23, SplitToningHighlightHue: 45, SplitToningHighlightSaturation: 15,
        SplitToningBalance: -17, ColorGradeMidtoneHue: 30, ColorGradeMidtoneSat: 10, ColorGradeShadowLum: -5,
        ColorGradeMidtoneLum: 3, ColorGradeHighlightLum: 4, ColorGradeGlobalHue: 200, ColorGradeGlobalSat: 6, ColorGradeGlobalLum: -2,
        ColorGradeBlending: 70, ShadowTint: 4, RedHue: 10, RedSaturation: -10, GreenHue: 5, GreenSaturation: 8, BlueHue: -6, BlueSaturation: 12,
        GrainAmount: 20, GrainSize: 30, GrainFrequency: 60,
        PostCropVignetteAmount: -15, PostCropVignetteMidpoint: 40, PostCropVignetteFeather: 70, PostCropVignetteRoundness: 10,
      },
      { ConvertToGrayscale: true },
      { master: [[0, 10], [128, 140], [255, 245]], red: [[0, 0], [128, 120], [255, 255]] },
    ),
  )
}

const asPlain = (p: LayerParams) => ({ ...p, curveLut: Array.from(p.curveLut), hsl: Array.from(p.hsl) })

describe('layerFromSettings', () => {
  it('gives the neutral layer for empty settings, equal to any layer scaled to zero', () => {
    const neutral = layerFromSettings(settings())
    const scaled = scaleLayer(busyLayer(), 0)
    for (const key of Object.keys(neutral) as (keyof LayerParams)[]) {
      expect(asPlain(scaled)[key], key).toEqual(asPlain(neutral)[key])
    }
    expect(asPlain(neutralLayer())).toEqual(asPlain(neutral))
  })

  it('reads percent-like values as fractions and exposure as EV', () => {
    const p = layerFromSettings(settings({ Contrast2012: 12, Exposure2012: 0.65, Whites2012: -40, Saturation: 25 }))
    expect(p.contrast).toBeCloseTo(0.12, 12)
    expect(p.exposure).toBe(0.65)
    expect(p.whites).toBeCloseTo(-0.4, 12)
    expect(p.saturation).toBeCloseTo(0.25, 12)
  })

  it('maps split toning and colour grading onto the grade wheels', () => {
    const p = layerFromSettings(settings({ SplitToningShadowHue: 213, SplitToningShadowSaturation: 23, SplitToningBalance: -17 }))
    expect(p.grade.shadows[0]).toBe(213)
    expect(p.grade.shadows[1]).toBeCloseTo(0.23, 12)
    expect(p.grade.shadows[2]).toBe(0)
    expect(p.grade.balance).toBeCloseTo(-0.17, 12)
    expect(p.grade.blending).toBe(0.5)

    const g = layerFromSettings(settings({ ColorGradeMidtoneHue: 30, ColorGradeMidtoneSat: 10, ColorGradeHighlightLum: -20, ColorGradeBlending: 80 }))
    expect(g.grade.midtones[0]).toBe(30)
    expect(g.grade.midtones[1]).toBeCloseTo(0.1, 12)
    expect(g.grade.highlights[2]).toBeCloseTo(-0.2, 12)
    expect(g.grade.blending).toBeCloseTo(0.8, 12)
  })

  it('places each HSL value at band * 3 + channel', () => {
    const p = layerFromSettings(settings({ HueAdjustmentGreen: 8, SaturationAdjustmentAqua: -50, LuminanceAdjustmentMagenta: 20 }))
    expect(p.hsl[3 * 3 + 0]).toBeCloseTo(0.08, 6)
    expect(p.hsl[4 * 3 + 1]).toBeCloseTo(-0.5, 6)
    expect(p.hsl[7 * 3 + 2]).toBeCloseTo(0.2, 6)
    expect(Array.from(p.hsl).filter((v) => v !== 0)).toHaveLength(3)
  })

  it('uses Adobe defaults for missing grain and vignette shape values', () => {
    const p = layerFromSettings(settings())
    expect(p.grain).toEqual({ amount: 0, size: 0.25, roughness: 0.5 })
    expect(p.vignette).toEqual({ amount: 0, midpoint: 0.5, feather: 0.5, roundness: 0 })
    const q = layerFromSettings(settings({ GrainAmount: 30, PostCropVignetteAmount: -20, PostCropVignetteRoundness: -40 }))
    expect(q.grain.amount).toBeCloseTo(0.3, 12)
    expect(q.vignette.amount).toBeCloseTo(-0.2, 12)
    expect(q.vignette.roundness).toBeCloseTo(-0.4, 12)
  })

  it('maps calibration and the grayscale flag', () => {
    const p = layerFromSettings(settings({ ShadowTint: -10, RedHue: 20, BlueSaturation: -30 }, { ConvertToGrayscale: true }))
    expect(p.calibration.shadowTint).toBeCloseTo(-0.1, 12)
    expect(p.calibration.red[0]).toBeCloseTo(0.2, 12)
    expect(p.calibration.blue[1]).toBeCloseTo(-0.3, 12)
    expect(p.grayscale).toBe(true)
  })

  it('composes the parametric curve into the master curve and keeps the channel curves', () => {
    const master: [number, number][] = [[0, 0], [128, 160], [255, 255]]
    const p = layerFromSettings(settings({}, {}, { master, blue: [[0, 20], [255, 255]] }))
    expect(Array.from(p.curveLut.subarray(0, 256))).toEqual(Array.from(pointCurveLut(master)))
    expect(Array.from(p.curveLut.subarray(768, 1024))).toEqual(Array.from(pointCurveLut([[0, 20], [255, 255]])))
    expect(Array.from(p.curveLut.subarray(256, 512))).toEqual(Array.from(pointCurveLut(undefined)))

    const lifted = layerFromSettings(settings({ ParametricLights: 50 }, {}, { master }))
    expect(lifted.curveLut[160]).toBeGreaterThan(p.curveLut[160])
  })

  it('exposes the master curve of the layer: the point curve with the parametric curve composed in', () => {
    const master: [number, number][] = [[0, 0], [128, 160], [255, 255]]
    for (const s of [
      settings(),
      settings({}, {}, { master }),
      settings({ ParametricShadows: 40, ParametricHighlightSplit: 80 }),
      settings({ ParametricLights: 50, ParametricDarks: -20 }, {}, { master }),
    ]) {
      const lut = masterCurveLut(s)
      expect(lut).toHaveLength(256)
      expect(Array.from(lut)).toEqual(Array.from(layerFromSettings(s).curveLut.subarray(0, 256)))
    }
    expect(masterCurveLut(settings({ ParametricShadows: 40 }))[20]).not.toBeCloseTo(20 / 255, 3)
  })

  it('ignores sharpening, noise reduction and other keys it does not render', () => {
    const p = layerFromSettings(settings({ Sharpness: 40, SharpenRadius: 1, SharpenDetail: 25, ColorNoiseReduction: 25, LuminanceSmoothing: 10 }))
    expect(asPlain(p)).toEqual(asPlain(neutralLayer()))
  })
})

describe('scaleLayer', () => {
  it('halves the departures from neutral', () => {
    const p = busyLayer()
    const half = scaleLayer(p, 0.5)
    expect(half.contrast).toBeCloseTo(p.contrast / 2, 12)
    expect(half.exposure).toBeCloseTo(p.exposure / 2, 12)
    half.curveLut.forEach((v, i) => expect(v).toBeCloseTo((p.curveLut[i] + (i % 256) / 255) / 2, 6))
    half.hsl.forEach((v, i) => expect(v).toBeCloseTo(p.hsl[i] / 2, 6))
    expect(half.grade.shadows[1]).toBeCloseTo(p.grade.shadows[1] / 2, 12)
    expect(half.calibration.red[0]).toBeCloseTo(p.calibration.red[0] / 2, 12)
    expect(half.grain.amount).toBeCloseTo(p.grain.amount / 2, 12)
    expect(half.vignette.amount).toBeCloseTo(p.vignette.amount / 2, 12)
  })

  it('keeps hues and shape values while the layer is on', () => {
    const p = busyLayer()
    const half = scaleLayer(p, 0.5)
    expect(half.grade.shadows[0]).toBe(p.grade.shadows[0])
    expect(half.grade.blending).toBe(p.grade.blending)
    expect(half.grade.balance).toBe(p.grade.balance)
    expect(half.grain.size).toBe(p.grain.size)
    expect(half.vignette.midpoint).toBe(p.vignette.midpoint)
    expect(half.grayscale).toBe(true)
  })

  it('returns an equal layer at 1 and leaves its input untouched', () => {
    const p = busyLayer()
    const before = asPlain(p)
    expect(asPlain(scaleLayer(p, 1))).toEqual(before)
    scaleLayer(p, 0.3)
    expect(asPlain(p)).toEqual(before)
  })
})
