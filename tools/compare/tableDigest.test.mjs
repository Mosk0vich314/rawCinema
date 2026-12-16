import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { encodeRgbTable, identityRgbTable } from '../../src/domain/crs/rgbTable.testutil'
import { tableDigest } from './tableDigest.mjs'

describe('tableDigest', () => {
  it('is the MD5 of the inflated payload', () => {
    // A 2-division identity table: header (1, 1, 3, 2), 8 nodes of zero differences, primaries 0, gamma 1, gamut 0,
    // amounts 0 and 2.
    const payload = new DataView(new ArrayBuffer(16 + 8 * 6 + 28))
    ;[1, 1, 3, 2].forEach((v, i) => payload.setUint32(4 * i, v, true))
    payload.setUint32(64 + 4, 1, true)
    payload.setFloat64(64 + 20, 2, true)
    const expected = createHash('md5').update(new Uint8Array(payload.buffer)).digest('hex').toUpperCase()
    expect(tableDigest(encodeRgbTable(identityRgbTable(2)))).toBe(expected)
  })

  it('rejects a character outside the alphabet', () => {
    expect(() => tableDigest('abc~e')).toThrow(/not in the alphabet/)
  })
})
