import { describe, expect, it } from 'vitest'
import { jpegOrientation } from './jpegOrientation'

function segment(marker: number, payload: number[]): number[] {
  const length = payload.length + 2
  return [0xff, marker, length >> 8, length & 255, ...payload]
}

const u16 = (v: number, little: boolean) => (little ? [v & 255, v >> 8] : [v >> 8, v & 255])
const u32 = (v: number, little: boolean) => (little ? [...u16(v & 0xffff, true), ...u16(v >>> 16, true)] : [...u16(v >>> 16, false), ...u16(v & 0xffff, false)])

/** An APP1 Exif segment whose IFD0 holds the given entries (tag, value, TIFF type: SHORT by default). */
function exif(entries: [number, number, number?][], little: boolean): number[] {
  const tiff = [
    ...(little ? [0x49, 0x49] : [0x4d, 0x4d]),
    ...u16(42, little),
    ...u32(8, little),
    ...u16(entries.length, little),
    ...entries.flatMap(([tag, value, type = 3]) => [
      ...u16(tag, little),
      ...u16(type, little),
      ...u32(1, little),
      ...(type === 4 ? u32(value, little) : [...u16(value, little), 0, 0]),
    ]),
    ...u32(0, little),
  ]
  return segment(0xe1, [...Array.from('Exif\0\0', (c) => c.charCodeAt(0)), ...tiff])
}

const SOI = [0xff, 0xd8]
const APP0 = segment(0xe0, [...Array.from('JFIF\0', (c) => c.charCodeAt(0)), 1, 1, 0, 0, 1, 0, 1, 0, 0])
const DQT = segment(0xdb, [0, ...new Array(64).fill(16)])
const SOS = segment(0xda, [1, 2, 3])
const bytes = (...parts: number[][]) => Uint8Array.from(parts.flat()).buffer

describe('jpegOrientation', () => {
  it('reads the Orientation of a little-endian and of a big-endian EXIF block, after APP0', () => {
    expect(jpegOrientation(bytes(SOI, exif([[0x0112, 6]], true), DQT, SOS))).toBe(6)
    expect(jpegOrientation(bytes(SOI, APP0, exif([[0x0100, 4000], [0x0112, 8]], false), DQT, SOS))).toBe(8)
    expect(jpegOrientation(bytes(SOI, exif([[0x0112, 1]], false), SOS))).toBe(1)
  })

  it('reads an Orientation stored as a LONG, and takes any other type as absent', () => {
    expect(jpegOrientation(bytes(SOI, exif([[0x0112, 6, 4]], true), SOS))).toBe(6)
    expect(jpegOrientation(bytes(SOI, exif([[0x0112, 3, 4]], false), SOS))).toBe(3)
    expect(jpegOrientation(bytes(SOI, exif([[0x0112, 9, 4]], true), SOS))).toBeNull()
    expect(jpegOrientation(bytes(SOI, exif([[0x0112, 6, 1]], true), SOS))).toBeNull() // BYTE
    expect(jpegOrientation(bytes(SOI, exif([[0x0112, 6, 9]], true), SOS))).toBeNull() // SLONG
  })

  it('returns null when the EXIF block has no Orientation, or one outside 1..8', () => {
    expect(jpegOrientation(bytes(SOI, exif([[0x0100, 4000]], true), SOS))).toBeNull()
    expect(jpegOrientation(bytes(SOI, exif([[0x0112, 0]], true), SOS))).toBeNull()
    expect(jpegOrientation(bytes(SOI, exif([[0x0112, 9]], false), SOS))).toBeNull()
  })

  it('returns null without an APP1 Exif segment, or when one follows the image data', () => {
    expect(jpegOrientation(bytes(SOI, APP0, DQT, SOS))).toBeNull()
    expect(jpegOrientation(bytes(SOI, segment(0xe1, [...Array.from('http:', (c) => c.charCodeAt(0)), 0]), SOS))).toBeNull()
    expect(jpegOrientation(bytes(SOI, SOS, exif([[0x0112, 6]], true)))).toBeNull()
  })

  it('returns null for a truncated file and never throws', () => {
    const whole = [...SOI, ...exif([[0x0112, 6]], true)]
    for (let cut = 0; cut < whole.length; cut++) expect(jpegOrientation(bytes(whole.slice(0, cut)))).toBeNull()
    // An IFD offset pointing outside the segment.
    const far = exif([[0x0112, 6]], true)
    far.splice(14, 4, 0xff, 0xff, 0, 0)
    expect(jpegOrientation(bytes(SOI, far, SOS))).toBeNull()
  })

  it('returns null for bytes that are not a JPEG', () => {
    expect(jpegOrientation(new ArrayBuffer(0))).toBeNull()
    expect(jpegOrientation(bytes([0x49, 0x49, 42, 0, 8, 0, 0, 0]))).toBeNull()
  })
})
