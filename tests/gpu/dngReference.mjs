// CPU reference of the base, output and RGB table passes for the GPU tests, written from Adobe DNG SDK 1.7.1
// (RefBaselineHueSatMap, DNG_RGBtoHSV, DNG_HSVtoRGB, RefBaselineRGBTone, dng_render_task::ProcessArea,
// RefRGBtoRGBTable3D).

const clamp01 = (v) => Math.min(1, Math.max(0, v))
const apply = (m, v) => [0, 1, 2].map((r) => m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2])

/** Hue 0..6, saturation and value 0..1. */
export function rgbToHsv([r, g, b]) {
  const v = Math.max(r, g, b)
  const gap = v - Math.min(r, g, b)
  if (gap <= 0) return [0, 0, v]
  let h
  if (r === v) {
    h = (g - b) / gap
    if (h < 0) h += 6
  } else if (g === v) h = 2 + (b - r) / gap
  else h = 4 + (r - g) / gap
  return [h, gap / v, v]
}

export function hsvToRgb([h, s, v]) {
  if (s <= 0) return [v, v, v]
  h = ((h % 6) + 6) % 6
  const i = Math.floor(h)
  const f = h - i
  const p = v * (1 - s)
  const q = v * (1 - s * f)
  const t = v * (1 - s * (1 - f))
  return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6]
}

/** dims: hue, saturation, value divisions; data: value outermost, then hue, saturation innermost. */
export function hueSatMap(rgb, [hues, sats, vals], data) {
  const [h, s, v] = rgbToHsv(rgb)
  const hScaled = hues < 2 ? 0 : (h * hues) / 6
  const sScaled = s * (sats - 1)
  let h0 = Math.trunc(hScaled)
  let h1 = h0 + 1
  if (h0 >= hues - 1) {
    h0 = hues - 1
    h1 = 0
  }
  const s0 = Math.min(Math.trunc(sScaled), sats - 2)
  const hf = hScaled - h0
  const sf = sScaled - s0
  let v0 = 0
  let vf = 0
  if (vals > 1) {
    const vScaled = v * (vals - 1)
    v0 = Math.min(Math.trunc(vScaled), vals - 2)
    vf = vScaled - v0
  }
  const at = (vi, hi, si) => data.slice(((vi * hues + hi) * sats + si) * 3, ((vi * hues + hi) * sats + si) * 3 + 3)
  const mix = (a, b, t) => a.map((x, i) => x * (1 - t) + b[i] * t)
  const v1 = vals > 1 ? v0 + 1 : 0
  const atS = (si) => mix(mix(at(v0, h0, si), at(v0, h1, si), hf), mix(at(v1, h0, si), at(v1, h1, si), hf), vf)
  const [shift, satScale, valScale] = mix(atS(s0), atS(s0 + 1), sf)
  return hsvToRgb([h + (shift * 6) / 360, Math.min(s * satScale, 1), clamp01(v * valScale)])
}

/** RefBaselineRGBTone: curve on the largest and smallest channel, middle channel keeps its relative position. */
export function rgbTone(rgb, curve) {
  const c = rgb.map(clamp01)
  const hi = Math.max(...c)
  const lo = Math.min(...c)
  if (hi === lo) return c.map(() => curve(hi))
  const [hiOut, loOut] = [curve(hi), curve(lo)]
  return c.map((x) => loOut + ((hiOut - loOut) * (x - lo)) / (hi - lo))
}

export const encodeSrgb = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)

/** Expected sRGB 0..255 output of one patch, base curve off. camera: the SyntheticCamera given to the harness. */
export function referencePatch(pixel, camera, exposure, { proPhotoToSrgb, exposureStopsPerUnit }) {
  const quantized = pixel.map((v) => Math.round(clamp01(v) * 65535) / 65535)
  let c = apply(camera.cameraToProPhoto, quantized).map(clamp01)
  c = hueSatMap(c, camera.hueSatDims, camera.hueSat)
  const gain = 2 ** (exposureStopsPerUnit * exposure + camera.baselineExposureOffset)
  c = c.map((v) => clamp01(v * gain))
  if (camera.lookTable) c = hueSatMap(c, camera.lookTableDims, camera.lookTable)
  return apply(proPhotoToSrgb, c).map((v) => Math.round(encodeSrgb(clamp01(v)) * 255))
}


// RGB tables (dng_rgb_to_rgb_table_data and RefRGBtoRGBTable3D in dng_big_table.cpp and dng_reference.cpp), for a
// pipeline without overrange support: the input is clipped to 0..1 in the table's primaries; with gamut extension the
// clipped-off excess is added back after the table.

/** RGB to XYZ D50 of the colour spaces the tables name (dng_color_space.cpp), before scaling the white to D50. */
const TO_PCS = {
  proPhoto: [0.7977, 0.1352, 0.0313, 0.288, 0.7119, 0.0001, 0, 0, 0.8249],
  sRGB: [0.4361, 0.3851, 0.1431, 0.2225, 0.7169, 0.0606, 0.0139, 0.0971, 0.7141],
  adobe: [0.6097, 0.2053, 0.1492, 0.3111, 0.6257, 0.0632, 0.0195, 0.0609, 0.7446],
  p3: [0.5151, 0.292, 0.1571, 0.2412, 0.6922, 0.0666, -0.001, 0.0419, 0.7843],
  rec2020: [0.6735, 0.1657, 0.1251, 0.2791, 0.6753, 0.0456, -0.0019, 0.03, 0.7971],
}
/** Table primaries codes 0..4 (dng_rgb_table::primaries_enum); ProPhoto needs no matrix. */
const PRIMARIES = ['sRGB', 'adobe', 'proPhoto', 'p3', 'rec2020']

