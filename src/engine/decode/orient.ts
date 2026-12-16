// The camera's framing crop (LibRaw raw_inset_crops) mapped into the pixels of LibRaw's output image, which is
// rotated by the file's orientation and, for a half-size decode, has half the sensor's width and height.

export interface Crop {
  left: number
  top: number
  width: number
  height: number
}

/** The part of LibRaw's metadata that the crop depends on; width and height are the unrotated sensor size. */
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

/** The camera's crop in LibRaw's output image; the full frame when the first crop entry is unused or invalid. */
export function cropFromMetadata(meta: CropMetadata, half: boolean): Crop {
  const entry = meta.raw_inset_crops?.[0]
  const valid =
    entry !== undefined &&
    entry.cwidth > 0 &&
    entry.cheight > 0 &&
    entry.cleft + entry.cwidth <= meta.width &&
    entry.ctop + entry.cheight <= meta.height
  const sensorCrop: Crop = valid
    ? { left: entry.cleft, top: entry.ctop, width: entry.cwidth, height: entry.cheight }
    : { left: 0, top: 0, width: meta.width, height: meta.height }
  if (!half) return orientCrop(sensorCrop, meta.flip, meta.width, meta.height)
  // LibRaw's half-size image is ceil(width / 2) by ceil(height / 2); the crop shrinks to whole pixels inside it.
  const halfCrop: Crop = valid
    ? {
        left: Math.ceil(sensorCrop.left / 2),
        top: Math.ceil(sensorCrop.top / 2),
        width: Math.floor(sensorCrop.width / 2),
        height: Math.floor(sensorCrop.height / 2),
      }
    : { left: 0, top: 0, width: Math.ceil(meta.width / 2), height: Math.ceil(meta.height / 2) }
  return orientCrop(halfCrop, meta.flip, Math.ceil(meta.width / 2), Math.ceil(meta.height / 2))
}
