import { describe, expect, it, vi } from 'vitest'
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
  const previous = {} as CanvasImageSource

  it('keeps the previous picture on the overlay while the surface rises', () => {
    const drawImage = vi.fn()
    paintDip(contextStub(drawImage), previous, 0)
    paintDip(contextStub(drawImage), previous, DIP_MS / 2)
    expect(drawImage).toHaveBeenCalledTimes(2)
    expect(drawImage).toHaveBeenCalledWith(previous, 0, 0)
  })

  it('no longer draws the previous picture while the wet part dries, or after', () => {
    const drawImage = vi.fn()
    paintDip(contextStub(drawImage), previous, DIP_MS)
    paintDip(contextStub(drawImage), previous, DIP_MS + DRY_MS / 2)
    paintDip(contextStub(drawImage), previous, DIP_MS + DRY_MS + 100)
    expect(drawImage).not.toHaveBeenCalled()
  })
})