const D50 = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585]
const toD50 = (m) => m.map((v, i) => (v * D50[Math.floor(i / 3)]) / (m[Math.floor(i / 3) * 3] + m[Math.floor(i / 3) * 3 + 1] + m[Math.floor(i / 3) * 3 + 2]))
const multiply = (a, b) => Array.from({ length: 9 }, (_, i) => [0, 1, 2].reduce((s, k) => s + a[Math.floor(i / 3) * 3 + k] * b[k * 3 + (i % 3)], 0))
function invert(m) {
  const [a, b, c, d, e, f, g, h, k] = m
  const det = a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g)
  return [e * k - f * h, c * h - b * k, b * f - c * e, f * g - d * k, a * k - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map((v) => v / det)
}

/** dng_spline.h EvaluateSplineSegment. */
function splineSegment(x, x0, y0, s0, x1, y1, s1) {
  const a = x1 - x0
  const b = (x - x0) / a
  const c = (x1 - x) / a
  return (y0 * (2 - c + b) + s0 * a * b) * c * c + (y1 * (2 - b + c) - s1 * a * c) * b * b
}
/** A power law with the SDK's spline toe (slope 32 at 0). */
const toed = (gamma, x1, y1, slope1) => (x) => (x <= x1 ? splineSegment(x, 0, 0, 32, x1, y1, slope1) : x ** gamma)
/** Table gamma codes 0..4 (dng_rgb_table::gamma_enum): encoding functions from dng_color_space. */
const GAMMA_ENCODE = [
  null,
  encodeSrgb,
  toed(1 / 1.8, 8.2118790552e-4, 0.019310851, 13.064306598),
  toed(1 / 2.2, 0.0034800731, 0.0763027458, 9.9661890075),
  (x) => (x <= 0.0180539685108078 ? 4.5 * x : 1.0992968268094429 * x ** 0.45 - 0.0992968268094429),
]
/** Inverse of a increasing function on 0..1 by bisection. */
const inverse = (f) => (y) => {
  let [lo, hi] = [0, 1]
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2
    if (f(mid) < y) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/**
 * The table applied to linear ProPhoto (0..1). table: { divisions, samples (red slowest, blue fastest), primaries,
 * gamma, gamut }; amount as given to the renderer. Tetrahedral interpolation as RefRGBtoRGBTable3D.
 */
export function rgbTable(rgb, table, amount) {
  const space = PRIMARIES[table.primaries]
  const encodeMatrix = space === 'proPhoto' ? null : multiply(invert(toD50(TO_PCS[space])), toD50(TO_PCS.proPhoto))
  const encodeGamma = GAMMA_ENCODE[table.gamma]
  let c = rgb.map(clamp01)
  let excess = [0, 0, 0]
  if (encodeMatrix) {
    const m = apply(encodeMatrix, c)
    c = m.map(clamp01)
    if (table.gamut === 1) excess = m.map((v, i) => v - c[i])
  }
  if (encodeGamma) c = c.map(encodeGamma)
  const n = table.divisions
  const scaled = c.map((v) => v * (n - 1))
  const i = scaled.map((v) => Math.min(Math.trunc(v), n - 2))
  const [fr, fg, fb] = scaled.map((v, k) => v - i[k])
  const node = ([dr, dg, db]) => {
    const k = (((i[0] + dr) * n + (i[1] + dg)) * n + (i[2] + db)) * 3
    return [0, 1, 2].map((ch) => table.samples[k + ch] / 65535)
  }
  let corners
  if (fg >= fr) {
    if (fb >= fg) corners = [[0, 0, 1], [0, 1, 1], [fb, fg, fr]]
    else if (fb >= fr) corners = [[0, 1, 0], [0, 1, 1], [fg, fb, fr]]
    else corners = [[0, 1, 0], [1, 1, 0], [fg, fr, fb]]
  } else if (fb >= fr) corners = [[0, 0, 1], [1, 0, 1], [fb, fr, fg]]
  else if (fb >= fg) corners = [[1, 0, 0], [1, 0, 1], [fr, fb, fg]]
  else corners = [[1, 0, 0], [1, 1, 0], [fr, fg, fb]]
  const [o1, o2, [f1, f2, f3]] = corners
  const [n0, n1, n2, n3] = [node([0, 0, 0]), node(o1), node(o2), node([1, 1, 1])]
  const looked = [0, 1, 2].map((k) => (1 - f1) * n0[k] + (f1 - f2) * n1[k] + (f2 - f3) * n2[k] + f3 * n3[k])
  c = c.map((v, k) => clamp01(v + amount * (looked[k] - v)))
  if (encodeGamma) c = c.map(inverse(encodeGamma))
  if (encodeMatrix) c = apply(invert(encodeMatrix), c.map((v, k) => v + excess[k])).map(clamp01)
  return c
}
