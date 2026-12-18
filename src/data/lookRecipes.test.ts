import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db, type StoredProfile } from './db'
import { resetDb } from './db.testutil'
import { CORRUPT_TABLE, createLookRecipes, MISSING_PROFILE, NO_LOOK, UNSUPPORTED_TABLE } from './lookRecipes'
import { encodeRgbTable, identityRgbTable } from '../domain/crs/rgbTable.testutil'
import type { Look } from '../domain/look/look'

function look(id: string, over: Partial<Look> = {}): Look {
  return {
    id,
    origin: 'imported',
    modifiedInApp: false,
    title: 'Titolo',
    year: 1972,
    cinematographer: '',
    director: '',
    description: '',
    profileUuid: 'P1',
    profileName: 'Pellicola',
    profileAmount: 1,
    settings: { values: { Exposure2012: 0.5 }, flags: {}, curves: {} },
    importedAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    ...over,
  }
}

const profile = (uuid: string, tableEncoded: string | null): StoredProfile => ({
  uuid,
  name: 'Pellicola',
  group: 'Gruppo',
  settings: { values: {}, flags: {}, curves: {} },
  tableEncoded,
})

beforeEach(async () => {
  await resetDb()
  vi.restoreAllMocks()
})

describe('createLookRecipes', () => {
  it('gives the empty recipe without a look', async () => {
    const recipes = createLookRecipes()
    expect(await recipes.get(null)).toBe(NO_LOOK)
    expect(NO_LOOK.recipe.layers).toEqual([])
    expect(NO_LOOK.notes).toEqual([])
  })

  it('notes a missing film profile and keeps the look layer', async () => {
    const got = await createLookRecipes().get(look('a'))
    expect(got.notes).toEqual([MISSING_PROFILE])
    expect(got.recipe.layers).toHaveLength(1)
    expect(got.recipe.table).toBeNull()
  })

  it('notes a table with codes the renderer does not know and renders without the table', async () => {
    await db.putProfiles([profile('P1', encodeRgbTable({ ...identityRgbTable(4), primaries: 5 }))])
    const got = await createLookRecipes().get(look('a'))
    expect(got.notes).toEqual([UNSUPPORTED_TABLE])
    expect(got.recipe.layers).toHaveLength(2)
    expect(got.recipe.table).toBeNull()
  })

  it('notes a corrupt table and renders the look without its film profile', async () => {
    await db.putProfiles([profile('P1', '!!! not a table !!!')])
    const got = await createLookRecipes().get(look('a'))
    expect(got.notes).toEqual([CORRUPT_TABLE])
    expect(got.recipe.layers).toHaveLength(1)
    expect(got.recipe.table).toBeNull()
  })

  it('gives a look with a readable table its layers and table and no note', async () => {
    await db.putProfiles([profile('P1', encodeRgbTable(identityRgbTable(4)))])
    const got = await createLookRecipes().get(look('a'))
    expect(got.notes).toEqual([])
    expect(got.recipe.layers).toHaveLength(2)
    expect(got.recipe.table?.amount).toBe(1)
  })

  it('reads the profile from the store once for the same look', async () => {
    await db.putProfiles([profile('P1', null)])
    const spy = vi.spyOn(db, 'getProfile')
    const recipes = createLookRecipes()
    const [first, second] = await Promise.all([recipes.get(look('a')), recipes.get(look('a'))])
    const third = await recipes.get(look('a'))
    expect(spy).toHaveBeenCalledTimes(1)
    expect(second).toBe(first)
    expect(third).toBe(first)
  })

  it('rebuilds a look whose updatedAt is newer', async () => {
    await db.putProfiles([profile('P1', null)])
    const spy = vi.spyOn(db, 'getProfile')
    const recipes = createLookRecipes()
    const old = await recipes.get(look('a'))
    const edited = await recipes.get(look('a', { updatedAt: '2026-12-17T00:00:00.000Z', settings: { values: { Exposure2012: 1 }, flags: {}, curves: {} } }))
    expect(spy).toHaveBeenCalledTimes(2)
    expect(edited).not.toBe(old)
    expect(edited.recipe.layers[0].exposure).toBe(1)
  })

  it('keeps the 64 most recently used looks', async () => {
    await db.putProfiles([profile('P1', null)])
    const spy = vi.spyOn(db, 'getProfile')
    const recipes = createLookRecipes()
    for (let i = 0; i < 65; i++) await recipes.get(look(`l${i}`))
    expect(spy).toHaveBeenCalledTimes(65)
    await recipes.get(look('l64')) // the newest is still there
    expect(spy).toHaveBeenCalledTimes(65)
    await recipes.get(look('l0')) // the oldest was dropped
    expect(spy).toHaveBeenCalledTimes(66)
  })

  it('counts a read as a use when it drops the oldest', async () => {
    await db.putProfiles([profile('P1', null)])
    const spy = vi.spyOn(db, 'getProfile')
    const recipes = createLookRecipes()
    for (let i = 0; i < 64; i++) await recipes.get(look(`l${i}`))
    await recipes.get(look('l0')) // l0 becomes the most recently used; l1 is now the oldest
    await recipes.get(look('new'))
    expect(spy).toHaveBeenCalledTimes(65)
    await recipes.get(look('l0'))
    expect(spy).toHaveBeenCalledTimes(65)
    await recipes.get(look('l1'))
    expect(spy).toHaveBeenCalledTimes(66)
  })

  it('forgets everything on clear()', async () => {
    await db.putProfiles([profile('P1', null)])
    const spy = vi.spyOn(db, 'getProfile')
    const recipes = createLookRecipes()
    await recipes.get(look('a'))
    recipes.clear()
    await recipes.get(look('a'))
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('does not keep a failed read', async () => {
    const spy = vi.spyOn(db, 'getProfile').mockRejectedValueOnce(new Error('store unavailable'))
    const recipes = createLookRecipes()
    await expect(recipes.get(look('a'))).rejects.toThrow('store unavailable')
    expect((await recipes.get(look('a'))).notes).toEqual([MISSING_PROFILE])
    expect(spy).toHaveBeenCalledTimes(2)
  })
})
