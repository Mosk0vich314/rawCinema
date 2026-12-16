// Colours without a camera profile: LibRaw's own camera-to-sRGB matrix (rgb_cam, which it builds from the colour
// matrix it holds for each camera model) turned into a camera transform the renderer can use. It has no hue/saturation
// map and no look table, so colours are only approximate next to Adobe's profile; design section 3b names it as the
// fallback.

import type { CameraTransform } from '../../domain/dcp/cameraTransform'
import { multiply, SRGB_TO_PROPHOTO } from './colorSpace'

/** rgbCam: 9 numbers row-major, white-balanced camera RGB to linear sRGB (RawImage.rgbCam). */
export function libRawCameraTransform(rgbCam: number[]): CameraTransform {
  if (rgbCam.length !== 9 || !rgbCam.every(Number.isFinite)) throw new Error(`LibRaw's camera matrix needs 9 finite numbers, not ${rgbCam}`)
  return {
    // Not estimated without a profile; for display only, like a profile's estimate.
    temperature: Number.NaN,
    tint: Number.NaN,
    cameraToProPhoto: multiply(SRGB_TO_PROPHOTO, rgbCam),
    hueSatDims: [0, 0, 0],
    hueSat: new Float32Array(0),
    baselineExposureOffset: 0,
    hasToneCurve: false,
  }
}
