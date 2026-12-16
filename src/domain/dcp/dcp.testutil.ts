// Builds synthetic camera profiles (.dcp) for tests. Tag numbers and types follow the DNG specification 1.6.0.0.

/** TIFF field types used by the camera profile tags. */
export const TIFF = { BYTE: 1, ASCII: 2, SHORT: 3, LONG: 4, RATIONAL: 5, SRATIONAL: 10, FLOAT: 11 } as const

/** The type the DNG specification gives each camera profile tag. */
const SPEC_TYPE: Record<number, number> = {
  50708: TIFF.ASCII, // UniqueCameraModel
  50721: TIFF.SRATIONAL, // ColorMatrix1
  50722: TIFF.SRATIONAL, // ColorMatrix2
  50778: TIFF.SHORT, // CalibrationIlluminant1
  50779: TIFF.SHORT, // CalibrationIlluminant2
  50936: TIFF.ASCII, // ProfileName (ASCII or BYTE)
  50937: TIFF.LONG, // ProfileHueSatMapDims
  50938: TIFF.FLOAT, // ProfileHueSatMapData1
  50939: TIFF.FLOAT, // ProfileHueSatMapData2
  50940: TIFF.FLOAT, // ProfileToneCurve
  50964: TIFF.SRATIONAL, // ForwardMatrix1
  50965: TIFF.SRATIONAL, // ForwardMatrix2
  50981: TIFF.LONG, // ProfileLookTableDims
  50982: TIFF.FLOAT, // ProfileLookTableData
  51109: TIFF.RATIONAL, // BaselineExposureOffset
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 10: 8, 11: 4 }

/** A string, numbers written with the specification's type, or numbers with an explicit type. */
export type DcpTagValue = string | number[] | { type: number; values: number[] }

/** Rationals are written with this denominator, so values with up to four decimals round-trip exactly. */
const DENOMINATOR = 10000

/** A minimal camera profile: header `IIRC`, one IFD holding `tags` in ascending order, then the values. */
export function buildDcp(tags: Record<number, DcpTagValue>): ArrayBuffer {
  const entries = Object.entries(tags)
    .map(([tag, value]) => ({ tag: Number(tag), ...encodeValue(Number(tag), value) }))
    .sort((a, b) => a.tag - b.tag)
  const ifdOffset = 8
  let dataOffset = ifdOffset + 2 + entries.length * 12 + 4
  const placed = entries.map((e) => {
    if (e.bytes.length <= 4) return { ...e, offset: -1 }
    const offset = dataOffset
    dataOffset += e.bytes.length + (e.bytes.length % 2) // keep values word-aligned
    return { ...e, offset }
  })
  const out = new Uint8Array(dataOffset)
  const view = new DataView(out.buffer)
  out.set([0x49, 0x49, 0x52, 0x43]) // "IIRC"
  view.setUint32(4, ifdOffset, true)
  view.setUint16(ifdOffset, placed.length, true)
  placed.forEach((e, i) => {
    const at = ifdOffset + 2 + i * 12
    view.setUint16(at, e.tag, true)
    view.setUint16(at + 2, e.type, true)
    view.setUint32(at + 4, e.count, true)
    if (e.offset < 0) out.set(e.bytes, at + 8)
    else {
      view.setUint32(at + 8, e.offset, true)
      out.set(e.bytes, e.offset)
    }
  })
  view.setUint32(ifdOffset + 2 + placed.length * 12, 0, true) // no next IFD
  return out.buffer
}

function encodeValue(tag: number, value: DcpTagValue): { type: number; count: number; bytes: Uint8Array } {
  if (typeof value === 'string') {
    const text = new TextEncoder().encode(value)
    const bytes = new Uint8Array(text.length + 1) // null-terminated
    bytes.set(text)
    return { type: TIFF.ASCII, count: bytes.length, bytes }
  }
  const type = Array.isArray(value) ? SPEC_TYPE[tag] : value.type
  const values = Array.isArray(value) ? value : value.values
  if (type === undefined) throw new Error(`buildDcp: no type known for tag ${tag}`)
  const size = TYPE_SIZE[type]
  const bytes = new Uint8Array(values.length * size)
  const view = new DataView(bytes.buffer)
  values.forEach((v, i) => {
    const at = i * size
    if (type === TIFF.SHORT) view.setUint16(at, v, true)
    else if (type === TIFF.LONG) view.setUint32(at, v, true)
    else if (type === TIFF.FLOAT) view.setFloat32(at, v, true)
    else if (type === TIFF.RATIONAL) {
      view.setUint32(at, Math.round(v * DENOMINATOR), true)
      view.setUint32(at + 4, DENOMINATOR, true)
    } else if (type === TIFF.SRATIONAL) {
      view.setInt32(at, Math.round(v * DENOMINATOR), true)
      view.setInt32(at + 4, DENOMINATOR, true)
    } else throw new Error(`buildDcp: type ${type} not supported`)
  })
  return { type, count: values.length, bytes }
}

/** Hue/sat or look table data of `dims` whose entries are (hue shift, sat scale, value scale) = make(index). */
export function hsvTable(dims: [number, number, number], make: (i: number) => [number, number, number]): number[] {
  const n = dims[0] * dims[1] * dims[2]
  return Array.from({ length: n }, (_, i) => make(i)).flat()
}

/** Synthetic forward matrices; each row sums to the XYZ of D50 (0.9642, 1, 0.8249). */
export const FORWARD_1 = [0.45, 0.35, 0.1642, 0.25, 0.7, 0.05, 0.05, 0.05, 0.7249]
export const FORWARD_2 = [0.5, 0.3, 0.1642, 0.28, 0.67, 0.05, 0.1, 0, 0.7249]

/**
 * Invented colour matrices (XYZ to camera) for illuminants A and D65, rounded to one decimal so that they are
 * plainly synthetic; they are not taken from, or derived from, any real camera profile.
 */
export const COLOR_1 = [0.8, -0.3, 0, -0.4, 1.2, 0.3, 0, 0.1, 0.7]
export const COLOR_2 = [0.7, -0.2, -0.1, -0.4, 1.2, 0.2, 0, 0.1, 0.6]

/** Every tag a complete two-illuminant profile needs, with small synthetic tables; `overrides` replaces or adds tags. */
export function profileTags(overrides: Record<number, DcpTagValue> = {}): Record<number, DcpTagValue> {
  const dims: [number, number, number] = [4, 2, 1]
  return {
    50708: 'Test Camera',
    50721: COLOR_1,
    50722: COLOR_2,
    50778: [17],
    50779: [21],
    50936: 'Test Profile',
    50937: dims,
    50938: hsvTable(dims, (i) => [i, 1 + i / 16, 1]),
    50939: hsvTable(dims, (i) => [-i, 1 - i / 16, 1]),
    50964: FORWARD_1,
    50965: FORWARD_2,
    ...overrides,
  }
}
