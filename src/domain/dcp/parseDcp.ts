// Reads an Adobe camera profile (.dcp): a little-endian TIFF-like file (magic "IIRC") whose single IFD holds
// the camera profile tags of the DNG specification (1.6.0.0, chapter "Tag Definitions").

/** The camera profile tags the engine uses. */
export interface DcpProfile {
  cameraModel: string
  profileName: string
  /** EXIF LightSource codes of the two calibrations (17 = Standard light A, 21 = D65). */
  illuminant1: number
  illuminant2: number
  /** 9 numbers, row-major: XYZ to reference camera RGB under each calibration illuminant. */
  colorMatrix1: number[]
  colorMatrix2: number[]
  /** 9 numbers, row-major: white-balanced camera RGB to XYZ D50. */
  forwardMatrix1: number[]
  forwardMatrix2: number[]
  /** Hue, saturation and value divisions. Entries are (hue shift in degrees, saturation scale, value scale),
   *  value divisions outermost, then hue, then saturation innermost. */
  hueSatDims: [number, number, number]
  hueSatData1: Float32Array
  hueSatData2: Float32Array
  lookTableDims?: [number, number, number]
  lookTableData?: Float32Array
  /** Pairs (input, output) in linear gamma. */
  toneCurve?: Float32Array
  /** EV added to the camera's baseline exposure; 0 when the tag is absent. */
  baselineExposureOffset: number
}

const TAG = {
  uniqueCameraModel: 50708,
  colorMatrix1: 50721,
  colorMatrix2: 50722,
  calibrationIlluminant1: 50778,
  calibrationIlluminant2: 50779,
  profileName: 50936,
  hueSatMapDims: 50937,
  hueSatMapData1: 50938,
  hueSatMapData2: 50939,
  toneCurve: 50940,
  forwardMatrix1: 50964,
  forwardMatrix2: 50965,
  lookTableDims: 50981,
  lookTableData: 50982,
  baselineExposureOffset: 51109,
} as const

/** Byte size of each TIFF field type (1 BYTE ... 12 DOUBLE). */
const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 }

interface Entry {
  type: number
  count: number
  /** Byte offset of the first value in the file. */
  at: number
}

export function parseDcp(bytes: ArrayBuffer): DcpProfile {
  const view = new DataView(bytes)
  const magic = bytes.byteLength >= 8 ? String.fromCharCode(...new Uint8Array(bytes, 0, 4)) : ''
  if (magic !== 'IIRC') throw new Error('not a camera profile')
  const entries = readIfd(view, view.getUint32(4, true))
  const tags = new Tags(view, entries)

  const hueSatDims = tags.dims(TAG.hueSatMapDims)
  const lookTableDims = entries.has(TAG.lookTableDims) ? tags.dims(TAG.lookTableDims) : undefined
  const tableLength = (dims: [number, number, number]) => dims[0] * dims[1] * dims[2] * 3
  const toneCurve = entries.has(TAG.toneCurve) ? tags.floats(TAG.toneCurve) : undefined
  if (toneCurve && toneCurve.length % 2 !== 0) throw new Error(`camera profile tag ${TAG.toneCurve}: odd sample count`)
  return {
    cameraModel: entries.has(TAG.uniqueCameraModel) ? tags.text(TAG.uniqueCameraModel) : '',
    profileName: entries.has(TAG.profileName) ? tags.text(TAG.profileName) : '',
    illuminant1: tags.numbers(TAG.calibrationIlluminant1, 1)[0],
    illuminant2: tags.numbers(TAG.calibrationIlluminant2, 1)[0],
    colorMatrix1: tags.numbers(TAG.colorMatrix1, 9),
    colorMatrix2: tags.numbers(TAG.colorMatrix2, 9),
    forwardMatrix1: tags.numbers(TAG.forwardMatrix1, 9),
    forwardMatrix2: tags.numbers(TAG.forwardMatrix2, 9),
    hueSatDims,
    hueSatData1: tags.floats(TAG.hueSatMapData1, tableLength(hueSatDims)),
    hueSatData2: tags.floats(TAG.hueSatMapData2, tableLength(hueSatDims)),
    lookTableDims,
    lookTableData: lookTableDims ? tags.floats(TAG.lookTableData, tableLength(lookTableDims)) : undefined,
    toneCurve,
    baselineExposureOffset: entries.has(TAG.baselineExposureOffset)
      ? tags.numbers(TAG.baselineExposureOffset, 1)[0]
      : 0,
  }
}

