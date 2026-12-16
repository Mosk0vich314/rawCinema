import { zlibSync } from 'fflate'
import { identityNode, TABLE_ALPHABET, type RgbTable } from './rgbTable'

/** Bytes to text: the exact inverse of the decoder's text format. */
function packText(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 4) {
    const n = Math.min(4, bytes.length - i)
    let v = 0
    for (let k = 0; k < n; k++) v += bytes[i + k] * 256 ** k
    // 4 bytes need 5 characters, a final group of n bytes needs n + 1.
    for (let c = 0; c < n + 1; c++) {
      out += TABLE_ALPHABET[v % TABLE_ALPHABET.length]
      v = Math.floor(v / TABLE_ALPHABET.length)
    }
  }
  return out
}

/**
 * Encodes a table in Adobe's text format (test helper only).
 * `declaredLength` overrides the stored uncompressed length, to build corrupt input.
 */
export function encodeRgbTable(t: RgbTable, declaredLength?: number): string {
  const n = t.divisions
  const raw = new Uint8Array(16 + n ** 3 * 6 + 28)
  const view = new DataView(raw.buffer)
  ;[1, 1, 3, n].forEach((v, i) => view.setUint32(i * 4, v, true))
  let p = 16
  for (let r = 0; r < n; r++) {
    for (let g = 0; g < n; g++) {
      for (let b = 0; b < n; b++) {
        const k = ((r * n + g) * n + b) * 3
        const ident = [identityNode(r, n), identityNode(g, n), identityNode(b, n)]
        for (let c = 0; c < 3; c++) {
          view.setUint16(p, (t.samples[k + c] - ident[c]) & 0xffff, true)
          p += 2
        }
      }
    }
  }
  view.setUint32(p, t.primaries, true)
  view.setUint32(p + 4, t.gamma, true)
  view.setUint32(p + 8, t.gamut, true)
  view.setFloat64(p + 12, t.minAmount, true)
  view.setFloat64(p + 20, t.maxAmount, true)
  const packed = zlibSync(raw)
  const bytes = new Uint8Array(4 + packed.length)
  new DataView(bytes.buffer).setUint32(0, declaredLength ?? raw.length, true)
  bytes.set(packed, 4)
  return packText(bytes)
}

/** A table that leaves every colour unchanged. */
export function identityRgbTable(divisions: number): RgbTable {
  const samples = new Uint16Array(divisions ** 3 * 3)
  for (let r = 0; r < divisions; r++)
    for (let g = 0; g < divisions; g++)
      for (let b = 0; b < divisions; b++) {
        const k = ((r * divisions + g) * divisions + b) * 3
        samples[k] = identityNode(r, divisions)
        samples[k + 1] = identityNode(g, divisions)
        samples[k + 2] = identityNode(b, divisions)
      }
  return { divisions, samples, primaries: 0, gamma: 1, gamut: 0, minAmount: 0, maxAmount: 2 }
}
