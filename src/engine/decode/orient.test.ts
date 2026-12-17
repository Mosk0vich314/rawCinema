import { cropFromMetadata, orientCrop, outputSize } from './orient'

const W = 6240
const H = 4168
const crop = { left: 370, top: 20, width: 5504, height: 4128 }
const entry = { cleft: 370, ctop: 20, cwidth: 5504, cheight: 4128 }

describe('orientCrop', () => {
  it('leaves the crop unchanged for flip 0', () => {
    expect(orientCrop(crop, 0, W, H)).toEqual(crop)
  })

  it('rotates the crop by 180 degrees for flip 3', () => {
    expect(orientCrop(crop, 3, W, H)).toEqual({ left: 366, top: 20, width: 5504, height: 4128 })
  })

  it('rotates the crop 90 degrees clockwise for flip 6', () => {
    expect(orientCrop(crop, 6, W, H)).toEqual({ left: 20, top: 370, width: 4128, height: 5504 })
  })

  it('rotates the crop 90 degrees counter-clockwise for flip 5', () => {
    expect(orientCrop(crop, 5, W, H)).toEqual({ left: 20, top: 366, width: 4128, height: 5504 })
  })

  it('rejects flip codes the camera does not produce', () => {
    expect(() => orientCrop(crop, 1, W, H)).toThrow(/flip/)
  })
})

describe('cropFromMetadata', () => {
  it('halves the camera crop for a half-size decode', () => {
    expect(cropFromMetadata({ width: W, height: H, flip: 0, raw_inset_crops: [entry] }, true)).toEqual({
      left: 185,
      top: 10,
      width: 2752,
      height: 2064,
    })
  })

  it('keeps the camera crop at full size', () => {
    expect(cropFromMetadata({ width: W, height: H, flip: 0, raw_inset_crops: [entry] }, false)).toEqual(crop)
  })

  it('gives the full frame when the first crop entry is unused', () => {
    const unused = { cleft: 65535, ctop: 65535, cwidth: 0, cheight: 0 }
    expect(cropFromMetadata({ width: W, height: H, flip: 0, raw_inset_crops: [unused, entry] }, false)).toEqual({
      left: 0,
      top: 0,
      width: W,
      height: H,
    })
  })

  it('gives the full frame when there are no crop entries (a camera set to 3:2)', () => {
    const full = { left: 0, top: 0, width: W, height: H }
    expect(cropFromMetadata({ width: W, height: H, flip: 0, raw_inset_crops: [] }, false)).toEqual(full)
    expect(cropFromMetadata({ width: W, height: H, flip: 0 }, false)).toEqual(full)
  })

  // libraw-wasm 1.6.0 reports width and height after the rotation: swapped for flip 5 and 6 (tests/gpu/orientation.test.mjs).
  it('gives the rotated full frame for flip 6, whose metadata size is already turned', () => {
    expect(cropFromMetadata({ width: H, height: W, flip: 6 }, false)).toEqual({ left: 0, top: 0, width: H, height: W })
    expect(cropFromMetadata({ width: H, height: W, flip: 5 }, true)).toEqual({ left: 0, top: 0, width: H / 2, height: W / 2 })
  })

  it('orients the camera crop of a portrait file at full size (flip 6 and 5)', () => {
    expect(cropFromMetadata({ width: H, height: W, flip: 6, raw_inset_crops: [entry] }, false)).toEqual({ left: 20, top: 370, width: 4128, height: 5504 })
    expect(cropFromMetadata({ width: H, height: W, flip: 5, raw_inset_crops: [entry] }, false)).toEqual({ left: 20, top: 366, width: 4128, height: 5504 })
  })

  it('orients a camera crop of a file rotated by 180 degrees (flip 3, metadata size not turned)', () => {
    expect(cropFromMetadata({ width: W, height: H, flip: 3, raw_inset_crops: [entry] }, false)).toEqual({ left: 366, top: 20, width: 5504, height: 4128 })
  })

  it('orients a half-size camera crop', () => {
    expect(cropFromMetadata({ width: H, height: W, flip: 6, raw_inset_crops: [entry] }, true)).toEqual({
      left: 10,
      top: 185,
      width: 2064,
      height: 2752,
    })
  })

  it('gives the full frame when the crop entry does not fit the sensor', () => {
    const outside = { cleft: 1000, ctop: 20, cwidth: 5504, cheight: 4128 }
    expect(cropFromMetadata({ width: W, height: H, flip: 0, raw_inset_crops: [outside] }, false)).toEqual({
      left: 0,
      top: 0,
      width: W,
      height: H,
    })
  })
})

describe('outputSize', () => {
  it('is the reported size, halved (rounded up) for a half-size decode', () => {
    expect(outputSize({ width: W, height: H, flip: 0 }, false)).toEqual({ width: W, height: H })
    expect(outputSize({ width: W, height: H, flip: 3 }, true)).toEqual({ width: W / 2, height: H / 2 })
    expect(outputSize({ width: 601, height: 401, flip: 0 }, true)).toEqual({ width: 301, height: 201 })
  })

  it('keeps the turned size libraw-wasm reports for flip 5 and 6', () => {
    expect(outputSize({ width: H, height: W, flip: 6 }, false)).toEqual({ width: H, height: W })
    expect(outputSize({ width: H, height: W, flip: 5 }, true)).toEqual({ width: H / 2, height: W / 2 })
  })
})
