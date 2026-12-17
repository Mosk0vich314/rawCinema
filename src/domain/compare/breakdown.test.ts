import { describe, expect, it } from 'vitest'
import { breakdown } from './breakdown'

describe('breakdown', () => {
  it('splits by the reference L* into thirds and reports share, mean CIEDE2000 and L* difference', () => {
    // 4 pixels: reference L* 10, 20 (shadows), 50 (midtones), 90 (highlights).
    const values = {
      deltaE: [1, 3, 5, 7],
      lightness: { render: [12, 24, 50, 80], reference: [10, 20, 50, 90] },
    }
    const b = breakdown(values, 4, 1)
    expect(b.bands.shadows).toEqual({ fraction: 0.5, mean: 2, lightnessDifference: 3 })
    expect(b.bands.midtones).toEqual({ fraction: 0.25, mean: 5, lightnessDifference: 0 })
    expect(b.bands.highlights).toEqual({ fraction: 0.25, mean: 7, lightnessDifference: -10 })
  })

  it('gives null means for an empty band', () => {
    const b = breakdown({ deltaE: [2], lightness: { render: [50], reference: [50] } }, 1, 1)
    expect(b.bands.shadows).toEqual({ fraction: 0, mean: null, lightnessDifference: null })
  })

  it('measures the centre and the corners of the frame', () => {
    // 10 x 10: CIEDE2000 1 in the centre (x and y in 2..7, margins of floor(10 / 4)), 9 in the corners (x and y in
    // 0..1 or 8..9), 0 elsewhere.
    const deltaE: number[] = []
    for (let y = 0; y < 10; y++)
      for (let x = 0; x < 10; x++) {
        const centre = x >= 2 && x < 8 && y >= 2 && y < 8
        const corner = (x < 2 || x >= 8) && (y < 2 || y >= 8)
        deltaE.push(centre ? 1 : corner ? 9 : 0)
      }
    const zero = new Array(100).fill(0)
    const b = breakdown({ deltaE, lightness: { render: zero, reference: zero } }, 10, 10)
    expect(b.regions.centre).toEqual({ fraction: 0.36, mean: 1, lightnessDifference: 0 })
    expect(b.regions.corners).toEqual({ fraction: 0.16, mean: 9, lightnessDifference: 0 })
  })

  it('rejects a size that does not match the values', () => {
    expect(() => breakdown({ deltaE: [1, 2], lightness: { render: [0, 0], reference: [0, 0] } }, 3, 1)).toThrow(/2 values/)
  })
})
