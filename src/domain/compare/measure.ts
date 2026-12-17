// How the comparison tool measures a render against a reference: both box-downscaled by a whole factor to the same
// long edge, compared with CIEDE2000, and laid out side by side (render | reference | difference map).

import { breakdown, type Breakdown } from './breakdown'
import { compareImages } from './ciede2000'

/** CIEDE2000 shown as white in the difference map. */
export const DELTA_E_MAP_FULL = 20

export interface RgbaImage {
  rgba: Uint8Array | Uint8ClampedArray
  width: number
  height: number
}

/** Averages each factor x factor block of an RGBA image (sRGB-encoded values, rounded; alpha set to 255). */
export function boxDownscale(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, factor: number): Uint8Array {
  const w = width / factor
  const h = height / factor
  if (!Number.isInteger(w) || !Number.isInteger(h)) throw new Error(`${width}x${height} does not divide by ${factor}`)
  const out = new Uint8Array(w * h * 4)
  const n = factor * factor
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4
      for (let c = 0; c < 3; c++) {
        let sum = 0
        for (let dy = 0; dy < factor; dy++) {
          const row = ((y * factor + dy) * width + x * factor) * 4 + c
          for (let dx = 0; dx < factor; dx++) sum += rgba[row + dx * 4]
        }
        out[o + c] = Math.round(sum / n)
      }
      out[o + 3] = 255
    }
  return out
}

/** The downscale factor that brings width x height to the long edge, which must be a whole number. */
export function factorFor(width: number, height: number, longEdge: number, what: string): number {
  const factor = Math.max(width, height) / longEdge
  if (!Number.isInteger(factor)) throw new Error(`${what} is ${width}x${height}: no whole downscale factor to a long edge of ${longEdge}`)
  return factor
}

export interface Measurement {
  width: number
  height: number
  mean: number
  p95: number
  meanLightness: { render: number; reference: number }
  /** The difference by tonal band of the reference and by area of the frame. */
  breakdown: Breakdown
  /** RGBA, 3 x width by height: render, reference and CIEDE2000 map (0 black, DELTA_E_MAP_FULL and above white). */
  side: Uint8Array
}

/** Downscales render and reference to the long edge and measures their difference. */
export function measureImages(render: RgbaImage, reference: RgbaImage, longEdge: number): Measurement {
  const small = boxDownscale(render.rgba, render.width, render.height, factorFor(render.width, render.height, longEdge, 'the render'))
  const referenceSmall = boxDownscale(reference.rgba, reference.width, reference.height, factorFor(reference.width, reference.height, longEdge, 'the reference'))
  const scale = longEdge / Math.max(render.width, render.height)
  const width = render.width * scale
  const height = render.height * scale
  if (referenceSmall.length !== small.length || reference.width * render.height !== reference.height * render.width) {
    throw new Error(`the reference (${reference.width}x${reference.height}) and the render (${render.width}x${render.height}) differ in shape`)
  }
  const difference = compareImages(small, referenceSmall, width, height)

  const side = new Uint8Array(width * 3 * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const row = y * width * 3
      side.set(small.subarray(i, i + 4), (row + x) * 4)
      side.set(referenceSmall.subarray(i, i + 4), (row + width + x) * 4)
      const v = Math.round(Math.min(1, difference.deltaE[y * width + x] / DELTA_E_MAP_FULL) * 255)
      side.set([v, v, v, 255], (row + 2 * width + x) * 4)
    }
  return {
    width,
    height,
    mean: difference.mean,
    p95: difference.p95,
    meanLightness: difference.meanLightness,
    breakdown: breakdown(difference, width, height),
    side,
  }
}
