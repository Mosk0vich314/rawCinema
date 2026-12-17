// Ablation for the comparison tool: one group of controls of a settings layer (or the colour table) set back to
// neutral, to see how much each approximation weighs in the difference to Lightroom. An ablation shows which
// controls matter for a reference, not which formula is wrong.

import { neutralLayer, type LayerParams, type RenderRecipe } from '../recipe/layer'
import type { RecipeOptions } from '../recipe/buildRecipe'

/** Groups of LayerParams fields that can be dropped together; 'all' drops the whole layer. */
export const ABLATION_GROUPS = {
  exposure: ['exposure'],
  contrast: ['contrast'],
  highlightsShadows: ['highlights', 'shadows'],
  whitesBlacks: ['whites', 'blacks'],
  clarityTextureDehaze: ['clarity', 'texture', 'dehaze'],
  curves: ['curveLut'],
  hsl: ['hsl'],
  vibranceSaturation: ['vibrance', 'saturation'],
  grade: ['grade'],
  calibration: ['calibration'],
  vignette: ['vignette'],
  grayscale: ['grayscale'],
  all: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'texture', 'clarity', 'dehaze', 'vibrance', 'saturation', 'curveLut', 'hsl', 'grade', 'calibration', 'grayscale', 'grain', 'vignette'],
} as const satisfies Record<string, readonly (keyof LayerParams)[]>

export type AblationGroup = keyof typeof ABLATION_GROUPS

/** What to drop: groups of the look's layer, groups of the film profile's layer, and the colour table. */
export interface Ablation {
  look: AblationGroup[]
  profile: AblationGroup[]
  table: boolean
}

export const NO_ABLATION: Ablation = { look: [], profile: [], table: false }

export function isAblationGroup(name: string): name is AblationGroup {
  return Object.hasOwn(ABLATION_GROUPS, name)
}

/** The layer with the fields of the given groups set to their neutral values; throws on an unknown group. */
export function dropGroups(layer: LayerParams, groups: readonly string[]): LayerParams {
  const neutral = neutralLayer()
  const out: LayerParams = { ...layer }
  for (const group of groups) {
    if (!isAblationGroup(group)) throw new Error(`unknown control group ${group} (known: ${Object.keys(ABLATION_GROUPS).join(', ')})`)
    for (const field of ABLATION_GROUPS[group]) (out as unknown as Record<string, unknown>)[field] = neutral[field]
  }
  return out
}

/**
 * The recipe built by buildRecipe for a look with the ablation applied. Its layers are [look] without a film
 * profile layer, otherwise [look, profile] for lookFirst and [profile, look] for profileFirst. A dropped layer stays
 * in place as a neutral layer, so the table keeps its position.
 */
export function ablateRecipe(recipe: RenderRecipe, order: RecipeOptions['order'], ablation: Ablation): RenderRecipe {
  const layers = [...recipe.layers]
  const lookIndex = layers.length === 2 && order === 'profileFirst' ? 1 : 0
  const profileIndex = layers.length === 2 ? 1 - lookIndex : -1
  if (layers.length > 0) layers[lookIndex] = dropGroups(layers[lookIndex], ablation.look)
  if (ablation.profile.length > 0) {
    if (profileIndex < 0) throw new Error('the recipe has no film profile layer to drop controls from')
    layers[profileIndex] = dropGroups(layers[profileIndex], ablation.profile)
  }
  return { ...recipe, layers, table: ablation.table ? null : recipe.table }
}
