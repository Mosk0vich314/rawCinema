import type { RawImage } from '../decode/decoder'
import type { SourceImage } from '../gl/renderer'

/** Longest height of a strip frame in device pixels. */
const MAX_FRAME_HEIGHT = 360

/** Area-average resampling of an interleaved image (channels values per pixel) from a source rectangle to w x h. */
export function areaResample(src: ArrayLike<number>, srcWidth: number, channels: number, rect: { left: number; top: number; width: number; height: number }, w: number, h: number): Float32Array {
  const weights = (n: number, m: number) => {
    // For each of m outputs: the source indices it covers and their weights (summing to 1).
    const scale = n / m
    return Array.from({ length: m }, (_, i) => {
      const from = i * scale
      const to = (i + 1) * scale
      const list: [number, number][] = []
      for (let s = Math.floor(from); s < Math.min(n, Math.ceil(to)); s++) list.push([s, (Math.min(to, s + 1) - Math.max(from, s)) / scale])
      return list
    })
  }
  const wx = weights(rect.width, w)
  const wy = weights(rect.height, h)
  const rows = new Float32Array(rect.height * w * channels)
  for (let y = 0; y < rect.height; y++) {
    const base = ((rect.top + y) * srcWidth + rect.left) * channels
    for (let x = 0; x < w; x++)
      for (const [s, k] of wx[x]) for (let c = 0; c < channels; c++) rows[(y * w + x) * channels + c] += k * src[base + s * channels + c]
  }
  const out = new Float32Array(w * h * channels)
  for (let y = 0; y < h; y++)
    for (const [s, k] of wy[y]) for (let i = 0; i < w * channels; i++) out[y * w * channels + i] += k * rows[s * w * channels + i]
  return out
}

/** Frame size in device pixels: height round(cssHeight * dpr) capped at 360, width by the crop's aspect, both at least 1. */
export function frameSize(crop: { width: number; height: number }, cssHeight: number, dpr: number): [number, number] {
  const h = Math.max(1, Math.min(MAX_FRAME_HEIGHT, Math.round(cssHeight * dpr)))
  const w = Math.max(1, Math.round((crop.width / crop.height) * h))
  return [w, h]
}

/** The image's framing (its crop, or the whole image) area-averaged to w x h, as a SourceImage with no crop. */
export function reduceFraming(image: Pick<RawImage, 'width' | 'height' | 'data' | 'crop'>, w: number, h: number): SourceImage {
  const rect = image.crop ?? { left: 0, top: 0, width: image.width, height: image.height }
  const data = Uint16Array.from(areaResample(image.data, image.width, 3, rect, w, h), (v) => Math.round(v))
  return { width: w, height: h, data }
}
