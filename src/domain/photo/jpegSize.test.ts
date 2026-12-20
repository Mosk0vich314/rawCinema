import { describe, expect, it } from 'vitest'
import { jpegSize } from './jpegSize'

function segment(marker: number, payload: number[]): number[] {
  const length = payload.length + 2
  return [0xff, marker, length >> 8, length & 255, ...payload]
}

function sof(marker: number, width: number, height: number): number[] {
  return segment(marker, [8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])
}

const SOI = [0xff, 0xd8]
const EXIF = segment(0xe1, [...Array.from('Exif\0\0', (c) => c.charCodeAt(0)), ...new Array(40).fill(7)])
const DQT = segment(0xdb, [0, ...new Array(64).fill(16)])
const DHT = segment(0xc4, [0, ...new Array(16).fill(0), 5])
const bytes = (...parts: number[][]) => Uint8Array.from(parts.flat()).buffer

describe('jpegSize', () => {
  it('reads the size in a baseline frame header after other segments', () => {
    expect(jpegSize(bytes(SOI, EXIF, DQT, sof(0xc0, 4000, 2252), DHT))).toEqual({ width: 4000, height: 2252 })
  })

  it('reads a progressive frame header', () => {
    expect(jpegSize(bytes(SOI, EXIF, sof(0xc2, 3000, 4000)))).toEqual({ width: 3000, height: 4000 })
  })

  it('does not take the Huffman table marker for a frame header', () => {
    expect(jpegSize(bytes(SOI, DHT, sof(0xc1, 10, 20)))).toEqual({ width: 10, height: 20 })
  })

  it('returns null when there is no frame header', () => {
    expect(jpegSize(bytes(SOI, EXIF, DQT, [0xff, 0xd9]))).toBeNull()
    expect(jpegSize(bytes(SOI, EXIF, segment(0xda, [1, 2, 3])))).toBeNull()
  })

  it('returns null for a truncated segment', () => {
    expect(jpegSize(bytes(SOI, EXIF, sof(0xc0, 4000, 2252).slice(0, 9)))).toBeNull()
    expect(jpegSize(bytes(SOI, EXIF.slice(0, 20)))).toBeNull()
    expect(jpegSize(bytes(SOI, [0xff, 0xe1, 0xff, 0xff, 1, 2, 3]))).toBeNull()
  })

  it('returns null for bytes that are not a JPEG', () => {
    expect(jpegSize(new ArrayBuffer(0))).toBeNull()
    expect(jpegSize(bytes([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))).toBeNull()
  })
})
