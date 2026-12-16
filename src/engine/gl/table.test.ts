import { describe, expect, it } from 'vitest'
import { identityRgbTable } from '../../domain/crs/rgbTable.testutil'
import { PROPHOTO_TO_SRGB } from './colorSpace'
import { GAMMA_LUT_SIZE, tableUniforms } from './table'

const codes = (primaries: number, gamma: number, gamut: number) => ({ ...identityRgbTable(2), primaries, gamma, gamut })
const apply = (m: number[], v: number[]) => [0, 1, 2].map((r) => m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2])

describe('tableUniforms', () => {
  it('uses the ProPhoto to sRGB matrix for sRGB primaries and no matrix for ProPhoto', () => {
    const srgb = tableUniforms(codes(0, 1, 0))
    srgb.encodeMatrix!.forEach((v, i) => expect(v).toBeCloseTo(PROPHOTO_TO_SRGB[i], 12))
    expect(tableUniforms(codes(2, 1, 1)).encodeMatrix).toBeNull()
    expect(tableUniforms(codes(2, 1, 1)).extendGamut).toBe(false)
    expect(tableUniforms(codes(1, 3, 1)).extendGamut).toBe(true)
  })

  it('maps white to white and back for every primaries code', () => {
    for (let p = 0; p < 5; p++) {
      const u = tableUniforms(codes(p, 1, 0))
      if (!u.encodeMatrix) continue
      apply(u.encodeMatrix, [1, 1, 1]).forEach((v) => expect(v).toBeCloseTo(1, 3))
      apply(u.decodeMatrix!, apply(u.encodeMatrix, [0.2, 0.5, 0.7])).forEach((v, i) => expect(v).toBeCloseTo([0.2, 0.5, 0.7][i], 10))
    }
  })

  it('builds encode and decode rows that invert each other, and none for linear gamma', () => {
    expect(tableUniforms(codes(0, 0, 0)).gammaLut).toBeNull()
    const row = GAMMA_LUT_SIZE + 1
    for (let g = 1; g < 5; g++) {
      const lut = tableUniforms(codes(0, g, 0)).gammaLut!
      expect(lut).toHaveLength(2 * row)
      expect(lut[0]).toBeCloseTo(0, 6)
      expect(lut[GAMMA_LUT_SIZE]).toBeCloseTo(1, 6)
      for (const i of [1, 10, 100, 512, 1000]) {
        // decode(encode(x)) by linear interpolation of the decode row.
        const y = lut[i] * GAMMA_LUT_SIZE
        const k = Math.min(Math.floor(y), GAMMA_LUT_SIZE - 1)
        const x = lut[row + k] + (lut[row + k + 1] - lut[row + k]) * (y - k)
        expect(Math.abs(x - i / GAMMA_LUT_SIZE)).toBeLessThan(2e-4)
      }
    }
    // sRGB and 2.2 differ: the codes are honoured.
    const srgb = tableUniforms(codes(0, 1, 0)).gammaLut!
    const g22 = tableUniforms(codes(0, 3, 0)).gammaLut!
    expect(Math.abs(srgb[10] - g22[10])).toBeGreaterThan(0.01)
  })
})
