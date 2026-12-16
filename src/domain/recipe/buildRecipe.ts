// The render recipe of a look: its own settings and those of its film profile as two layers, and the profile's colour
// table with the look's amount.

import type { StoredProfile } from '../../data/db'
import { decodeRgbTable, isSupportedRgbTable, tableAmount } from '../crs/rgbTable'
import type { Look } from '../look/look'
import { layerFromSettings, type RenderRecipe } from './layer'

export interface RecipeOptions {
  /** Which settings layer comes first. */
  order: 'profileFirst' | 'lookFirst'
  tablePosition: 'afterLayers' | 'betweenLayers'
  seed: number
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
  const recipe: RenderRecipe = { layers: [], table: null, tablePosition: options.tablePosition, seed: options.seed, baseCurveEnabled: true }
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
    const table = decodeRgbTable(profile.tableEncoded)
    if (isSupportedRgbTable(table)) recipe.table = { table, amount: tableAmount(table, look.profileAmount) }
    else built.tableUnsupported = true
  }
  return built
}
