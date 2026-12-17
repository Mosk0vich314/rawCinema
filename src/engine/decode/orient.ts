// The camera's framing crop (LibRaw raw_inset_crops) mapped into the pixels of LibRaw's output image, which is
// rotated by the file's orientation and, for a half-size decode, has half the sensor's width and height.

export interface Crop {
  left: number
  top: number
  width: number
  height: number
}

/**
 * The part of LibRaw's metadata (as libraw-wasm 1.6.0 reports it) that the crop depends on. width and height are the
 * image size after the rotation: libraw-wasm swaps them for flip 5 and 6 (a portrait file), while raw_inset_crops stay
 * on the unrotated sensor, and both are the full size even for a half-size decode (observed on synthetic DNG files,
 * tests/gpu/orientation.test.mjs).
 */
export interface CropMetadata {
  width: number
  height: number
  flip: number
  raw_inset_crops?: { cleft: number; ctop: number; cwidth: number; cheight: number }[]
}

/**
 * Maps a crop given on the unrotated sensor into the image LibRaw outputs for a flip code: 0 none, 3 180 degrees,
 * 5 90 degrees counter-clockwise, 6 90 degrees clockwise. Mirrored codes do not occur in camera files.
 */
export function orientCrop(crop: Crop, flip: number, sensorWidth: number, sensorHeight: number): Crop {
  const { left, top, width, height } = crop
  switch (flip) {
    case 0:
      return { left, top, width, height }
    case 3:
      return { left: sensorWidth - left - width, top: sensorHeight - top - height, width, height }
    case 5:
      return { left: top, top: sensorWidth - left - width, width: height, height: width }
    case 6:
      return { left: sensorHeight - top - height, top: left, width: height, height: width }
    default:
      throw new Error(`unsupported flip code ${flip}`)
  }
}

/** True for the flip codes that turn the image by 90 degrees (width and height trade places). */
const turned = (flip: number) => flip === 5 || flip === 6

/** The unrotated sensor size, from the turned size libraw-wasm reports. */
function sensorSize(meta: CropMetadata): { width: number; height: number } {
  return turned(meta.flip) ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height }
}

/** Size of LibRaw's output image: the reported (already turned) size, halved and rounded up for a half-size decode. */
export function outputSize(meta: CropMetadata, half: boolean): { width: number; height: number } {
  return half ? { width: Math.ceil(meta.width / 2), height: Math.ceil(meta.height / 2) } : { width: meta.width, height: meta.height }
}

/** The camera's crop in LibRaw's output image; the full frame when the first crop entry is unused or invalid. */
export function cropFromMetadata(meta: CropMetadata, half: boolean): Crop {
  const sensor = sensorSize(meta)
  const entry = meta.raw_inset_crops?.[0]
  const valid =
    entry !== undefined &&
    entry.cwidth > 0 &&
    entry.cheight > 0 &&
    entry.cleft + entry.cwidth <= sensor.width &&
    entry.ctop + entry.cheight <= sensor.height
  const sensorCrop: Crop = valid
    ? { left: entry.cleft, top: entry.ctop, width: entry.cwidth, height: entry.cheight }
    : { left: 0, top: 0, width: sensor.width, height: sensor.height }
  if (!half) return orientCrop(sensorCrop, meta.flip, sensor.width, sensor.height)
  // LibRaw's half-size image is ceil(width / 2) by ceil(height / 2); the crop shrinks to whole pixels inside it.
  const halfCrop: Crop = valid
    ? {
        left: Math.ceil(sensorCrop.left / 2),
        top: Math.ceil(sensorCrop.top / 2),
        width: Math.floor(sensorCrop.width / 2),
        height: Math.floor(sensorCrop.height / 2),
      }
    : { left: 0, top: 0, width: Math.ceil(sensor.width / 2), height: Math.ceil(sensor.height / 2) }
  return orientCrop(halfCrop, meta.flip, Math.ceil(sensor.width / 2), Math.ceil(sensor.height / 2))
}
