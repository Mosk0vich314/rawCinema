import { describe, expect, it } from 'vitest'
import { decodeRgbTable, sampleRgbTable } from './rgbTable'
import { encodeRgbTable, identityRgbTable } from './rgbTable.testutil'

describe('RGB table', () => {
  it('round-trips an identity table with 2 divisions', () => {
    const t = decodeRgbTable(encodeRgbTable(identityRgbTable(2)))
    expect(t.divisions).toBe(2)
    expect(Array.from(t.samples)).toEqual([
      0, 0, 0, 0, 0, 65535, 0, 65535, 0, 0, 65535, 65535, 65535, 0, 0, 65535, 0, 65535, 65535, 65535, 0, 65535,
      65535, 65535,
    ])
    expect([t.primaries, t.gamma, t.gamut, t.minAmount, t.maxAmount]).toEqual([0, 1, 0, 0, 2])
  })

  it('round-trips values that differ from the identity, including wrap-around differences', () => {
    const src = identityRgbTable(3)
    src.samples[0] = 65535 // identity 0: stored difference 65535
    src.samples[26 * 3] = 0 // identity 65535: stored difference wraps to 1
    src.samples[1] = 7
    src.primaries = 2
    src.gamma = 3
    src.gamut = 4
    src.minAmount = -0.5
    src.maxAmount = 1.25
    const t = decodeRgbTable(encodeRgbTable(src))
    expect(Array.from(t.samples)).toEqual(Array.from(src.samples))
    expect([t.primaries, t.gamma, t.gamut, t.minAmount, t.maxAmount]).toEqual([2, 3, 4, -0.5, 1.25])
  })

  it('samples with trilinear interpolation', () => {
    const src = identityRgbTable(3)
    const k = ((2 * 3 + 0) * 3 + 0) * 3 // node (2,0,0)
    src.samples[k] = 65535
    src.samples[k + 1] = 32768
    src.samples[k + 2] = 0
    const t = decodeRgbTable(encodeRgbTable(src))
    const [r, g, b] = sampleRgbTable(t, [1, 0, 0])
    expect(r).toBeCloseTo(1, 4)
    expect(g).toBeCloseTo(0.50001, 4)
    expect(b).toBeCloseTo(0, 4)
    const mid = sampleRgbTable(t, [0.5, 0.5, 0.5])
    mid.forEach((v) => expect(v).toBeCloseTo(0.5, 4))
    // a quarter of the way along the red axis lies halfway between nodes 0 and 1 (outputs 0 and 0.5)
    expect(sampleRgbTable(t, [0.25, 0, 0])[0]).toBeCloseTo(0.25, 4)
    // inputs outside 0..1 are clamped
    expect(sampleRgbTable(t, [2, -1, 0])[0]).toBeCloseTo(1, 4)
  })

  it('rejects text with a character outside the alphabet', () => {
    const text = encodeRgbTable(identityRgbTable(2))
    expect(() => decodeRgbTable('~' + text.slice(1))).toThrow(/alphabet/)
  })

  it('rejects a payload whose declared length differs from the inflated length', () => {
    const text = encodeRgbTable(identityRgbTable(2), 12345)
    expect(() => decodeRgbTable(text)).toThrow(/declared length/)
  })
})
