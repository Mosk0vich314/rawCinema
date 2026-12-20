// The render recipe of a look: its own settings and those of its film profile as two layers, and the profile's colour
// table with the look's amount.

import type { StoredProfile } from '../../data/db'
import { decodeRgbTable, isSupportedRgbTable, tableAmount, type RgbTable } from '../crs/rgbTable'
import type { Look } from '../look/look'
import { layerFromSettings, type RenderRecipe } from './layer'

export interface RecipeOptions {
  /** Which settings layer comes first. */
  order: 'profileFirst' | 'lookFirst'
  /** Where the profile's table goes: after both layers, or after the first (betweenLayers). */
  tablePosition: 'afterLayers' | 'betweenLayers'
  seed: number
  /**
   * Decoded colour tables by profile uuid, filled and reused by buildRecipe so that a caller building many recipes
   * for one profile (the banco, on every slider move) decodes its table once. The caller drops it when profiles change.
   */
  tables?: Map<string, RgbTable>
}

/** Until Task 11 compares the orders against Lightroom. */
export const defaultRecipeOptions: RecipeOptions = { order: 'lookFirst', tablePosition: 'afterLayers', seed: 1 }

export interface BuiltRecipe {
  recipe: RenderRecipe
  /** The look names a film profile that is not available: it is rendered without the profile's layer and table. */
  profileMissing: boolean
  /** The profile's table has codes the renderer does not know: it is rendered without the table. */
  tableUnsupported: boolean
}

/** profile: the look's film profile (look.profileUuid), or null when it is not available. */
export function buildRecipe(look: Look | null, profile: StoredProfile | null, options: RecipeOptions = defaultRecipeOptions): BuiltRecipe {
  const recipe: RenderRecipe = { layers: [], tables: [], seed: options.seed, baseCurveEnabled: true }
  const built: BuiltRecipe = { recipe, profileMissing: false, tableUnsupported: false }
  if (!look) return built
  if (profile && profile.uuid !== look.profileUuid) {
    throw new Error(`film profile ${profile.uuid} is not the one of look ${look.id} (${look.profileUuid ?? 'none'})`)
  }

  const lookLayer = layerFromSettings(look.settings)
  if (!profile) {
    recipe.layers = [lookLayer]
    built.profileMissing = look.profileUuid !== null
    return built
  }
  const profileLayer = layerFromSettings(profile.settings)
  recipe.layers = options.order === 'lookFirst' ? [lookLayer, profileLayer] : [profileLayer, lookLayer]
  if (profile.tableEncoded) {
    let table = options.tables?.get(profile.uuid)
    if (!table) {
      table = decodeRgbTable(profile.tableEncoded)
      options.tables?.set(profile.uuid, table)
    }
    if (isSupportedRgbTable(table)) {
      const after = options.tablePosition === 'betweenLayers' ? Math.min(1, recipe.layers.length) : recipe.layers.length
      recipe.tables = [{ table, amount: tableAmount(table, look.profileAmount), after }]
    }
    else built.tableUnsupported = true
  }
  return built
}
