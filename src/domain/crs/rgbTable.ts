import { unzlibSync } from 'fflate'

/** Adobe's RGB colour table (the colour lookup embedded in a profile): a cube of output colours. */
export interface RgbTable {
  divisions: number
  /** Absolute 16-bit values, length divisions^3 * 3, red index slowest, blue fastest. */
  samples: Uint16Array
  primaries: number
  gamma: number
  gamut: number
  minAmount: number
  maxAmount: number
}

/** Character set of the text encoding: digit value = index in this string. */
export const TABLE_ALPHABET =
  "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?`'|()[]{}@%$#"

const DIGIT = new Map<string, number>([...TABLE_ALPHABET].map((c, i) => [c, i]))
const BASE = TABLE_ALPHABET.length // 85
const HEADER_BYTES = 16
const TAIL_BYTES = 28

/** Identity (unchanged-colour) value of node index i on an axis of `divisions` nodes. */
export function identityNode(i: number, divisions: number): number {
  return Math.round((i * 65535) / (divisions - 1))
}

/** Text to bytes: 5 characters are one little-endian uint32, least significant digit first. */
function unpackText(text: string): Uint8Array {
  const out = new Uint8Array(Math.floor(text.length / 5) * 4 + Math.max(0, (text.length % 5) - 1))
  let o = 0
  for (let i = 0; i < text.length; i += 5) {
    const chunk = text.slice(i, i + 5)
    let v = 0
    let weight = 1
    for (const c of chunk) {
      const d = DIGIT.get(c)
      if (d === undefined) throw new Error(`colour table: character "${c}" is not in the alphabet`)
      v += d * weight
      weight *= BASE
    }
    v %= 2 ** 32
    const n = chunk.length === 5 ? 4 : chunk.length - 1
    for (let k = 0; k < n; k++) out[o++] = Math.floor(v / 256 ** k) % 256
  }
  return out
}

export function decodeRgbTable(encoded: string): RgbTable {
  const bytes = unpackText(encoded)
  if (bytes.length < 4) throw new Error('colour table: text too short')
  const declared = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true)
  let raw: Uint8Array
  try {
    raw = unzlibSync(bytes.subarray(4))
  } catch (e) {
    throw new Error(`colour table: invalid compressed data (${(e as Error).message})`)
  }
  if (raw.length !== declared) {
    throw new Error(`colour table: declared length ${declared} but inflated ${raw.length} bytes`)
  }
  if (raw.length < HEADER_BYTES) throw new Error('colour table: payload too short')
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
  const [type, version, dimensions, divisions] = [0, 4, 8, 12].map((o) => view.getUint32(o, true))
  if (type !== 1 || version !== 1 || dimensions !== 3 || divisions < 2) {
    throw new Error(`colour table: unsupported header (${type}, ${version}, ${dimensions}, ${divisions})`)
  }
  const count = divisions ** 3 * 3
  if (raw.length !== HEADER_BYTES + count * 2 + TAIL_BYTES) {
    throw new Error(`colour table: payload size ${raw.length} does not match ${divisions} divisions`)
  }
  const samples = new Uint16Array(count)
  let p = HEADER_BYTES
  for (let r = 0; r < divisions; r++) {
    const ir = identityNode(r, divisions)
    for (let g = 0; g < divisions; g++) {
      const ig = identityNode(g, divisions)
      for (let b = 0; b < divisions; b++) {
        const ib = identityNode(b, divisions)
        const k = ((r * divisions + g) * divisions + b) * 3
        // Stored as differences from the identity value, modulo 65536.
        samples[k] = (view.getUint16(p, true) + ir) & 0xffff
        samples[k + 1] = (view.getUint16(p + 2, true) + ig) & 0xffff
        samples[k + 2] = (view.getUint16(p + 4, true) + ib) & 0xffff
        p += 6
      }
    }
  }
  return {
    divisions,
    samples,
    primaries: view.getUint32(p, true),
    gamma: view.getUint32(p + 4, true),
    gamut: view.getUint32(p + 8, true),
    minAmount: view.getFloat64(p + 12, true),
    maxAmount: view.getFloat64(p + 20, true),
  }
}

/** Trilinear lookup of an input colour (each channel 0..1, clamped); result 0..1. */
export function sampleRgbTable(t: RgbTable, rgb: [number, number, number]): [number, number, number] {
  const n = t.divisions
  const pos = rgb.map((v) => Math.min(1, Math.max(0, v)) * (n - 1))
  const i0 = pos.map((x) => Math.min(Math.floor(x), n - 2))
  const f = pos.map((x, a) => x - i0[a])
  const out: [number, number, number] = [0, 0, 0]
  for (let corner = 0; corner < 8; corner++) {
    const dr = corner >> 2
    const dg = (corner >> 1) & 1
    const db = corner & 1
    const w = (dr ? f[0] : 1 - f[0]) * (dg ? f[1] : 1 - f[1]) * (db ? f[2] : 1 - f[2])
    if (w === 0) continue
    const k = (((i0[0] + dr) * n + (i0[1] + dg)) * n + (i0[2] + db)) * 3
    out[0] += w * t.samples[k]
    out[1] += w * t.samples[k + 1]
    out[2] += w * t.samples[k + 2]
  }
  return [out[0] / 65535, out[1] / 65535, out[2] / 65535]
}
