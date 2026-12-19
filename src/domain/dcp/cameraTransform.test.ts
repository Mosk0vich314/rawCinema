import { describe, expect, it } from 'vitest'
import {
  cameraTransform,
  neutralFromCamMul,
  neutralOfWhiteBalance,
  sliderToTemperature,
  TEMPERATURE_RANGE,
  temperatureToSlider,
  TINT_RANGE,
  whiteBalanceTransform,
} from './cameraTransform'
import { buildDcp, COLOR_1, COLOR_2, FORWARD_1, FORWARD_2, hsvTable, profileTags, type DcpTagValue } from './dcp.testutil'
import { parseDcp, type DcpProfile } from './parseDcp'

function profile(overrides: Record<number, DcpTagValue> = {}): DcpProfile {
  return parseDcp(buildDcp(profileTags(overrides)))
}

function apply(m: number[], v: number[]): number[] {
  return [0, 1, 2].map((r) => m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2])
}

/** Camera neutral of white point xy under a colour matrix (XYZ to camera), green normalised to 1. */
function neutralOf(colorMatrix: number[], x: number, y: number): [number, number, number] {
  const n = apply(colorMatrix, [x / y, 1, (1 - x - y) / y])
  return [n[0] / n[1], 1, n[2] / n[1]]
}

/** Weight of the first calibration at temperature t, linear in inverse temperature between 2856 K and 6504 K. */
function weight1(t: number): number {
  return Math.min(1, Math.max(0, (1 / t - 1 / 6504) / (1 / 2856 - 1 / 6504)))
}

/** White point xy of CIE 1960 (u, v). */
function uvToXy(u: number, v: number): [number, number] {
  const d = 2 * u - 8 * v + 4
  return [(3 * u) / d, (2 * v) / d]
}

// A warm as-shot white point built for the synthetic fixture: on Robertson's 325 mired isotemperature line
// (u, v) = (0.24792, 0.34655), slope -2.4681, moved 11/3000 uv units towards green, i.e. 1e6/325 K and tint +11.
// Its camera neutral comes from the fixture's colour matrices blended at that temperature, so the expected
// temperature and tint hold for these invented matrices and for no real camera.
const WARM_KELVIN = 1e6 / 325
const WARM_TINT = 11
const WARM_XY = (() => {
  const len = Math.hypot(1, -2.4681)
  const s = -WARM_TINT / 3000
  return uvToXy(0.24792 + (s * 1) / len, 0.34655 + (s * -2.4681) / len)
})()
const AS_SHOT = (() => {
  const g = weight1(WARM_KELVIN)
  return neutralOf(
    COLOR_1.map((a, i) => g * a + (1 - g) * COLOR_2[i]),
    ...WARM_XY,
  )
})()

describe('neutralFromCamMul', () => {
  it('inverts the multipliers with green normalised to 1', () => {
    const n = neutralFromCamMul([1883, 1024, 2756, 1024])
    expect(n[0]).toBeCloseTo(0.5438, 4)
    expect(n[1]).toBe(1)
    expect(n[2]).toBeCloseTo(0.3716, 4)
  })

  it('rejects multipliers that are not positive', () => {
    expect(() => neutralFromCamMul([0, 1024, 2756, 1024])).toThrow()
  })
})

