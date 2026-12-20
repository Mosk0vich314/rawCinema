// The size of a JPEG from its frame header, without decoding it.

/** Size in the first SOF marker (SOF0..SOF15 except DHT, JPG, DAC), not oriented; null when none is found. */
export function jpegSize(bytes: ArrayBuffer): { width: number; height: number } | null {
  const b = new Uint8Array(bytes)
  const n = b.length
  if (n < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null
  let p = 2
  while (p + 1 < n) {
    if (b[p] !== 0xff) return null
    while (p + 1 < n && b[p + 1] === 0xff) p++ // fill bytes before a marker
    const marker = b[p + 1]
    p += 2
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue // markers with no length
    if (marker === 0xd9 || marker === 0xda) return null // end of image, or entropy-coded data: no frame header seen
    if (p + 2 > n) return null
    const length = (b[p] << 8) | b[p + 1]
    if (length < 2 || p + length > n) return null
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
    if (isFrame) {
      if (length < 8) return null
      const height = (b[p + 3] << 8) | b[p + 4]
      const width = (b[p + 5] << 8) | b[p + 6]
      return width > 0 && height > 0 ? { width, height } : null
    }
    p += length
  }
  return null
}
