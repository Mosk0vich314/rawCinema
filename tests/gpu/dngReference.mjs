// CPU reference of the base and output passes for the GPU tests, written from Adobe DNG SDK 1.7.1
// (RefBaselineHueSatMap, DNG_RGBtoHSV, DNG_HSVtoRGB, RefBaselineRGBTone, dng_render_task::ProcessArea).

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
