// Camera RGB to linear ProPhoto RGB for one white balance, following the DNG specification 1.6.0.0, chapter
// "Mapping Camera Color Space to CIE XYZ Space": the camera neutral gives a white point by iterating with the
// colour matrices, its correlated colour temperature weights the two calibrations (linear in inverse temperature,
// the closest calibration outside them), and the forward matrix maps white-balanced camera RGB to XYZ D50.

import type { DcpProfile } from './parseDcp'

export interface CameraTransform {
  /** As-shot estimate in kelvin and Adobe tint units, for display only. */
  temperature: number
  tint: number
  /** 9 numbers, row-major: white-balanced camera RGB (raw divided by the neutral) to linear ProPhoto RGB. */
  cameraToProPhoto: number[]
  /** Hue/sat table blended between the two illuminants, same layout as DcpProfile.hueSatData1. */
  hueSatDims: [number, number, number]
  hueSat: Float32Array
  lookTableDims?: [number, number, number]
  lookTable?: Float32Array
  baselineExposureOffset: number
  /** The profile has its own ProfileToneCurve. The renderer does not apply it (it uses Adobe's default curve). */
  hasToneCurve: boolean
  /** The image is already developed (a JPEG): the renderer applies no base curve to it. */
  developed?: boolean
  /** The colour space of a developed picture, which the matrix above was built for. */
  space?: 'display-p3' | 'srgb'
}

type Vec3 = [number, number, number]

/** Correlated colour temperature of each supported EXIF light source code (CIE illuminants A and D65). */
const ILLUMINANT_TEMPERATURE: Record<number, number> = { 17: 2856, 21: 6504 }

/** D50 white point as used by the DNG SDK (dng_xy_coord.h). */
const D50_XY: [number, number] = [0.3457, 0.3585]
const D50_XYZ = xyToXyz(D50_XY)

/** XYZ D50 to linear ProPhoto (ROMM) RGB, derived from its primaries so that D50 maps to (1, 1, 1). */
const XYZ_TO_PROPHOTO = invert(rgbToXyz([0.7347, 0.2653], [0.1596, 0.8404], [0.0366, 0.0001], D50_XYZ))

/**
 * Robertson's isotemperature lines: [mired, u, v, slope] (CIE 1960 uv). Wyszecki and Stiles, "Color Science",
 * 2nd ed., 1982, pp. 227-228, with the u at 325 mired corrected to 0.24792 (as in Bruce Lindbloom's
 * implementation and the DNG SDK).
 */
const ROBERTSON: readonly (readonly [number, number, number, number])[] = [
  [0, 0.18006, 0.26352, -0.24341],
  [10, 0.18066, 0.26589, -0.25479],
  [20, 0.18133, 0.26846, -0.26876],
  [30, 0.18208, 0.27119, -0.28539],
  [40, 0.18293, 0.27407, -0.3047],
  [50, 0.18388, 0.27709, -0.32675],
  [60, 0.18494, 0.28021, -0.35156],
  [70, 0.18611, 0.28342, -0.37915],
  [80, 0.1874, 0.28668, -0.40955],
  [90, 0.1888, 0.28997, -0.44278],
  [100, 0.19032, 0.29326, -0.47888],
  [125, 0.19462, 0.30141, -0.58204],
  [150, 0.19962, 0.30921, -0.70471],
  [175, 0.20525, 0.31647, -0.84901],
  [200, 0.21142, 0.32312, -1.0182],
  [225, 0.21807, 0.32909, -1.2168],
  [250, 0.22511, 0.33439, -1.4512],
  [275, 0.23247, 0.33904, -1.7298],
  [300, 0.2401, 0.34308, -2.0637],
  [325, 0.24792, 0.34655, -2.4681],
  [350, 0.25591, 0.34951, -2.9641],
  [375, 0.264, 0.352, -3.5814],
  [400, 0.27218, 0.35407, -4.3633],
  [425, 0.28039, 0.35577, -5.3762],
  [450, 0.28863, 0.35714, -6.7262],
  [475, 0.29685, 0.35823, -8.5955],
  [500, 0.30505, 0.35907, -11.324],
  [525, 0.3132, 0.35968, -15.628],
  [550, 0.32129, 0.36011, -23.325],
  [575, 0.32931, 0.36038, -40.77],
  [600, 0.33724, 0.36051, -116.45],
]

/** Adobe's tint units per unit of uv distance from the Planckian locus (DNG SDK, dng_temperature.cpp). */
const TINT_SCALE = -3000

/** Lightroom's ranges of the white balance sliders: kelvin, and tint units. */
export const TEMPERATURE_RANGE: [number, number] = [2000, 50000]
export const TINT_RANGE: [number, number] = [-150, 150]

