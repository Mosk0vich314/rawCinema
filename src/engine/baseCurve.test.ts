import { baseCurve } from './baseCurve'

describe('baseCurve', () => {
  it('maps 0 to 0 and 1 to 1', () => {
    expect(baseCurve(0)).toBe(0)
    expect(baseCurve(1)).toBe(1)
  })

  it('is strictly increasing over 1025 samples', () => {
    let last = -Infinity
    for (let i = 0; i <= 1024; i++) {
      const y = baseCurve(i / 1024)
      expect(y).toBeGreaterThan(last)
      last = y
    }
  })

  it('brightens middle grey', () => {
    expect(baseCurve(0.18)).toBeGreaterThan(0.18)
  })
})
