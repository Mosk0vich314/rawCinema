import { describe, expect, it } from 'vitest'
import { cameraTransform, neutralFromCamMul } from './cameraTransform'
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