/** Camera neutral (the raw RGB of a white surface, green 1) from LibRaw's white balance multipliers. */
export function neutralFromCamMul(camMul: number[]): [number, number, number] {
  const [r, g, b] = camMul
  if (![r, g, b].every((v) => Number.isFinite(v) && v > 0)) throw new Error(`invalid white balance multipliers ${camMul}`)
  return [g / r, 1, g / b]
}

export function cameraTransform(dcp: DcpProfile, neutral: [number, number, number]): CameraTransform {
  if (!neutral.every((v) => Number.isFinite(v) && v > 0)) throw new Error(`invalid camera neutral ${neutral}`)
  const t1 = illuminantTemperature(dcp.illuminant1)
  const t2 = illuminantTemperature(dcp.illuminant2)
  const weightAt = (xy: [number, number]) => calibrationWeight(robertson(xy).temperature, t1, t2)

  const white = neutralToXy(dcp, neutral, weightAt)
  const { temperature, tint } = robertson(white)
  const g = weightAt(white)
  const forward = blend(normalizeForward(dcp.forwardMatrix1), normalizeForward(dcp.forwardMatrix2), g)
  return {
    temperature,
    tint,
    cameraToProPhoto: multiply(XYZ_TO_PROPHOTO, forward),
    hueSatDims: [...dcp.hueSatDims],
    hueSat: Float32Array.from(blend(Array.from(dcp.hueSatData1), Array.from(dcp.hueSatData2), g)),
    lookTableDims: dcp.lookTableDims ? [...dcp.lookTableDims] : undefined,
    lookTable: dcp.lookTableData ? Float32Array.from(dcp.lookTableData) : undefined,
    baselineExposureOffset: dcp.baselineExposureOffset,
    hasToneCurve: dcp.toneCurve !== undefined,
  }
}

/**
 * Camera neutral (green 1) of the white point with this temperature and tint, both clamped to their ranges: the
 * inverse of `robertson` gives the white point, the colour matrices interpolated at the temperature give its camera
 * RGB. cameraTransform(dcp, neutral) estimates the same temperature and tint back. A white point far off the camera's
 * gamut can give a channel at or below zero; as the DNG SDK does (dng_color_spec::SetWhiteXY), the camera white is
 * scaled so its largest entry is 1 and every entry pinned to [0.001, 1] before green is brought back to 1.
 */
export function neutralOfWhiteBalance(dcp: DcpProfile, temperature: number, tint: number): [number, number, number] {
  const kelvin = clamp(temperature, ...TEMPERATURE_RANGE)
  const g = calibrationWeight(kelvin, illuminantTemperature(dcp.illuminant1), illuminantTemperature(dcp.illuminant2))
  const white = apply(blend(dcp.colorMatrix1, dcp.colorMatrix2, g), xyToXyz(whitePoint(kelvin, clamp(tint, ...TINT_RANGE))))
  if (!white.every(Number.isFinite)) throw new Error(`no camera neutral for ${kelvin} K, tint ${tint}`)
  const largest = Math.max(...white)
  const n = white.map((v) => clamp(largest > 0 ? v / largest : 0, 0.001, 1))
  return [n[0] / n[1], 1, n[2] / n[1]]
}

/**
 * The transform for a photo decoded with the as-shot white balance applied (camera RGB divided by `asShot`) but
 * shown with another one: cameraTransform at the new neutral, with the gains asShot[i] / neutral[i] folded into its
 * matrix, divided by the smallest gain m so that every gain is at least 1, and log2(m) added to the exposure offset,
 * which the renderer applies after clipping the matrix's output to 0..1. Mid-tones keep their exposure.
 *
 * A pixel the sensor clipped comes out neutral but at m of white, not at white: the decode has already applied the
 * as-shot balance and clipped every channel at 1, so what lay above that is lost. Gains of at least 1 keep such a pixel
 * at or above 1 in every channel (for a matrix whose negative entries are small) until the renderer clips it to a
 * neutral 1, and the exposure offset then lowers it with everything else. Temperature and tint are the requested ones, clamped to their ranges.
 */
