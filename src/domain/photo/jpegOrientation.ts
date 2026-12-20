// The EXIF Orientation a JPEG carries, without decoding it.

const TAG_ORIENTATION = 0x0112
const TYPE_SHORT = 3
const TYPE_LONG = 4

/**
 * The Orientation tag (1..8) of IFD0 in the JPEG's APP1 "Exif" segment; null when the file is not a JPEG, has no such
 * segment or tag, holds a value outside 1..8 (which browsers ignore) or is cut short. Never throws.
 */
export function jpegOrientation(bytes: ArrayBuffer): number | null {
  try {
    return read(new DataView(bytes))
  } catch {
    return null
  }
}

function read(view: DataView): number | null {
  const n = view.byteLength
  if (n < 4 || view.getUint8(0) !== 0xff || view.getUint8(1) !== 0xd8) return null
  let p = 2
  while (p + 4 <= n) {
    if (view.getUint8(p) !== 0xff) return null
    const marker = view.getUint8(p + 1)
    if (marker === 0xff) {
      p++ // fill byte before a marker
      continue
    }
    p += 2
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue // markers with no length
    if (marker === 0xd9 || marker === 0xda) return null // end of image, or entropy-coded data
    const length = view.getUint16(p, false)
    if (length < 2 || p + length > n) return null
    if (marker === 0xe1 && length >= 8 && isExifHeader(view, p + 2)) return fromTiff(view, p + 8, p + length)
    p += length
  }
  return null
}

/** "Exif\0\0" */
function isExifHeader(view: DataView, at: number): boolean {
  return [0x45, 0x78, 0x69, 0x66, 0, 0].every((b, i) => view.getUint8(at + i) === b)
}

/** The Orientation of IFD0 of the TIFF structure between start and end (offsets inside it are from start). */
function fromTiff(view: DataView, start: number, end: number): number | null {
  if (start + 8 > end) return null
  const order = view.getUint16(start, false)
  if (order !== 0x4949 && order !== 0x4d4d) return null
  const little = order === 0x4949
  if (view.getUint16(start + 2, little) !== 42) return null
  const ifd = start + view.getUint32(start + 4, little)
  if (ifd + 2 > end) return null
  const count = view.getUint16(ifd, little)
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12
    if (entry + 12 > end) return null
    if (view.getUint16(entry, little) !== TAG_ORIENTATION) continue
    const type = view.getUint16(entry + 2, little)
    if ((type !== TYPE_SHORT && type !== TYPE_LONG) || view.getUint32(entry + 4, little) < 1) return null
    const value = type === TYPE_SHORT ? view.getUint16(entry + 8, little) : view.getUint32(entry + 8, little)
    return value >= 1 && value <= 8 ? value : null
  }
  return null
}
