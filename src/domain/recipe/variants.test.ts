import { describe, expect, it } from 'vitest'
import { identityRgbTable } from '../crs/rgbTable.testutil'
import { layerFromSettings, neutralLayer, type RenderRecipe } from './layer'
import { scaleRecipe, withoutGrain } from './variants'

const settings = (values: Record<string, number>, flags: Record<string, boolean> = {}) => ({ values, flags, curves: {} })

function recipe(over: Partial<RenderRecipe> = {}): RenderRecipe {
  return {
    layers: [
      layerFromSettings(settings({ Exposure2012: 1, Contrast2012: 40, GrainAmount: 40, GrainSize: 60, GrainFrequency: 70 })),
      layerFromSettings(settings({ Saturation: -30, PostCropVignetteAmount: -20, PostCropVignetteMidpoint: 30 })),
    ],
    tables: [{ table: identityRgbTable(4), amount: 0.8, after: 1 }],
    seed: 7,
    baseCurveEnabled: true,
    ...over,
  }
}

describe('scaleRecipe', () => {
  it('returns an equal recipe, not the same object, at k = 1', () => {
    const r = recipe()
    const scaled = scaleRecipe(r, 1)
    expect(scaled).toEqual(r)
    expect(scaled).not.toBe(r)
    expect(scaled.layers[0]).not.toBe(r.layers[0])
  })

  it('scales layer amounts and the table amount by k', () => {
    const scaled = scaleRecipe(recipe(), 0.5)
    expect(scaled.layers[0].exposure).toBeCloseTo(0.5, 6)
    expect(scaled.layers[0].contrast).toBeCloseTo(0.2, 6)
    expect(scaled.layers[1].saturation).toBeCloseTo(-0.15, 6)
    expect(scaled.tables[0]?.amount).toBeCloseTo(0.4, 6)
    expect(scaled.tables[0]?.table).toEqual(identityRgbTable(4))
    expect(scaled.tables[0].after).toBe(1)
    expect(scaled.seed).toBe(7)
    expect(scaled.baseCurveEnabled).toBe(true)
  })

  it('gives neutral layers and a zero table amount at k = 0', () => {
    const scaled = scaleRecipe(recipe({ layers: [...recipe().layers, layerFromSettings(settings({}, { ConvertToGrayscale: true }))] }), 0)
    expect(scaled.layers).toHaveLength(3)
    for (const layer of scaled.layers) expect(layer).toEqual(neutralLayer())
    expect(scaled.tables[0]?.amount).toBe(0)
    expect(scaled.layers[2].grayscale).toBe(false)
  })

  it('keeps a grayscale layer grayscale at a small k above 0 (the accepted limit)', () => {
    const gray = recipe({ layers: [layerFromSettings(settings({}, { ConvertToGrayscale: true }))] })
    expect(scaleRecipe(gray, 0.01).layers[0].grayscale).toBe(true)
    expect(scaleRecipe(gray, 0).layers[0].grayscale).toBe(false)
  })

  it('keeps a missing table missing', () => {
    expect(scaleRecipe(recipe({ tables: [] }), 0.5).tables).toEqual([])
  })

  it('scales every table of the list and keeps each one\'s place', () => {
    const second = { ...identityRgbTable(2), maxAmount: 2 }
    const scaled = scaleRecipe(recipe({ tables: [{ table: identityRgbTable(4), amount: 0.8, after: 1 }, { table: second, amount: 2, after: 2 }] }), 0.25)
    expect(scaled.tables.map((t) => [t.amount, t.after])).toEqual([[0.2, 1], [0.5, 2]])
    expect(scaled.tables[1].table).toBe(second)
  })

  it('does not change its argument', () => {
    const r = recipe()
    const before = recipe() // an independent copy built the same way
    scaleRecipe(r, 0.3)
    expect(r).toEqual(before)
  })
})

describe('withoutGrain', () => {
  it('zeroes the grain amount of every layer and leaves the rest as it was', () => {
    const r = recipe()
    const out = withoutGrain(r)
    expect(out.layers.map((l) => l.grain.amount)).toEqual([0, 0])
    expect(out.layers[0].grain.size).toBe(0.6)
    expect(out.layers[0].grain.roughness).toBe(0.7)
    expect(out.seed).toBe(7)
    expect(out.tables).toEqual(r.tables)
    expect(out.layers[0].exposure).toBe(r.layers[0].exposure)
    expect(out).not.toBe(r)
  })

  it('does not change its argument', () => {
    const r = recipe()
    const before = recipe()
    withoutGrain(r)
    expect(r).toEqual(before)
    expect(r.layers[0].grain.amount).toBe(0.4)
  })
})