export function whiteBalanceTransform(
  dcp: DcpProfile,
  asShot: [number, number, number],
  temperature: number,
  tint: number,
): CameraTransform {
  if (!asShot.every((v) => Number.isFinite(v) && v > 0)) throw new Error(`invalid camera neutral ${asShot}`)
  const kelvin = clamp(temperature, ...TEMPERATURE_RANGE)
  const tintUnits = clamp(tint, ...TINT_RANGE)
  const neutral = neutralOfWhiteBalance(dcp, kelvin, tintUnits)
  const t = cameraTransform(dcp, neutral)
  const gains = asShot.map((a, i) => a / neutral[i])
  const smallest = Math.min(...gains)
  return {
    ...t,
    temperature: kelvin,
    tint: tintUnits,
    cameraToProPhoto: t.cameraToProPhoto.map((v, i) => (v * gains[i % 3]) / smallest),
    baselineExposureOffset: t.baselineExposureOffset + Math.log2(smallest),
  }
}

/** Position 0..1 of a temperature on the slider, even in mired across TEMPERATURE_RANGE (clamped). */
export function temperatureToSlider(kelvin: number): number {
  const [warm, cool] = TEMPERATURE_RANGE.map((k) => 1e6 / k)
  return clamp((warm - 1e6 / clamp(kelvin, ...TEMPERATURE_RANGE)) / (warm - cool), 0, 1)
}

