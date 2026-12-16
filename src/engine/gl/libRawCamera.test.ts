import { libRawCameraTransform } from './libRawCamera'
import { PROPHOTO_TO_SRGB } from './colorSpace'

const apply = (m: number[], v: number[]) => [0, 1, 2].map((r) => m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2])

// An invented camera-to-sRGB matrix whose rows sum to 1, as LibRaw's rgb_cam does.
const RGB_CAM = [1.7, -0.6, -0.1, -0.2, 1.5, -0.3, 0.05, -0.45, 1.4]

describe('libRawCameraTransform', () => {
  it('maps white-balanced camera RGB to ProPhoto so that the output conversion gives back rgb_cam', () => {
    const t = libRawCameraTransform(RGB_CAM)
    for (const v of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.2, 0.5, 0.3]]) {
      const viaProPhoto = apply(PROPHOTO_TO_SRGB, apply(t.cameraToProPhoto, v))
      apply(RGB_CAM, v).forEach((x, i) => expect(viaProPhoto[i]).toBeCloseTo(x, 9))
    }
  })

  it('keeps a camera neutral neutral', () => {
    apply(libRawCameraTransform(RGB_CAM).cameraToProPhoto, [0.5, 0.5, 0.5]).forEach((x) => expect(x).toBeCloseTo(0.5, 9))
  })

  it('carries no hue/saturation map, no look table and no exposure offset', () => {
    const t = libRawCameraTransform(RGB_CAM)
    expect(t.hueSat).toHaveLength(0)
    expect(t.lookTable).toBeUndefined()
    expect(t.baselineExposureOffset).toBe(0)
  })

  it('rejects a matrix without 9 finite numbers', () => {
    expect(() => libRawCameraTransform([1, 0, 0])).toThrow()
    expect(() => libRawCameraTransform([1, 0, 0, 0, 1, 0, 0, 0, Number.NaN])).toThrow()
  })
})
