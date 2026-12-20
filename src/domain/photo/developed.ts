// What a developed picture (a JPEG, or the preview inside a DNG) needs to enter the engine as if it were a decoded
// RAW: the 8-bit to linear-16-bit table, the colour matrix of its space, the size limit, and where a file goes.

import { DISPLAY_P3_TO_PROPHOTO, SRGB_TO_PROPHOTO } from '../../engine/gl/colorSpace'
import type { CameraTransform } from '../dcp/cameraTransform'
import { readTiffInfo } from './tiff'

/** Pictures above this many pixels are reduced by a whole factor before they enter the engine. */
export const DEVELOPED_MAX_PIXELS = 60_000_000

/** Longest side the engine takes: the renderer refuses a larger one (the GPU's MAX_TEXTURE_SIZE, 16384 on most). */
export const DEVELOPED_MAX_SIDE = 16384

/**
 * A JPEG whose frame header declares more pixels than this is refused before the browser is asked to decode it. The
 * phone's 200 MP mode (16320x12240, 199.8 MP) passes.
 */
export const DEVELOPED_CEILING_PIXELS = 250_000_000

/** The colour space the browser is asked for when it converts the picture. Both use the sRGB transfer curve. */
export type DevelopedSpace = 'display-p3' | 'srgb'

/** 256 entries: the 8-bit sRGB-encoded value to linear, scaled to 0..65535 and rounded. */
export const SRGB_TO_LINEAR16: Uint16Array = Uint16Array.from({ length: 256 }, (_, i) => {
  const c = i / 255
  const linear = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  return Math.round(linear * 65535)
})

const usable = (width: number, height: number) => width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height)

/**
 * Smallest whole k >= 1 with ceil(w / k) * ceil(h / k) <= DEVELOPED_MAX_PIXELS and the longer of the two reduced sides
 * at most DEVELOPED_MAX_SIDE. 1 for a size that is not usable.
 */
export function reductionFactor(width: number, height: number): number {
  if (!usable(width, height)) return 1
  // Below these two bounds the limits are exceeded whatever the rounding, so start at the larger one.
  let k = Math.max(1, Math.floor(Math.sqrt((width * height) / DEVELOPED_MAX_PIXELS)), Math.ceil(Math.max(width, height) / DEVELOPED_MAX_SIDE) - 1)
  while (
    Math.ceil(width / k) * Math.ceil(height / k) > DEVELOPED_MAX_PIXELS ||
    Math.max(Math.ceil(width / k), Math.ceil(height / k)) > DEVELOPED_MAX_SIDE
  ) {
    k++
  }
  return k
}

/** Why a picture is reduced: it has too many pixels, or a side the GPU cannot take. */
export type ReductionReason = 'megapixels' | 'side'

/** The reason reductionFactor is above 1 for this size (megapixels first when both apply); null when it is 1. */
export function reductionReason(width: number, height: number): ReductionReason | null {
  if (reductionFactor(width, height) === 1) return null
  return Math.ceil(width) * Math.ceil(height) > DEVELOPED_MAX_PIXELS ? 'megapixels' : 'side'
}

/** True when a frame header declares more pixels than DEVELOPED_CEILING_PIXELS. */
export const beyondCeiling = (size: { width: number; height: number }): boolean =>
  size.width * size.height > DEVELOPED_CEILING_PIXELS

/** Linear RGB of the space (D65) to linear ProPhoto (D50, Bradford), row-major. */
export function developedCamera(space: DevelopedSpace): CameraTransform {
  return {
    temperature: 6504,
    tint: 0,
    cameraToProPhoto: [...(space === 'display-p3' ? DISPLAY_P3_TO_PROPHOTO : SRGB_TO_PROPHOTO)],
    hueSatDims: [1, 1, 1],
    hueSat: new Float32Array(0),
    baselineExposureOffset: 0,
    hasToneCurve: false,
    developed: true,
    space,
  }
}

export type PhotoRoute = 'developed' | 'preview' | 'raw' | 'raw-then-preview' | 'raw-then-developed'

/** Compression of a DNG's raw data (JPEG XL) that the LibRaw build cannot read. */
const COMPRESSION_JPEG_XL = 52546

/** Where a file goes by its first bytes (spec, "One decode entry point"). */
export function routePhoto(bytes: ArrayBuffer): PhotoRoute {
  const head = new Uint8Array(bytes, 0, Math.min(3, bytes.byteLength))
  if (head.length === 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'developed'
  const tiff = readTiffInfo(bytes)
  if (!tiff) return 'raw-then-developed'
  if (tiff.isDng && tiff.preview) return tiff.rawCompression === COMPRESSION_JPEG_XL ? 'preview' : 'raw-then-preview'
  return 'raw'
}