/** Temperature at slider position t (clamped to 0..1); the inverse of temperatureToSlider. */
export function sliderToTemperature(t: number): number {
  const [warm, cool] = TEMPERATURE_RANGE.map((k) => 1e6 / k)
  return 1e6 / (warm - clamp(t, 0, 1) * (warm - cool))
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

function illuminantTemperature(code: number): number {
  const t = ILLUMINANT_TEMPERATURE[code]
  if (t === undefined) throw new Error(`unsupported calibration illuminant ${code}`)
  return t
}

/** Weight of calibration 1: linear in inverse temperature between t1 and t2, clamped to the closer calibration. */
function calibrationWeight(temperature: number, t1: number, t2: number): number {
  if (t1 === t2) return 1
  const g = (1 / temperature - 1 / t2) / (1 / t1 - 1 / t2)
  return Math.min(1, Math.max(0, g))
}

/**
 * White point (CIE xy) whose camera neutral is `neutral`: guess xy, interpolate the colour matrices at its
 * temperature, take xy of inverse(ColorMatrix) * neutral, repeat until it settles. Starts at D50 and, if it
 * oscillates, settles on the mean of the last two estimates (as the DNG SDK does).
 */
function neutralToXy(dcp: DcpProfile, neutral: Vec3, weightAt: (xy: [number, number]) => number): [number, number] {
  const passes = 30
  let last: [number, number] = [...D50_XY]
  for (let pass = 0; pass < passes; pass++) {
    const colorMatrix = blend(dcp.colorMatrix1, dcp.colorMatrix2, weightAt(last))
    let next = xyzToXy(apply(invert(colorMatrix), neutral))
    if (Math.abs(next[0] - last[0]) + Math.abs(next[1] - last[1]) < 1e-7) return next
    if (pass === passes - 1) next = [(last[0] + next[0]) / 2, (last[1] + next[1]) / 2]
    last = next
  }
  return last
}

/**
 * Correlated colour temperature (Robertson's method) and Adobe tint of a white point. The tint is the distance from
 * the Planckian locus along the interpolated isotemperature line, positive when the white point lies on the green
 * side (Lightroom then renders the image towards magenta to neutralise it).
 */
function robertson([x, y]: [number, number]): { temperature: number; tint: number } {
  const u = (2 * x) / (1.5 - x + 6 * y)
  const v = (3 * y) / (1.5 - x + 6 * y)
  let lastDt = 0
  let lastDu = 0
  let lastDv = 0
  for (let i = 1; i < ROBERTSON.length; i++) {
    const [mired, lu, lv, slope] = ROBERTSON[i]
    // Unit vector along this isotemperature line.
    const len = Math.hypot(1, slope)
    let du = 1 / len
    let dv = slope / len
    // Signed distance of (u, v) from the line: the point lies between lines i-1 and i once it turns negative.
    let dt = -(u - lu) * dv + (v - lv) * du
    if (dt <= 0 || i === ROBERTSON.length - 1) {
      dt = -Math.min(dt, 0)
      const f = i === 1 ? 0 : dt / (lastDt + dt) // weight of line i-1
      const [prevMired, pu, pv] = ROBERTSON[i - 1]
      const temperature = 1e6 / (prevMired * f + mired * (1 - f))
      const uu = u - (pu * f + lu * (1 - f))
      const vv = v - (pv * f + lv * (1 - f))
      du = du * (1 - f) + lastDu * f
      dv = dv * (1 - f) + lastDv * f
      const dl = Math.hypot(du, dv)
      return { temperature, tint: ((uu * du + vv * dv) / dl) * TINT_SCALE }
    }
    lastDt = dt
    lastDu = du
    lastDv = dv
  }
  throw new Error('unreachable')
}

/**
 * White point (CIE xy) of a temperature and tint: the inverse of `robertson`. Starts from the DNG SDK's
 * construction (dng_temperature::Get_xy_coord: the locus point and isotemperature direction interpolated linearly in
 * mired, moved along that direction by the tint), which `robertson` does not invert exactly because it interpolates
 * by distance to the lines; Newton steps in CIE 1960 uv then make robertson(result) match to rounding, so that the
 * as-shot temperature and tint give back the as-shot neutral.
 */
function whitePoint(temperature: number, tint: number): [number, number] {
  const mired = 1e6 / temperature
  const offset = tint / TINT_SCALE
  let i = 0
  while (i < ROBERTSON.length - 2 && mired >= ROBERTSON[i + 1][0]) i++
  const [m0, u0, v0, s0] = ROBERTSON[i]
  const [m1, u1, v1, s1] = ROBERTSON[i + 1]
  const f = (m1 - mired) / (m1 - m0) // weight of line i
  const l0 = Math.hypot(1, s0)
  const l1 = Math.hypot(1, s1)
  const du = f / l0 + (1 - f) / l1
  const dv = (f * s0) / l0 + ((1 - f) * s1) / l1
  const dl = Math.hypot(du, dv)
  let uv: [number, number] = [u0 * f + u1 * (1 - f) + (du / dl) * offset, v0 * f + v1 * (1 - f) + (dv / dl) * offset]

  const residual = ([u, v]: [number, number]): [number, number] => {
    const r = robertson(uvToXy(u, v))
    return [1e6 / r.temperature - mired, r.tint - tint]
  }
  const h = 1e-7
  for (let pass = 0; pass < 20; pass++) {
    const [e0, e1] = residual(uv)
    if (Math.abs(e0) < 1e-9 && Math.abs(e1) < 1e-9) break
    const [a0, a1] = residual([uv[0] + h, uv[1]])
    const [b0, b1] = residual([uv[0], uv[1] + h])
    // Jacobian of (mired, tint) with respect to (u, v), by forward differences.
    const [j00, j10, j01, j11] = [(a0 - e0) / h, (a1 - e1) / h, (b0 - e0) / h, (b1 - e1) / h]
    const det = j00 * j11 - j01 * j10
    uv = [uv[0] - (j11 * e0 - j01 * e1) / det, uv[1] - (j00 * e1 - j10 * e0) / det]
  }
  return uvToXy(...uv)
}

function uvToXy(u: number, v: number): [number, number] {
  const d = 2 * u - 8 * v + 4
  return [(3 * u) / d, (2 * v) / d]
}

/** Scales each row so the matrix maps camera (1, 1, 1) exactly to XYZ D50, as the specification requires. */
function normalizeForward(m: number[]): number[] {
  const sums = [0, 1, 2].map((r) => m[r * 3] + m[r * 3 + 1] + m[r * 3 + 2])
  return m.map((v, i) => (v * D50_XYZ[Math.floor(i / 3)]) / sums[Math.floor(i / 3)])
}

function blend(a: ArrayLike<number>, b: ArrayLike<number>, wa: number): number[] {
  return Array.from({ length: a.length }, (_, i) => (wa === 1 ? a[i] : wa === 0 ? b[i] : wa * a[i] + (1 - wa) * b[i]))
}

function xyToXyz([x, y]: [number, number]): Vec3 {
  return [x / y, 1, (1 - x - y) / y]
}

function xyzToXy([X, Y, Z]: Vec3): [number, number] {
  const total = X + Y + Z
  return total > 0 ? [X / total, Y / total] : [...D50_XY]
}

/** RGB to XYZ matrix of a colour space from its primaries' xy and its white point's XYZ. */
function rgbToXyz(r: [number, number], g: [number, number], b: [number, number], white: Vec3): number[] {
  const [xr, xg, xb] = [xyToXyz(r), xyToXyz(g), xyToXyz(b)]
  const primaries = [xr[0], xg[0], xb[0], xr[1], xg[1], xb[1], xr[2], xg[2], xb[2]]
  const s = apply(invert(primaries), white)
  return primaries.map((v, i) => v * s[i % 3])
}

function apply(m: number[], v: Vec3): Vec3 {
  return [0, 1, 2].map((r) => m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2]) as Vec3
}

function multiply(a: number[], b: number[]): number[] {
  return Array.from({ length: 9 }, (_, i) => {
    const r = Math.floor(i / 3)
    const c = i % 3
    return a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]
  })
}

function invert(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, k] = m
  const det = a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g)
  if (Math.abs(det) < 1e-12) throw new Error('singular colour matrix')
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
