import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { contextStub } from './canvas.testutil'
import { DIP_MS, DRY_MS, dipEase, paintDip } from './dipPaint'

describe('dipEase', () => {
  it('goes from 0 to 1 without turning back', () => {
    expect(dipEase(0)).toBeCloseTo(0, 3)
    expect(dipEase(1)).toBeCloseTo(1, 3)
    let last = 0
    for (let t = 0.05; t <= 1; t += 0.05) {
      expect(dipEase(t)).toBeGreaterThanOrEqual(last)
      last = dipEase(t)
    }
  })
})

describe('paintDip', () => {
  const previous = { width: 1360, height: 1020 } as HTMLCanvasElement
  const drawn = (drawImage: ReturnType<typeof vi.fn>) => drawImage.mock.calls.filter((call) => call[0] === previous)

  beforeEach(() => {
    // jsdom has no 2D canvas: the gloss sprite gets a stub.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => contextStub(vi.fn()))
  })
  afterEach(() => vi.restoreAllMocks())

  it('leaves the previous picture whole at the start and draws only a strip of it at the surface', () => {
    const drawImage = vi.fn()
    // The stub context is 680 x 510, half the size of previous.
    expect(paintDip(contextStub(drawImage), previous, 0)).toBeGreaterThan(0.98)
    const whole = paintDip(contextStub(drawImage), previous, DIP_MS / 2)
    expect(whole).toBeGreaterThan(0)
    expect(whole).toBeLessThan(0.5)
    const strip = drawn(drawImage).at(-1)!
    expect(strip[1]).toBe(0) // from the left edge of previous
    expect(strip[3]).toBe(1360) // its whole width
    expect(strip[4]).toBeLessThan(120) // a strip, not the picture
    expect(strip[2]).toBeCloseTo(strip[6] * 2) // rows of previous match rows of the overlay
    expect(strip[6]).toBeLessThanOrEqual(whole * 510)
  })

  it('no longer draws the previous picture while the wet part dries, or after', () => {
    const drawImage = vi.fn()
    expect(paintDip(contextStub(drawImage), previous, DIP_MS)).toBe(0)
    paintDip(contextStub(drawImage), previous, DIP_MS + DRY_MS / 2)
    paintDip(contextStub(drawImage), previous, DIP_MS + DRY_MS + 100)
    expect(drawn(drawImage)).toHaveLength(0)
  })
})