describe('cameraTransform', () => {
  it('recovers the temperature and tint of an as-shot white point between the two calibrations', () => {
    const t = cameraTransform(profile(), AS_SHOT)
    expect(Math.abs(t.temperature - WARM_KELVIN)).toBeLessThan(1)
    expect(Math.abs(t.tint - WARM_TINT)).toBeLessThan(0.01)
  })

  it('maps a white-balanced grey to an equal-channel ProPhoto grey', () => {
    const t = cameraTransform(profile(), AS_SHOT)
    expect(t.cameraToProPhoto).toHaveLength(9)
    for (const c of apply(t.cameraToProPhoto, [0.5, 0.5, 0.5])) expect(c).toBeCloseTo(0.5, 3)
  })

  it('converts XYZ D50 to linear ProPhoto with the published matrix', () => {
    // ProPhoto RGB to XYZ (D50), Bruce Lindbloom, "RGB/XYZ Matrices" (brucelindbloom.com).
    const proPhotoToXyz = [0.7976749, 0.1351917, 0.0313534, 0.2880402, 0.7118741, 0.0000857, 0, 0, 0.82521]
    const t = cameraTransform(profile({ 50964: proPhotoToXyz, 50965: proPhotoToXyz }), AS_SHOT)
    const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1]
    t.cameraToProPhoto.forEach((v, i) => expect(Math.abs(v - identity[i])).toBeLessThan(1e-3))
  })

  it('keeps hue/sat tables that are the same for both illuminants', () => {
    const dims: [number, number, number] = [4, 2, 1]
    const table = hsvTable(dims, (i) => [i / 4, 1 + i / 8, 1 - i / 32])
    const t = cameraTransform(profile({ 50938: table, 50939: table }), AS_SHOT)
    expect(t.hueSatDims).toEqual(dims)
    expect(Array.from(t.hueSat)).toEqual(table)
  })

  it('blends the hue/sat tables and forward matrices in inverse temperature', () => {
    const p = profile()
    const t = cameraTransform(p, AS_SHOT)
    const g = weight1(t.temperature)
    expect(g).toBeGreaterThan(0)
    expect(g).toBeLessThan(1)
    p.hueSatData1.forEach((a, i) => expect(t.hueSat[i]).toBeCloseTo(g * a + (1 - g) * p.hueSatData2[i], 5))
    const only1 = cameraTransform(profile({ 50964: FORWARD_1, 50965: FORWARD_1 }), AS_SHOT).cameraToProPhoto
    const only2 = cameraTransform(profile({ 50964: FORWARD_2, 50965: FORWARD_2 }), AS_SHOT).cameraToProPhoto
    t.cameraToProPhoto.forEach((v, i) => expect(v).toBeCloseTo(g * only1[i] + (1 - g) * only2[i], 6))
  })

  it('uses the closest calibration outside the two illuminant temperatures', () => {
    const p = profile()
    const warm = cameraTransform(p, neutralOf(p.colorMatrix1, 0.55, 0.41)) // about 2100 K
    expect(warm.temperature).toBeLessThan(2856)
    expect(Array.from(warm.hueSat)).toEqual(Array.from(p.hueSatData1))
    const cool = cameraTransform(p, neutralOf(p.colorMatrix2, 0.28, 0.29)) // about 10000 K
    expect(cool.temperature).toBeGreaterThan(6504)
    expect(Array.from(cool.hueSat)).toEqual(Array.from(p.hueSatData2))
  })

  it('finds the white point the neutral came from', () => {
    // D65 seen through the D65 matrix comes back at its correlated colour temperature, 6504 K.
    const p = profile()
    expect(Math.abs(cameraTransform(p, neutralOf(p.colorMatrix2, 0.3127, 0.329)).temperature - 6504)).toBeLessThan(10)
  })

  it('reads temperature and tint off the Planckian locus with Robertson lines', () => {
    // One colour matrix for both illuminants, so any white point is recovered exactly from its neutral.
    const cm = COLOR_2
    const p = profile({ 50721: cm, 50722: cm })
    // Robertson's table puts the black body at 200 mired (5000 K) at CIE 1960 (u, v) = (0.21142, 0.32312).
    const at = (u: number, v: number) => cameraTransform(p, neutralOf(cm, ...uvToXy(u, v)))
    const onLocus = at(0.21142, 0.32312)
    expect(onLocus.temperature).toBeCloseTo(5000, 3)
    expect(onLocus.tint).toBeCloseTo(0, 6)
    // A greener white point (above the locus) has a positive tint, a magenta one a negative tint.
    expect(at(0.21142, 0.32612).tint).toBeGreaterThan(5)
    expect(at(0.21142, 0.32012).tint).toBeLessThan(-5)
  })

  it('passes the look table and exposure offset through', () => {
    const lookDims: [number, number, number] = [3, 2, 2]
    const look = hsvTable(lookDims, (i) => [i, 1, 1])
    const t = cameraTransform(profile({ 50981: lookDims, 50982: look, 51109: [0.5] }), AS_SHOT)
    expect(t.lookTableDims).toEqual(lookDims)
    expect(Array.from(t.lookTable!)).toEqual(look)
    expect(t.baselineExposureOffset).toBe(0.5)
    expect(cameraTransform(profile(), AS_SHOT).lookTable).toBeUndefined()
  })

  it('says whether the profile carries its own tone curve, which the renderer does not apply', () => {
    expect(cameraTransform(profile(), AS_SHOT).hasToneCurve).toBe(false)
    expect(cameraTransform(profile({ 50940: [0, 0, 0.5, 0.6, 1, 1] }), AS_SHOT).hasToneCurve).toBe(true)
  })

  it('rejects a calibration illuminant it has no temperature for', () => {
    expect(() => cameraTransform(profile({ 50778: [255] }), AS_SHOT)).toThrow('255')
  })
})


