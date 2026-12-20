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

/** Longest stretch reduceImage runs before it lets the page repaint, in milliseconds. */
const REDUCE_SLICE_MS = 25

const defaultPause = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/**
 * For each of m outputs over n inputs, as flat lists: the inputs it covers (index from from[i] up to from[i + 1]) and
 * their weights.
 */
function flatWeights(n: number, m: number): { from: Int32Array; index: Int32Array; weight: Float64Array } {
  const scale = n / m
  const from = new Int32Array(m + 1)
  const index: number[] = []
  const weight: number[] = []
  for (let i = 0; i < m; i++) {
    const a = i * scale
    const b = (i + 1) * scale
    for (let s = Math.floor(a); s < Math.min(n, Math.ceil(b)); s++) {
      index.push(s)
      weight.push((Math.min(b, s + 1) - Math.max(a, s)) / scale)
    }
    from[i + 1] = index.length
  }
  return { from, index: Int32Array.from(index), weight: Float64Array.from(weight) }
}

/**
 * The whole interleaved RGB image (3 values per pixel) area-averaged to w x h and rounded, with the arithmetic of
 * areaResample (the same weights, the same float32 sums in the same order, so the same values), but one output row at
 * a time: it holds two rows of horizontal averages instead of all of them, so a 26-megapixel image costs little more
 * than its reduced copy. Every REDUCE_SLICE_MS or so it awaits pause() (a zero timeout by default), so that the page
 * can repaint during a long reduction.
 */
export async function reduceImage(src: ArrayLike<number>, width: number, height: number, w: number, h: number, pause: () => Promise<void> = defaultPause): Promise<Uint16Array> {
  for (const [name, v] of [['width', width], ['height', height], ['w', w], ['h', h]] as const) {
    if (!Number.isInteger(v) || v <= 0) throw new Error(`${name} must be a positive whole number, not ${v}`)
  }
  if (src.length !== width * height * 3) throw new Error('image data has the wrong length')
  const wx = flatWeights(width, w)
  const wy = flatWeights(height, h)
  const out = new Uint16Array(w * h * 3)
  const sum = new Float32Array(w * 3)
  // The horizontal averages of one source row; the last row an output row reads is kept, as the next may read it too.
  let kept = new Float32Array(w * 3)
  let keptRow = -1
  let scratch = new Float32Array(w * 3)
  const horizontal = (s: number, row: Float32Array) => {
    row.fill(0)
    const base = s * width * 3
    for (let x = 0; x < w; x++) {
      const o = x * 3
      for (let j = wx.from[x]; j < wx.from[x + 1]; j++) {
        const k = wx.weight[j]
        const p = base + wx.index[j] * 3
        row[o] += k * src[p]
        row[o + 1] += k * src[p + 1]
        row[o + 2] += k * src[p + 2]
      }
    }
  }
  let since = performance.now()
  for (let y = 0; y < h; y++) {
    sum.fill(0)
    for (let j = wy.from[y]; j < wy.from[y + 1]; j++) {
      const s = wy.index[j]
      const k = wy.weight[j]
      let row = kept
      if (s !== keptRow) {
        horizontal(s, scratch)
        row = scratch
        if (j === wy.from[y + 1] - 1) {
          ;[kept, scratch] = [scratch, kept]
          keptRow = s
          row = kept
        }
      }
      for (let i = 0; i < w * 3; i++) sum[i] += k * row[i]
    }
    const o = y * w * 3
    for (let i = 0; i < w * 3; i++) out[o + i] = Math.round(sum[i])
    if (performance.now() - since > REDUCE_SLICE_MS) {
      await pause()
      since = performance.now()
    }
  }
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
