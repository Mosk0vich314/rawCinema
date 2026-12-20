// Builds small synthetic TIFF and DNG-like files in memory for the reader's tests. No real photo is involved.

export const SHORT = 3
export const LONG = 4
export const BYTE = 1

export interface TiffEntry {
  tag: number
  type: number
  values?: number[]
  /** Hostile entries: the count and the value field (an offset when the data does not fit in four bytes) as given. */
  raw?: { count: number; field: number }
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 3: 2, 4: 4 }

export class TiffWriter {
  private bytes: number[] = []

  readonly littleEndian: boolean

  constructor(littleEndian: boolean) {
    this.littleEndian = littleEndian
    this.bytes.push(...(littleEndian ? [0x49, 0x49] : [0x4d, 0x4d]))
    this.put(2, 42)
    this.put(4, 0)
  }

  get size(): number {
    return this.bytes.length
  }

  private put(size: 1 | 2 | 4, value: number, at = this.bytes.length): void {
    const out: number[] = []
    for (let i = 0; i < size; i++) out.push(Math.floor(value / 2 ** (8 * i)) % 256)
    if (!this.littleEndian) out.reverse()
    for (let i = 0; i < size; i++) this.bytes[at + i] = out[i]
  }

  private align(): void {
    if (this.bytes.length % 2) this.bytes.push(0)
  }

  /** Appends bytes at an even offset and returns that offset. */
  append(data: ArrayLike<number>): number {
    this.align()
    const offset = this.bytes.length
    for (let i = 0; i < data.length; i++) this.bytes.push(data[i])
    return offset
  }

  /** Where the next directory written by ifd() will start. */
  nextIfdOffset(): number {
    return this.size + (this.size % 2)
  }

  setFirstIfd(offset: number): void {
    this.put(4, offset, 4)
  }

  /** Writes a directory (entries sorted by tag, values out of line when they exceed four bytes); returns its offset. */
  ifd(entries: TiffEntry[], next = 0): number {
    this.align()
    const offset = this.bytes.length
    const sorted = [...entries].sort((a, b) => a.tag - b.tag)
    const tableEnd = offset + 2 + sorted.length * 12 + 4
    this.put(2, sorted.length)
    let external = tableEnd
    const pending: { at: number; values: number[]; size: number }[] = []
    for (const e of sorted) {
      this.put(2, e.tag)
      this.put(2, e.type)
      if (e.raw) {
        this.put(4, e.raw.count)
        this.put(4, e.raw.field)
        continue
      }
      const values = e.values ?? []
      const size = TYPE_SIZE[e.type]
      this.put(4, values.length)
      if (values.length * size <= 4) {
        const at = this.bytes.length
        this.put(4, 0)
        values.forEach((v, i) => this.put(size as 1 | 2 | 4, v, at + i * size))
      } else {
        if (external % 2) external++
        this.put(4, external)
        pending.push({ at: external, values, size })
        external += values.length * size
      }
    }
    this.put(4, next)
    for (const p of pending) {
      while (this.bytes.length < p.at) this.bytes.push(0)
      p.values.forEach((v) => this.put(p.size as 1 | 2 | 4, v))
    }
    return offset
  }

  toBuffer(): ArrayBuffer {
    return Uint8Array.from(this.bytes).buffer
  }
}

export interface PreviewSpec {
  width: number
  height: number
  /** Bytes of JPEG data; default 300. */
  length?: number
  /** Number of strips the data is split into; default 1. */
  strips?: number
  /** Number of tiles instead of strips. */
  tiles?: number
  jpegTables?: boolean
  compression?: number
  photometric?: number
  newSubfileType?: number
}

export interface DngSpec {
  littleEndian?: boolean
  /** Adds the DNGVersion tag to IFD0; default true. */
  dng?: boolean
  rawCompression?: number
  orientation?: number
  previews: PreviewSpec[]
}

export interface DngBuilt {
  buffer: ArrayBuffer
  ifd0: number
  /** Offset and length of the first strip or tile of each preview. */
  previews: { offset: number; length: number }[]
}

/** IFD0 holding a raw image (a 6000x4000 strip of filler), with each preview in its own SubIFD. */
export function buildDngLike(spec: DngSpec): DngBuilt {
  const w = new TiffWriter(spec.littleEndian ?? true)
  const rawOffset = w.append(new Array(64).fill(0))
  const subIfds: number[] = []
  const previews: { offset: number; length: number }[] = []
  for (const p of spec.previews) {
    const length = p.length ?? 300
    const pieces = p.tiles ?? p.strips ?? 1
    const offsets: number[] = []
    const counts: number[] = []
    for (let i = 0; i < pieces; i++) {
      const data = new Array(length).fill(0xab)
      data[0] = 0xff
      data[1] = 0xd8
      offsets.push(w.append(data))
      counts.push(length)
    }
    previews.push({ offset: offsets[0], length })
    const [offsetTag, countTag] = p.tiles ? [324, 325] : [273, 279]
    const entries: TiffEntry[] = [
      { tag: 254, type: LONG, values: [p.newSubfileType ?? 1] },
      { tag: 256, type: LONG, values: [p.width] },
      { tag: 257, type: LONG, values: [p.height] },
      { tag: 259, type: SHORT, values: [p.compression ?? 7] },
      { tag: 262, type: SHORT, values: [p.photometric ?? 6] },
      { tag: offsetTag, type: LONG, values: offsets },
      { tag: countTag, type: LONG, values: counts },
    ]
    if (p.jpegTables) entries.push({ tag: 347, type: BYTE, values: [0xff, 0xd8, 0xff, 0xd9] })
    subIfds.push(w.ifd(entries))
  }
  const ifd0Entries: TiffEntry[] = [
    { tag: 254, type: LONG, values: [0] },
    { tag: 256, type: LONG, values: [6000] },
    { tag: 257, type: LONG, values: [4000] },
    { tag: 259, type: SHORT, values: [spec.rawCompression ?? 7] },
    { tag: 262, type: SHORT, values: [32803] },
    { tag: 273, type: LONG, values: [rawOffset] },
    { tag: 274, type: SHORT, values: [spec.orientation ?? 1] },
    { tag: 279, type: LONG, values: [64] },
  ]
  if (subIfds.length > 0) ifd0Entries.push({ tag: 330, type: LONG, values: subIfds })
  if (spec.dng ?? true) ifd0Entries.push({ tag: 50706, type: BYTE, values: [1, 4, 0, 0] })
  const ifd0 = w.ifd(ifd0Entries)
  w.setFirstIfd(ifd0)
  return { buffer: w.toBuffer(), ifd0, previews }
}