describe('white balance', () => {
  const NEUTRALS: [number, number, number][] = [
    [0.5, 1, 0.6],
    [0.4, 1, 0.8],
  ]

  /** The first clamp of the base shader (base.frag.glsl): camera RGB through the matrix, clipped to 0..1. */
  const render = (m: number[], camera: number[]) => apply(m, camera).map((c) => Math.min(1, Math.max(0, c)))

  it('gives back the neutral whose temperature and tint cameraTransform estimated', () => {
    const p = profile()
    for (const n of NEUTRALS) {
      const t = cameraTransform(p, n)
      const back = neutralOfWhiteBalance(p, t.temperature, t.tint)
      back.forEach((v, i) => expect(Math.abs(v - n[i])).toBeLessThan(1e-3))
    }
  })

  it('leaves the as-shot transform unchanged when the white balance is the as-shot one', () => {
    const p = profile()
    for (const n of NEUTRALS) {
      const t = cameraTransform(p, n)
      const wb = whiteBalanceTransform(p, n, t.temperature, t.tint)
      wb.cameraToProPhoto.forEach((v, i) => expect(Math.abs(v - t.cameraToProPhoto[i])).toBeLessThan(1e-4))
      expect(wb.temperature).toBe(t.temperature)
      expect(wb.tint).toBe(t.tint)
    }
  })

  it('renders a grey warmer at a higher temperature', () => {
    const p = profile()
    for (const n of NEUTRALS) {
      const t = cameraTransform(p, n)
      const [r, , b] = apply(whiteBalanceTransform(p, n, t.temperature * 1.5, t.tint).cameraToProPhoto, [0.3, 0.3, 0.3])
      expect(r).toBeGreaterThan(b)
      const [rc, , bc] = apply(whiteBalanceTransform(p, n, t.temperature / 1.5, t.tint).cameraToProPhoto, [0.3, 0.3, 0.3])
      expect(bc).toBeGreaterThan(rc)
    }
  })

  it('keeps a pixel clipped by the sensor neutral', () => {
    const p = profile()
    for (const n of NEUTRALS) {
      for (const kelvin of [3000, 12000]) {
        const out = render(whiteBalanceTransform(p, n, kelvin, 0).cameraToProPhoto, [1, 1, 1])
        expect(Math.max(...out) / Math.min(...out)).toBeLessThan(1.01)
      }
    }
  })

  it('keeps the exposure of a grey that is neutral under the chosen white balance', () => {
    const p = profile()
    for (const n of NEUTRALS) {
      for (const kelvin of [3000, 12000]) {
        const wb = whiteBalanceTransform(p, n, kelvin, 0)
        const neutral = neutralOfWhiteBalance(p, kelvin, 0)
        // Decoded camera RGB of a 18 % grey under this light: raw 0.18 * neutral, divided by the as-shot neutral.
        const camera = neutral.map((v, i) => (0.18 * v) / n[i])
        const out = render(wb.cameraToProPhoto, camera).map((c) => c * 2 ** wb.baselineExposureOffset)
        for (const c of out) expect(Math.abs(c / 0.18 - 1)).toBeLessThan(0.02)
      }
    }
  })

  it('adds no exposure at the as-shot white balance', () => {
    const p = profile({ 51109: [0.5] })
    for (const n of NEUTRALS) {
      const t = cameraTransform(p, n)
      const wb = whiteBalanceTransform(p, n, t.temperature, t.tint)
      // log2 of the smallest gain, which is 1 at the as-shot white balance.
      expect(Math.abs(wb.baselineExposureOffset - 0.5)).toBeLessThan(1e-6)
    }
  })

  it('returns the requested temperature and tint', () => {
    const wb = whiteBalanceTransform(profile(), NEUTRALS[0], 4321, -12)
    expect(wb.temperature).toBe(4321)
    expect(wb.tint).toBe(-12)
  })

  it('clamps temperature and tint to their ranges', () => {
    const p = profile()
    expect(TEMPERATURE_RANGE).toEqual([2000, 50000])
    expect(TINT_RANGE).toEqual([-150, 150])
    expect(neutralOfWhiteBalance(p, 1000, 0)).toEqual(neutralOfWhiteBalance(p, 2000, 0))
    expect(neutralOfWhiteBalance(p, 90000, 0)).toEqual(neutralOfWhiteBalance(p, 50000, 0))
    expect(neutralOfWhiteBalance(p, 5000, 400)).toEqual(neutralOfWhiteBalance(p, 5000, 150))
    expect(neutralOfWhiteBalance(p, 5000, -400)).toEqual(neutralOfWhiteBalance(p, 5000, -150))
    const wb = whiteBalanceTransform(p, NEUTRALS[0], 90000, -400)
    expect(wb.temperature).toBe(50000)
    expect(wb.tint).toBe(-150)
  })

  it('gives a usable transform at the corners of the ranges', () => {
    // Warm and magenta (2000 K, +150) puts the white point's camera blue below zero on the synthetic profile.
    const p = profile()
    for (const kelvin of TEMPERATURE_RANGE) {
      for (const tint of TINT_RANGE) {
        const n = neutralOfWhiteBalance(p, kelvin, tint)
        expect(n[1]).toBe(1)
        for (const v of n) expect(Number.isFinite(v) && v > 0).toBe(true)
        const wb = whiteBalanceTransform(p, NEUTRALS[0], kelvin, tint)
        for (const v of wb.cameraToProPhoto) expect(Number.isFinite(v)).toBe(true)
        expect(Number.isFinite(wb.baselineExposureOffset)).toBe(true)
      }
    }
  })

  it('maps the temperature to a slider even in mired', () => {
    expect(temperatureToSlider(2000)).toBe(0)
    expect(temperatureToSlider(50000)).toBeCloseTo(1, 12)
    const t5000 = temperatureToSlider(5000)
    expect(t5000).toBeGreaterThan(0.55)
    expect(t5000).toBeLessThan(0.75)
    // Even in mired: halfway along the slider is halfway between 500 and 20 mired.
    expect(1e6 / sliderToTemperature(0.5)).toBeCloseTo(260, 9)
    for (const k of [2000, 2856, 5000, 6504, 12000, 50000]) expect(sliderToTemperature(temperatureToSlider(k))).toBeCloseTo(k, 6)
    for (const s of [0, 0.1, 0.5, 0.9, 1]) expect(temperatureToSlider(sliderToTemperature(s))).toBeCloseTo(s, 12)
    expect(temperatureToSlider(1000)).toBe(0)
    expect(temperatureToSlider(90000)).toBe(1)
    expect(sliderToTemperature(-0.5)).toBe(2000)
    expect(sliderToTemperature(1.5)).toBeCloseTo(50000, 6)
  })
})