function readIfd(view: DataView, offset: number): Map<number, Entry> {
  if (offset + 2 > view.byteLength) throw new Error('camera profile is truncated')
  const n = view.getUint16(offset, true)
  if (offset + 2 + n * 12 > view.byteLength) throw new Error('camera profile is truncated')
  const entries = new Map<number, Entry>()
  for (let i = 0; i < n; i++) {
    const e = offset + 2 + i * 12
    const tag = view.getUint16(e, true)
    const type = view.getUint16(e + 2, true)
    const count = view.getUint32(e + 4, true)
    const size = TYPE_SIZE[type]
    if (size === undefined) continue // unknown field type: not a tag we read
    const bytes = size * count
    // Values of up to 4 bytes sit in the entry itself, larger ones at the offset it holds.
    const at = bytes <= 4 ? e + 8 : view.getUint32(e + 8, true)
    if (at + bytes > view.byteLength) throw new Error(`camera profile tag ${tag}: value outside the file`)
    entries.set(tag, { type, count, at })
  }
  return entries
}

/** Typed access to the IFD entries; every reader throws naming the tag when it is missing or malformed. */
class Tags {
  private readonly view: DataView
  private readonly entries: Map<number, Entry>

  constructor(view: DataView, entries: Map<number, Entry>) {
    this.view = view
    this.entries = entries
  }

  private entry(tag: number): Entry {
    const e = this.entries.get(tag)
    if (!e) throw new Error(`camera profile lacks tag ${tag}`)
    return e
  }

  /** ASCII or BYTE: a UTF-8 string, without its terminating nulls. */
  text(tag: number): string {
    const e = this.entry(tag)
    if (e.type !== 1 && e.type !== 2 && e.type !== 7) throw new Error(`camera profile tag ${tag}: not a string`)
    const raw = new Uint8Array(this.view.buffer, e.at, e.count)
    return new TextDecoder().decode(raw).replace(/\0+$/, '')
  }

  /** Any numeric field type as numbers; `count`, when given, is the required number of values. */
  numbers(tag: number, count?: number): number[] {
    const e = this.entry(tag)
    if (count !== undefined && e.count !== count) {
      throw new Error(`camera profile tag ${tag}: ${e.count} values, expected ${count}`)
    }
    const size = TYPE_SIZE[e.type]
    return Array.from({ length: e.count }, (_, i) => this.number(tag, e.type, e.at + i * size))
  }

  private number(tag: number, type: number, at: number): number {
    const v = this.view
    switch (type) {
      case 1: return v.getUint8(at)
      case 3: return v.getUint16(at, true)
      case 4: return v.getUint32(at, true)
      case 5: return v.getUint32(at, true) / v.getUint32(at + 4, true)
      case 6: return v.getInt8(at)
      case 8: return v.getInt16(at, true)
      case 9: return v.getInt32(at, true)
      case 10: return v.getInt32(at, true) / v.getInt32(at + 4, true)
      case 11: return v.getFloat32(at, true)
      case 12: return v.getFloat64(at, true)
      default: throw new Error(`camera profile tag ${tag}: type ${type} is not numeric`)
    }
  }

  dims(tag: number): [number, number, number] {
    const [h, s, v] = this.numbers(tag, 3)
    if (h < 1 || s < 2 || v < 1) throw new Error(`camera profile tag ${tag}: invalid divisions ${h}x${s}x${v}`)
    return [h, s, v]
  }

  /** FLOAT values copied into a Float32Array (file byte order is little-endian, not the platform's). */
  floats(tag: number, count?: number): Float32Array {
    const e = this.entry(tag)
    if (e.type !== 11) throw new Error(`camera profile tag ${tag}: not FLOAT`)
    if (count !== undefined && e.count !== count) {
      throw new Error(`camera profile tag ${tag}: ${e.count} values, expected ${count}`)
    }
    const out = new Float32Array(e.count)
    for (let i = 0; i < e.count; i++) out[i] = this.view.getFloat32(e.at + i * 4, true)
    return out
  }
}
