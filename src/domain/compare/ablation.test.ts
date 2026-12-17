import { describe, expect, it } from 'vitest'
import { layerFromSettings, neutralLayer, type RenderRecipe } from '../recipe/layer'
import { ABLATION_GROUPS, ablateRecipe, dropGroups, NO_ABLATION } from './ablation'

const busy = () =>
  layerFromSettings({
    values: {
      Exposure2012: 0.5, Contrast2012: 20, Highlights2012: -30, Shadows2012: 25, Whites2012: 10, Blacks2012: -10,
      Clarity2012: 10, Texture: 5, Dehaze: -5, Vibrance: 15, Saturation: -10, ParametricDarks: 20,
      HueAdjustmentRed: 10, SplitToningShadowHue: 200, SplitToningShadowSaturation: 20, RedHue: 10, ShadowTint: 5,
      PostCropVignetteAmount: -20, GrainAmount: 10,
    },
    flags: { ConvertToGrayscale: true },
    curves: {},
  })

describe('dropGroups', () => {
  it('sets exactly the fields of each group back to neutral', () => {
    const layer = busy()
    const neutral = neutralLayer()
    for (const [group, fields] of Object.entries(ABLATION_GROUPS)) {
      if (group === 'all') continue
      const dropped = dropGroups(layer, [group])
      for (const key of Object.keys(layer) as (keyof typeof layer)[]) {
        expect(dropped[key], `${group}: ${key}`).toEqual((fields as readonly string[]).includes(key) ? neutral[key] : layer[key])
      }
    }
  })

  it('drops the whole layer with all, and leaves the input unchanged', () => {
    const layer = busy()
    expect(dropGroups(layer, ['all'])).toEqual(neutralLayer())
    expect(layer).toEqual(busy())
  })

  it('rejects an unknown group', () => {
    expect(() => dropGroups(busy(), ['sharpness'])).toThrow(/unknown control group sharpness/)
  })
})

describe('ablateRecipe', () => {
  const table = { table: { divisions: 2, samples: new Uint16Array(24), primaries: 4, gamma: 0, gamut: 0, minAmount: 0, maxAmount: 1 }, amount: 1 }
  const recipe = (layers: number): RenderRecipe => ({
    layers: Array.from({ length: layers }, busy),
    table: table as unknown as RenderRecipe['table'],
    tablePosition: 'afterLayers',
    seed: 1,
    baseCurveEnabled: true,
  })

  it('finds the look and the film profile layer from the order', () => {
    const lookFirst = ablateRecipe(recipe(2), 'lookFirst', { look: ['hsl'], profile: ['contrast'], table: false })
    expect(lookFirst.layers[0].hsl).toEqual(neutralLayer().hsl)
    expect(lookFirst.layers[0].contrast).toBeCloseTo(0.2)
    expect(lookFirst.layers[1].contrast).toBe(0)
    expect(lookFirst.layers[1].hsl).toEqual(busy().hsl)
    const profileFirst = ablateRecipe(recipe(2), 'profileFirst', { look: ['hsl'], profile: ['contrast'], table: false })
    expect(profileFirst.layers[1].hsl).toEqual(neutralLayer().hsl)
    expect(profileFirst.layers[0].contrast).toBe(0)
  })

  it('drops the table, and nothing with no ablation', () => {
    expect(ablateRecipe(recipe(2), 'lookFirst', { ...NO_ABLATION, table: true }).table).toBeNull()
    expect(ablateRecipe(recipe(2), 'lookFirst', NO_ABLATION)).toEqual(recipe(2))
  })

  it('refuses to drop profile controls when there is no film profile layer', () => {
    expect(() => ablateRecipe(recipe(1), 'lookFirst', { ...NO_ABLATION, profile: ['hsl'] })).toThrow(/no film profile layer/)
    expect(ablateRecipe(recipe(1), 'profileFirst', { ...NO_ABLATION, look: ['all'] }).layers[0]).toEqual(neutralLayer())
  })
})
