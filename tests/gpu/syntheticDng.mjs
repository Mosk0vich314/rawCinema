// A minimal uncompressed DNG (little-endian TIFF, one IFD, RGGB Bayer mosaic) for decoder tests that need sensor data
// with known values: DNG 1.4 tags as the DNG specification 1.6.0.0 lists them. No real camera's data is involved.

const TYPE = { BYTE: 1, ASCII: 2, SHORT: 3, LONG: 4, RATIONAL: 5, SRATIONAL: 10 }
const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 10: 8 }

/**
 * width x height mosaic (both even), value(row, col) the 16-bit sensor value of each site; RGGB: red at even row and
 * even column, blue at odd row and odd column. black and white are the DNG BlackLevel and WhiteLevel. orientation is
 * the TIFF Orientation (1 upright, 3 rotated 180 degrees, 6 to be turned 90 degrees clockwise for display, 8 to be
 * turned 90 degrees counter-clockwise); defaultCrop, in the stored (unrotated) mosaic's pixels, becomes the DNG
 * DefaultCropOrigin and DefaultCropSize.
 */
export function syntheticDng({ width, height, black, white, value, colorMatrix = [1, 0, 0, 0, 1, 0, 0, 0, 1], orientation = 1, defaultCrop = null }) {
  const pixels = new Uint16Array(width * height)
  for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) pixels[row * width + col] = value(row, col)
  const ascii = (s) => [...Buffer.from(s + '\0', 'latin1')]
  const rational = (values, denominator = 10000) => values.flatMap((v) => [Math.round(v * denominator), denominator])
  const tags = [
    [254, TYPE.LONG, [0]], // NewSubFileType: main image
    [256, TYPE.LONG, [width]],
    [257, TYPE.LONG, [height]],
    [258, TYPE.SHORT, [16]],
    [259, TYPE.SHORT, [1]], // no compression
    [262, TYPE.SHORT, [32803]], // CFA
    [271, TYPE.ASCII, ascii('Synthetic')],
    [272, TYPE.ASCII, ascii('Test Mosaic')],
    [273, TYPE.LONG, [0]], // StripOffsets, filled in below
    [274, TYPE.SHORT, [orientation]],
    [277, TYPE.SHORT, [1]],
    [278, TYPE.LONG, [height]],
    [279, TYPE.LONG, [pixels.byteLength]],
    [284, TYPE.SHORT, [1]],
    [33421, TYPE.SHORT, [2, 2]], // CFARepeatPatternDim
    [33422, TYPE.BYTE, [0, 1, 1, 2]], // CFAPattern: R G / G B
    [50706, TYPE.BYTE, [1, 4, 0, 0]], // DNGVersion
    [50708, TYPE.ASCII, ascii('Synthetic Test Mosaic')],
    [50714, TYPE.LONG, [black]], // BlackLevel
    [50717, TYPE.LONG, [white]], // WhiteLevel
    ...(defaultCrop
      ? [
          [50719, TYPE.LONG, [defaultCrop.left, defaultCrop.top]], // DefaultCropOrigin
          [50720, TYPE.LONG, [defaultCrop.width, defaultCrop.height]], // DefaultCropSize
        ]
      : []),
    [50721, TYPE.SRATIONAL, rational(colorMatrix)], // ColorMatrix1 (XYZ to camera)
    [50728, TYPE.RATIONAL, rational([1, 1, 1])], // AsShotNeutral
    [50778, TYPE.SHORT, [21]], // CalibrationIlluminant1: D65
  ].sort((a, b) => a[0] - b[0])

  const ifdOffset = 8
  const ifdSize = 2 + tags.length * 12 + 4
  let extra = ifdOffset + ifdSize
  const blobs = []
  const entries = tags.map(([tag, type, values]) => {
    const bytes = SIZE[type] * (type === TYPE.RATIONAL || type === TYPE.SRATIONAL ? values.length / 2 : values.length)
    const count = type === TYPE.RATIONAL || type === TYPE.SRATIONAL ? values.length / 2 : values.length
    const data = Buffer.alloc(bytes)
    values.forEach((v, i) => {
      if (type === TYPE.BYTE || type === TYPE.ASCII) data.writeUInt8(v, i)
      else if (type === TYPE.SHORT) data.writeUInt16LE(v, i * 2)
      else if (type === TYPE.LONG || type === TYPE.RATIONAL) data.writeUInt32LE(v, i * 4)
      else data.writeInt32LE(v, i * 4)
    })
    if (bytes <= 4) return { tag, type, count, inline: data }
    const offset = extra
    extra += bytes + (bytes % 2)
    blobs.push({ offset, data })
    return { tag, type, count, offset }
  })
  const stripOffset = extra
  const out = Buffer.alloc(stripOffset + pixels.byteLength)
  out.write('II', 0, 'latin1')
  out.writeUInt16LE(42, 2)
  out.writeUInt32LE(ifdOffset, 4)
  out.writeUInt16LE(entries.length, ifdOffset)
  entries.forEach((e, i) => {
    const p = ifdOffset + 2 + i * 12
    out.writeUInt16LE(e.tag, p)
    out.writeUInt16LE(e.type, p + 2)
    out.writeUInt32LE(e.count, p + 4)
    if (e.tag === 273) out.writeUInt32LE(stripOffset, p + 8)
    else if (e.inline) e.inline.copy(out, p + 8)
    else out.writeUInt32LE(e.offset, p + 8)
  })
  out.writeUInt32LE(0, ifdOffset + 2 + entries.length * 12)
  for (const b of blobs) b.data.copy(out, b.offset)
  Buffer.from(pixels.buffer).copy(out, stripOffset)
  return out
}
