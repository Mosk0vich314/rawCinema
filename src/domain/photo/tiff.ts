// A reader for the parts of a TIFF file the app needs before decoding: whether it is a DNG, the compression of its main
// image, its orientation, and the JPEG preview stored in it. Every offset and count is checked against the file, and
// the number of directories and entries is bounded, so a truncated or hostile file gives "nothing found", never an
// exception or a long loop.

export interface TiffPreview {
  offset: number
  length: number
  width: number
  height: number
}

export interface TiffInfo {
  /** IFD0 has DNGVersion (50706). */
  isDng: boolean
  /** Compression of the main image: NewSubfileType 0, the largest if several. */
  rawCompression: number | null
  /** IFD0 tag 274; 1 when absent or outside 1..8. */
  orientation: number
  /** Largest image with Compression 7, one strip or one tile, no JPEGTables (347). */
  preview: TiffPreview | null
}

const MAX_DIRECTORIES = 16
const MAX_ENTRIES = 512
const MAX_SUB_IFDS = 16

const TAG_NEW_SUBFILE_TYPE = 254
const TAG_WIDTH = 256
const TAG_HEIGHT = 257
const TAG_COMPRESSION = 259
const TAG_PHOTOMETRIC = 262
const TAG_STRIP_OFFSETS = 273
const TAG_ORIENTATION = 274
const TAG_STRIP_BYTE_COUNTS = 279
const TAG_SUB_IFDS = 330
const TAG_TILE_OFFSETS = 324
const TAG_TILE_BYTE_COUNTS = 325
const TAG_JPEG_TABLES = 347
const TAG_DNG_VERSION = 50706

const COMPRESSION_JPEG = 7
/** Photometric interpretations of raw data (CFA, LinearRaw): JPEG-compressed, but not a picture to show. */
const PHOTOMETRIC_RAW = [32803, 34892]

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 6: 1, 7: 1, 8: 2, 9: 4, 13: 4 }

interface Entry {
  type: number
  count: number
  /** Position of the first value in the file. */
  at: number
}

interface Directory {
  entries: Map<number, Entry>
  next: number
}

/** null when bytes is not a TIFF (II*\0 or MM\0*). Never throws; unreadable parts count as absent. */
export function readTiffInfo(bytes: ArrayBuffer): TiffInfo | null {
  const length = bytes.byteLength
  if (length < 8) return null
  const view = new DataView(bytes)
  const order = view.getUint16(0, false)
  if (order !== 0x4949 && order !== 0x4d4d) return null
  const little = order === 0x4949
  if (view.getUint16(2, little) !== 42) return null

  const info: TiffInfo = { isDng: false, rawCompression: null, orientation: 1, preview: null }
  try {
    fill(info, view, little)
  } catch {
    // A part that could not be read counts as absent.
  }
  return info
}

function fill(info: TiffInfo, view: DataView, little: boolean): void {
  const length = view.byteLength
  const firstIfd = view.getUint32(4, little)

  const readDirectory = (offset: number): Directory | null => {
    if (offset < 8 || offset + 2 > length) return null
    const count = view.getUint16(offset, little)
    if (count > MAX_ENTRIES || offset + 2 + count * 12 + 4 > length) return null
    const entries = new Map<number, Entry>()
    for (let i = 0; i < count; i++) {
      const p = offset + 2 + i * 12
      const type = view.getUint16(p + 2, little)
      const n = view.getUint32(p + 4, little)
      const unit = TYPE_SIZE[type]
      if (unit === undefined || n === 0) continue
      const size = unit * n
      const at = size <= 4 ? p + 8 : view.getUint32(p + 8, little)
      if (at + size > length) continue
      entries.set(view.getUint16(p, little), { type, count: n, at })
    }
    return { entries, next: view.getUint32(offset + 2 + count * 12, little) }
  }

  /** The first values of a BYTE, SHORT, LONG or IFD entry (at most limit of them). */
  const numbers = (entry: Entry | undefined, limit: number): number[] => {
    if (!entry) return []
    const unit = TYPE_SIZE[entry.type]
    const out: number[] = []
    for (let i = 0; i < Math.min(entry.count, limit); i++) {
      const p = entry.at + i * unit
      if (entry.type === 1) out.push(view.getUint8(p))
      else if (entry.type === 3) out.push(view.getUint16(p, little))
      else if (entry.type === 4 || entry.type === 13) out.push(view.getUint32(p, little))
      else return []
    }
    return out
  }
  const first = (dir: Directory, tag: number): number | undefined => numbers(dir.entries.get(tag), 1)[0]

  const directories: Directory[] = []
  const seen = new Set<number>()
  const queue = [firstIfd]
  while (queue.length > 0 && directories.length < MAX_DIRECTORIES) {
    const offset = queue.shift() as number
    if (seen.has(offset)) continue
    seen.add(offset)
    const dir = readDirectory(offset)
    if (!dir) continue
    directories.push(dir)
    const subs = dir.entries.get(TAG_SUB_IFDS)
    if (subs && (subs.type === 4 || subs.type === 13)) queue.push(...numbers(subs, MAX_SUB_IFDS))
    if (dir.next !== 0) queue.push(dir.next)
  }
  if (directories.length === 0 || !seen.has(firstIfd)) return
  const ifd0 = directories[0]

  info.isDng = ifd0.entries.has(TAG_DNG_VERSION)
  const orientation = first(ifd0, TAG_ORIENTATION)
  if (orientation !== undefined && orientation >= 1 && orientation <= 8) info.orientation = orientation

  const area = (dir: Directory): number => (first(dir, TAG_WIDTH) ?? 0) * (first(dir, TAG_HEIGHT) ?? 0)

  let main: Directory | null = null
  for (const dir of directories) {
    if ((first(dir, TAG_NEW_SUBFILE_TYPE) ?? 0) !== 0) continue
    if (main === null || area(dir) > area(main)) main = dir
  }
  info.rawCompression = main ? (first(main, TAG_COMPRESSION) ?? null) : null

  let best: TiffPreview | null = null
  for (const dir of directories) {
    if (first(dir, TAG_COMPRESSION) !== COMPRESSION_JPEG) continue
    if (dir.entries.has(TAG_JPEG_TABLES)) continue
    if (PHOTOMETRIC_RAW.includes(first(dir, TAG_PHOTOMETRIC) ?? 0)) continue
    const width = first(dir, TAG_WIDTH) ?? 0
    const height = first(dir, TAG_HEIGHT) ?? 0
    if (width <= 0 || height <= 0) continue
    const piece = onePiece(dir)
    if (!piece || piece.length <= 0 || piece.offset + piece.length > length) continue
    if (best === null || width * height > best.width * best.height) best = { ...piece, width, height }
  }
  info.preview = best

  /** Offset and length of the data of an image stored as exactly one strip or one tile. */
  function onePiece(dir: Directory): { offset: number; length: number } | null {
    for (const [offsetTag, countTag] of [
      [TAG_STRIP_OFFSETS, TAG_STRIP_BYTE_COUNTS],
      [TAG_TILE_OFFSETS, TAG_TILE_BYTE_COUNTS],
    ]) {
      const offsets = dir.entries.get(offsetTag)
      const counts = dir.entries.get(countTag)
      if (!offsets || !counts) continue
      if (offsets.count !== 1 || counts.count !== 1) return null
      const [offset] = numbers(offsets, 1)
      const [byteCount] = numbers(counts, 1)
      return offset === undefined || byteCount === undefined ? null : { offset, length: byteCount }
    }
    return null
  }
}
