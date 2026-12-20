import { describe, expect, it } from 'vitest'
import { readTiffInfo } from './tiff'
import { BYTE, buildDngLike, LONG, SHORT, TiffWriter } from './tiff.testutil'

describe('readTiffInfo', () => {
  for (const littleEndian of [true, false]) {
    const order = littleEndian ? 'little-endian' : 'big-endian'

    it(`reads a DNG-like file with one preview (${order})`, () => {
      const built = buildDngLike({
        littleEndian,
        rawCompression: 52546,
        orientation: 6,
        previews: [{ width: 800, height: 600, length: 321 }],
      })
      const info = readTiffInfo(built.buffer)
      expect(info).toEqual({
        isDng: true,
        rawCompression: 52546,
        orientation: 6,
        preview: { offset: built.previews[0].offset, length: 321, width: 800, height: 600 },
      })
    })
  }

  it('takes the larger of two JPEG candidates', () => {
    const built = buildDngLike({
      previews: [
        { width: 256, height: 192, length: 100 },
        { width: 1600, height: 1200, length: 500 },
        { width: 640, height: 480, length: 200 },
      ],
    })
    expect(readTiffInfo(built.buffer)?.preview).toEqual({
      offset: built.previews[1].offset,
      length: 500,
      width: 1600,
      height: 1200,
    })
  })

  it('finds no preview in two strips, in several tiles, or with JPEGTables', () => {
    for (const preview of [{ strips: 2 }, { tiles: 3 }, { jpegTables: true }]) {
      const built = buildDngLike({ previews: [{ width: 800, height: 600, ...preview }] })
      const info = readTiffInfo(built.buffer)
      expect(info?.isDng).toBe(true)
      expect(info?.preview).toBeNull()
    }
  })

  it('accepts a preview of a single tile', () => {
    const built = buildDngLike({ previews: [{ width: 800, height: 600, tiles: 1, length: 77 }] })
    expect(readTiffInfo(built.buffer)?.preview).toEqual({
      offset: built.previews[0].offset,
      length: 77,
      width: 800,
      height: 600,
    })
  })

  it('does not take a lossless-JPEG raw image or a non-JPEG subimage for a preview', () => {
    const raw = buildDngLike({ previews: [{ width: 3000, height: 2000, photometric: 32803 }] })
    expect(readTiffInfo(raw.buffer)?.preview).toBeNull()
    const other = buildDngLike({ previews: [{ width: 800, height: 600, compression: 1 }] })
    expect(readTiffInfo(other.buffer)?.preview).toBeNull()
  })

  it('finds no preview without SubIFDs', () => {
    const info = readTiffInfo(buildDngLike({ previews: [] }).buffer)
    expect(info?.isDng).toBe(true)
    expect(info?.preview).toBeNull()
  })

  it('reports a TIFF without DNGVersion as not a DNG, and an unusable orientation as 1', () => {
    const info = readTiffInfo(buildDngLike({ dng: false, orientation: 9, previews: [] }).buffer)
    expect(info?.isDng).toBe(false)
    expect(info?.orientation).toBe(1)
  })

  it('returns null when the bytes are not a TIFF', () => {
    expect(readTiffInfo(new ArrayBuffer(0))).toBeNull()
    expect(readTiffInfo(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0]).buffer)).toBeNull()
    expect(readTiffInfo(Uint8Array.from([0x49, 0x49, 0x2b, 0, 8, 0, 0, 0]).buffer)).toBeNull() // BigTIFF
  })

  it('survives a file cut in the middle of a directory', () => {
    const built = buildDngLike({ previews: [{ width: 800, height: 600 }] })
    for (const end of [8, 11, built.ifd0 + 5, built.ifd0 + 40]) {
      const info = readTiffInfo(built.buffer.slice(0, end))
      expect(info?.preview ?? null).toBeNull()
    }
  })

  it('survives an IFD offset beyond the file', () => {
    const w = new TiffWriter(true)
    w.append(new Array(32).fill(0))
    w.setFirstIfd(0xfffffff0)
    expect(readTiffInfo(w.toBuffer())).toEqual({ isDng: false, rawCompression: null, orientation: 1, preview: null })
  })

  it('survives a SubIFD that points back at IFD0 and a next-IFD loop', () => {
    const w = new TiffWriter(true)
    const self = w.nextIfdOffset()
    w.ifd(
      [
        { tag: 330, type: LONG, values: [self, self] },
        { tag: 50706, type: BYTE, values: [1, 4, 0, 0] },
      ],
      self,
    )
    w.setFirstIfd(self)
    const info = readTiffInfo(w.toBuffer())
    expect(info?.isDng).toBe(true)
    expect(info?.preview).toBeNull()
  })

  it('survives a count of 0xFFFFFFFF and an entry count above the limit', () => {
    const w = new TiffWriter(false)
    const ifd = w.ifd([
      { tag: 330, type: LONG, raw: { count: 0xffffffff, field: 16 } },
      { tag: 273, type: LONG, raw: { count: 0xffffffff, field: 16 } },
      { tag: 259, type: SHORT, raw: { count: 0xffffffff, field: 16 } },
    ])
    w.setFirstIfd(ifd)
    expect(readTiffInfo(w.toBuffer())?.preview).toBeNull()

    const many = new TiffWriter(true)
    const bigIfd = many.nextIfdOffset()
    many.append(new Array(2 + 12 * 60000 + 4).fill(0))
    many.setFirstIfd(bigIfd)
    const bytes = new Uint8Array(many.toBuffer())
    bytes[bigIfd] = 0xff
    bytes[bigIfd + 1] = 0xff
    expect(readTiffInfo(bytes.buffer)?.preview).toBeNull()
  })
})
