import { describe, expect, it } from 'vitest'
import type { StoredProfile } from '../../data/db'
import type { RgbTable } from '../crs/rgbTable'
import { encodeRgbTable, identityRgbTable } from '../crs/rgbTable.testutil'
import type { Look, LookSettings } from '../look/look'
import { buildRecipe, defaultRecipeOptions, type RecipeOptions } from './buildRecipe'

const settings = (values: Record<string, number>): LookSettings => ({ values, flags: {}, curves: {} })

function look(profileUuid: string | null, profileAmount = 1): Look {
  return {
    id: 'look-1',
    origin: 'imported',
    modifiedInApp: false,
    title: 'Test',
    year: null,
    cinematographer: '',
    director: '',
    description: '',
    profileUuid,
    profileName: profileUuid ? 'Film' : '',
    profileAmount,
    settings: settings({ Contrast2012: 20 }),
    importedAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
  }
}

/** A table whose nodes all differ from identity, so a decoded copy can be recognised. */
function tableWith(codes: { primaries?: number; gamma?: number; gamut?: number; minAmount?: number; maxAmount?: number } = {}) {
  const t = { ...identityRgbTable(4), ...codes }
  t.samples = t.samples.map((v, i) => Math.min(65535, v + 100 + i))
  return t
}

function profile(tableEncoded: string | null): StoredProfile {
  return { uuid: 'film-1', name: 'Film', group: 'Films', settings: settings({ Saturation: -30 }), tableEncoded }
}

const options = (o: Partial<RecipeOptions>): RecipeOptions => ({ ...defaultRecipeOptions, ...o })

describe('buildRecipe', () => {
  it('gives no layers and no table without a look', () => {
    const { recipe, profileMissing, tableUnsupported } = buildRecipe(null, null)
    expect(recipe.layers).toEqual([])
    expect(recipe.table).toBeNull()
    expect(profileMissing).toBe(false)
    expect(tableUnsupported).toBe(false)
    expect(recipe.seed).toBe(defaultRecipeOptions.seed)
    expect(recipe.baseCurveEnabled).toBe(true)
  })

  it('gives the look and its profile as two layers in the order asked, with the decoded table', () => {
    const table = tableWith({ maxAmount: 2 })
    const p = profile(encodeRgbTable(table))
    const lookFirst = buildRecipe(look('film-1', 0.8), p, options({ order: 'lookFirst', tablePosition: 'betweenLayers', seed: 7 }))
    expect(lookFirst.recipe.layers.map((l) => [l.contrast, l.saturation])).toEqual([[0.2, 0], [0, -0.3]])
    expect(lookFirst.recipe.table?.table).toEqual(table)
    expect(lookFirst.recipe.table?.amount).toBe(0.8)
    expect(lookFirst.recipe.tablePosition).toBe('betweenLayers')
    expect(lookFirst.recipe.seed).toBe(7)
    expect(lookFirst.profileMissing).toBe(false)
    expect(lookFirst.tableUnsupported).toBe(false)

    const profileFirst = buildRecipe(look('film-1', 0.8), p, options({ order: 'profileFirst' }))
    expect(profileFirst.recipe.layers.map((l) => [l.contrast, l.saturation])).toEqual([[0, -0.3], [0.2, 0]])
  })

  it('reports a missing profile and keeps the look layer alone', () => {
    const { recipe, profileMissing, tableUnsupported } = buildRecipe(look('film-1'), null)
    expect(recipe.layers).toHaveLength(1)
    expect(recipe.layers[0].contrast).toBe(0.2)
    expect(recipe.table).toBeNull()
    expect(profileMissing).toBe(true)
    expect(tableUnsupported).toBe(false)
  })

  it('gives no table, and no missing profile, for a profile without a table', () => {
    const { recipe, profileMissing } = buildRecipe(look('film-1'), profile(null))
    expect(recipe.layers).toHaveLength(2)
    expect(recipe.table).toBeNull()
    expect(profileMissing).toBe(false)
  })

  it('gives one layer for a look without a profile', () => {
    const { recipe, profileMissing } = buildRecipe(look(null), null)
    expect(recipe.layers).toHaveLength(1)
    expect(profileMissing).toBe(false)
  })

  it('refuses a profile other than the look\'s', () => {
    expect(() => buildRecipe(look('another'), profile(null))).toThrow(/profile/)
  })

  it('pins the amount to the table\'s range in steps of 0.01, as the DNG SDK does', () => {
    const p = (min: number, max: number) => profile(encodeRgbTable(tableWith({ minAmount: min, maxAmount: max })))
    expect(buildRecipe(look('film-1', 1.7), p(0, 1)).recipe.table?.amount).toBe(1)
    expect(buildRecipe(look('film-1', 2.5), p(0, 2)).recipe.table?.amount).toBe(2)
    expect(buildRecipe(look('film-1', 0.2), p(0.5, 2)).recipe.table?.amount).toBe(0.5)
    expect(buildRecipe(look('film-1', 0.123), p(0, 2)).recipe.table?.amount).toBe(0.12)
  })

  it('falls back to no table, and says so, for codes the DNG SDK does not define', () => {
    for (const codes of [{ primaries: 5 }, { gamma: 5 }, { gamut: 2 }, { minAmount: -0.5 }, { maxAmount: 0.5 }]) {
      const { recipe, profileMissing, tableUnsupported } = buildRecipe(look('film-1'), profile(encodeRgbTable(tableWith(codes))))
      expect(recipe.table, JSON.stringify(codes)).toBeNull()
      expect(recipe.layers).toHaveLength(2)
      expect(tableUnsupported).toBe(true)
      expect(profileMissing).toBe(false)
    }
  })

  it('accepts every code the DNG SDK defines', () => {
    for (let primaries = 0; primaries < 5; primaries++)
      for (let gamma = 0; gamma < 5; gamma++)
        for (const gamut of [0, 1]) {
          const { recipe, tableUnsupported } = buildRecipe(look('film-1'), profile(encodeRgbTable(tableWith({ primaries, gamma, gamut }))))
          expect(tableUnsupported).toBe(false)
          expect(recipe.table).not.toBeNull()
        }
  })

  it('fills the table cache by profile uuid and reuses what it holds', () => {
    const p = profile(encodeRgbTable(tableWith()))
    const tables = new Map<string, RgbTable>()
    const first = buildRecipe(look('film-1'), p, { ...defaultRecipeOptions, tables })
    expect([...tables.keys()]).toEqual(['film-1'])
    // Same uuid, a different encoded text: the cached table is the one used, so nothing was decoded again.
    const other = profile(encodeRgbTable(tableWith({ minAmount: 0.5 })))
    const second = buildRecipe(look('film-1'), other, { ...defaultRecipeOptions, tables })
    expect(second.recipe.table?.table).toBe(first.recipe.table?.table)
    expect(tables.get('film-1')).toBe(first.recipe.table?.table)
  })

  it('does not keep the table of a corrupt text in the cache', () => {
    const tables = new Map<string, RgbTable>()
    expect(() => buildRecipe(look('film-1'), profile('!!! not a table !!!'), { ...defaultRecipeOptions, tables })).toThrow()
    expect(tables.size).toBe(0)
  })
})
