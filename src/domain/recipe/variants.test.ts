import { describe, expect, it } from 'vitest'
import { identityRgbTable } from '../crs/rgbTable.testutil'
import { layerFromSettings, neutralLayer, scaleLayer, type RenderRecipe } from './layer'
import { scaleRecipe, stackRecipes, withoutGrain } from './variants'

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

describe('stackRecipes', () => {
  /** Two layers and one table after both. */
  const base = () => recipe({ tables: [{ table: identityRgbTable(4), amount: 1, after: 2 }] })
  /** Two layers of its own, one table between them, and other seed and base curve than base's. */
  const over = () =>
    recipe({
      layers: [layerFromSettings(settings({ Contrast2012: -20, Vibrance: 35 })), layerFromSettings(settings({ Exposure2012: -0.5, Clarity2012: 25 }))],
      tables: [{ table: identityRgbTable(2), amount: 0.8, after: 1 }],
      seed: 99,
      baseCurveEnabled: false,
    })

  it("draws base's layers, then over's scaled to amount", () => {
    const b = base()
    const o = over()
    const stacked = stackRecipes(b, o, 0.5)
    expect(stacked.layers).toHaveLength(4)
    expect(stacked.layers[0]).toBe(b.layers[0])
    expect(stacked.layers[1]).toBe(b.layers[1])
    expect(stacked.layers[2]).toEqual(scaleLayer(o.layers[0], 0.5))
    expect(stacked.layers[3]).toEqual(scaleLayer(o.layers[1], 0.5))
  })

  it("puts over's table after base's layers and table, at its amount times amount", () => {
    const b = base()
    const o = over()
    const stacked = stackRecipes(b, o, 0.5)
    expect(stacked.tables).toHaveLength(2)
    expect(stacked.tables[0]).toEqual(b.tables[0])
    expect(stacked.tables[1].table).toBe(o.tables[0].table)
    expect(stacked.tables[1].amount).toBeCloseTo(0.4, 6)
    expect(stacked.tables[1].after).toBe(3)
  })

  it("keeps base's seed and base curve", () => {
    const stacked = stackRecipes(base(), over(), 0.5)
    expect(stacked.seed).toBe(7)
    expect(stacked.baseCurveEnabled).toBe(true)
  })

  it('returns base itself at amount 0', () => {
    const b = base()
    expect(stackRecipes(b, over(), 0)).toBe(b)
    expect(stackRecipes(b, over(), -0.2)).toBe(b)
  })

  it("on a base with no layer and no table, gives over's layers and tables at amount 1, with base's seed", () => {
    const empty = recipe({ layers: [], tables: [] })
    const o = over()
    const stacked = stackRecipes(empty, o, 1)
    expect(stacked.layers).toEqual(o.layers)
    expect(stacked.tables).toEqual(o.tables)
    expect(stacked.tables[0].after).toBe(1)
    expect(stacked.seed).toBe(7)
    expect(stacked.baseCurveEnabled).toBe(true)
  })

  it("places a base table that names more layers than base has after base's layers, so the order holds", () => {
    const b = recipe({ tables: [{ table: identityRgbTable(4), amount: 1, after: 5 }] })
    const stacked = stackRecipes(b, over(), 1)
    expect(stacked.tables.map((t) => t.after)).toEqual([2, 3])
  })

  it('changes neither argument', () => {
    const b = base()
    const o = over()
    const before = [base(), over()] // independent copies built the same way
    stackRecipes(b, o, 0.5)
    expect(b).toEqual(before[0])
    expect(o).toEqual(before[1])
  })
})
