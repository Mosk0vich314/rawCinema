import { describe, expect, it } from 'vitest'
import { PROPHOTO_TO_SRGB } from '../../engine/gl/colorSpace'
import {
  beyondCeiling,
  DEVELOPED_CEILING_PIXELS,
  DEVELOPED_MAX_PIXELS,
  DEVELOPED_MAX_SIDE,
  developedCamera,
  reductionFactor,
  reductionReason,
  routePhoto,
  SRGB_TO_LINEAR16,
} from './developed'
import { buildDngLike } from './tiff.testutil'

function apply(m: number[], v: number[]): number[] {
  return [0, 1, 2].map((r) => m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2])
}

function multiply(a: number[], b: number[]): number[] {
  return Array.from({ length: 9 }, (_, i) => {
    const r = Math.floor(i / 3)
    const c = i % 3
    return a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]
  })
}

describe('SRGB_TO_LINEAR16', () => {
  it('maps the 8-bit sRGB values to linear 16-bit values', () => {
    expect(SRGB_TO_LINEAR16).toHaveLength(256)
    expect(SRGB_TO_LINEAR16[0]).toBe(0)
    expect(SRGB_TO_LINEAR16[255]).toBe(65535)
    // 128 / 255 decodes to 0.21586 linear, 14146.4 of 65535.
    expect(Math.abs(SRGB_TO_LINEAR16[128] - 14146.4)).toBeLessThanOrEqual(1)
    for (let i = 1; i < 256; i++) expect(SRGB_TO_LINEAR16[i]).toBeGreaterThan(SRGB_TO_LINEAR16[i - 1])
  })
})

describe('reductionFactor', () => {
  it('is 1 up to the limit and the smallest whole factor above it', () => {
    expect(DEVELOPED_MAX_PIXELS).toBe(60_000_000)
    expect(reductionFactor(8160, 6120)).toBe(1)
    expect(reductionFactor(10000, 6000)).toBe(1)
    expect(reductionFactor(10001, 6000)).toBe(2)
    expect(reductionFactor(16320, 12240)).toBe(2)
    expect(reductionFactor(30000, 20000)).toBe(4)
  })

  it('does not hang or return 0 for unusable sizes', () => {
    expect(reductionFactor(0, 0)).toBe(1)
    expect(reductionFactor(Number.NaN, 100)).toBe(1)
  })

  it('also keeps the longer side within the GPU limit', () => {
    expect(DEVELOPED_MAX_SIDE).toBe(16384)
    expect(reductionFactor(17000, 3500)).toBe(2) // 59.5 MP, under the pixel limit but too wide
    expect(reductionFactor(16384, 3000)).toBe(1)
    expect(reductionFactor(16385, 3000)).toBe(2)
    expect(reductionFactor(40000, 1000)).toBe(3)
    expect(reductionFactor(3000, 32769)).toBe(3)
  })
})

describe('reductionReason', () => {
  it('is null without a reduction, megapixels when the pixel limit applies and side when only the side does', () => {
    expect(reductionReason(8160, 6120)).toBeNull()
    expect(reductionReason(16384, 3000)).toBeNull()
    expect(reductionReason(10001, 6000)).toBe('megapixels')
    expect(reductionReason(30000, 20000)).toBe('megapixels') // both limits apply: megapixels first
    expect(reductionReason(17000, 3500)).toBe('side')
    expect(reductionReason(16385, 3000)).toBe('side')
    expect(reductionReason(0, 0)).toBeNull()
  })
})

describe('beyondCeiling', () => {
  it('lets the 200 MP mode of the phone through and stops a frame header above 250 MP', () => {
    expect(DEVELOPED_CEILING_PIXELS).toBe(250_000_000)
    expect(beyondCeiling({ width: 16320, height: 12240 })).toBe(false)
    expect(beyondCeiling({ width: 20000, height: 12500 })).toBe(false)
    expect(beyondCeiling({ width: 20001, height: 12500 })).toBe(true)
    expect(beyondCeiling({ width: 65535, height: 65535 })).toBe(true)
  })
})

describe('developedCamera', () => {
  it('is a developed camera with no profile data and a neutral exposure', () => {
    for (const space of ['display-p3', 'srgb'] as const) {
      const c = developedCamera(space)
      expect(c.developed).toBe(true)
      expect(c.temperature).toBe(6504)
      expect(c.tint).toBe(0)
      expect(c.hueSatDims).toEqual([1, 1, 1])
      expect(c.hueSat).toHaveLength(0)
      expect(c.lookTable).toBeUndefined()
      expect(c.baselineExposureOffset).toBe(0)
      expect(c.hasToneCurve).toBe(false)
      expect(c.cameraToProPhoto).toHaveLength(9)
    }
  })

  it('records the space it was built for', () => {
    expect(developedCamera('display-p3').space).toBe('display-p3')
    expect(developedCamera('srgb').space).toBe('srgb')
  })

  it('maps white to white', () => {
    for (const space of ['display-p3', 'srgb'] as const) {
      apply(developedCamera(space).cameraToProPhoto, [1, 1, 1]).forEach((v) => expect(v).toBeCloseTo(1, 4))
    }
  })

  it('has the sRGB camera undo the engine ProPhoto-to-sRGB matrix', () => {
    const m = multiply(developedCamera('srgb').cameraToProPhoto, PROPHOTO_TO_SRGB)
    const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1]
    m.forEach((v, i) => expect(Math.abs(v - identity[i])).toBeLessThan(1e-4))
  })

  it('keeps Display P3 red inside ProPhoto, up to a tiny adaptation residue, and more saturated than sRGB red', () => {
    const p3 = apply(developedCamera('display-p3').cameraToProPhoto, [1, 0, 0])
    const srgb = apply(developedCamera('srgb').cameraToProPhoto, [1, 0, 0])
    // The Bradford adaptation leaves P3 red a blue component of about -0.0013 (checked from the primaries).
    p3.forEach((v) => expect(v).toBeGreaterThanOrEqual(-2e-3))
    expect(p3[0]).toBeGreaterThan(srgb[0])
  })
})

describe('routePhoto', () => {
  const header = (...b: number[]) => Uint8Array.from([...b, ...new Array(32).fill(0)]).buffer

  it('sends a JPEG to the developed path', () => {
    expect(routePhoto(header(0xff, 0xd8, 0xff, 0xe0))).toBe('developed')
  })

  it('sends a DNG with JPEG XL raw data and a preview to the preview', () => {
    const built = buildDngLike({ rawCompression: 52546, previews: [{ width: 800, height: 600 }] })
    expect(routePhoto(built.buffer)).toBe('preview')
  })

  it('sends another DNG with a preview to LibRaw first, then the preview', () => {
    const built = buildDngLike({ rawCompression: 7, previews: [{ width: 800, height: 600 }] })
    expect(routePhoto(built.buffer)).toBe('raw-then-preview')
  })

  it('sends any other TIFF to LibRaw', () => {
    expect(routePhoto(buildDngLike({ dng: false, previews: [{ width: 800, height: 600 }] }).buffer)).toBe('raw')
    expect(routePhoto(buildDngLike({ previews: [] }).buffer)).toBe('raw')
    expect(routePhoto(buildDngLike({ rawCompression: 52546, previews: [] }).buffer)).toBe('raw')
  })

  it('sends anything else to LibRaw, then the browser', () => {
    expect(routePhoto(header(0x89, 0x50, 0x4e, 0x47))).toBe('raw-then-developed')
    expect(routePhoto(new ArrayBuffer(0))).toBe('raw-then-developed')
  })
})
