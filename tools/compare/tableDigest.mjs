// Lightroom's id for a colour table in an export's XMP: the MD5 of the table's inflated payload (observed 2026-12-16 on
// the four reference exports), so a film profile's table can be matched to an export without the table data.
import { createHash } from 'node:crypto'
import { inflateSync } from 'node:zlib'

const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?`'|()[]{}@%$#"

/** Upper-case hex MD5 of the inflated payload of a table in Adobe's text encoding (src/domain/crs/rgbTable.ts). */
export function tableDigest(encoded) {
  const bytes = []
  for (let i = 0; i < encoded.length; i += 5) {
    const chunk = encoded.slice(i, i + 5)
    let v = 0
    let weight = 1
    for (const c of chunk) {
      const d = ALPHABET.indexOf(c)
      if (d < 0) throw new Error(`colour table: character "${c}" is not in the alphabet`)
      v += d * weight
      weight *= ALPHABET.length
    }
    v %= 2 ** 32
    for (let k = 0; k < (chunk.length === 5 ? 4 : chunk.length - 1); k++) bytes.push(Math.floor(v / 256 ** k) % 256)
  }
  // The first four bytes hold the inflated length; a zlib stream follows.
  return createHash('md5').update(inflateSync(Buffer.from(bytes).subarray(4))).digest('hex').toUpperCase()
}
