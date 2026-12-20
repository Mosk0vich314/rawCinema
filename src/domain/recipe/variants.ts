// Variants of a render recipe: the same recipe at a fraction of its strength, without grain, or with a second recipe
// drawn after it. None changes its arguments.

import { scaleLayer, type RenderRecipe } from './layer'

/** k 0..1: every layer through scaleLayer, every table's amount times k; k = 1 returns an equal recipe. Never mutates. */
export function scaleRecipe(recipe: RenderRecipe, k: number): RenderRecipe {
  return {
    ...recipe,
    layers: recipe.layers.map((layer) => scaleLayer(layer, k)),
    tables: recipe.tables.map((t) => ({ ...t, amount: t.amount * k })),
  }
}

/** The same recipe with every layer's grain amount 0. Never mutates. */
export function withoutGrain(recipe: RenderRecipe): RenderRecipe {
  return {
    ...recipe,
    layers: recipe.layers.map((layer) => ({ ...layer, grain: { ...layer.grain, amount: 0 } })),
  }
}

/**
 * base with over drawn after it: base's layers and tables, then over's, scaled to amount (0..1) as scaleRecipe does.
 * seed and baseCurveEnabled are base's. amount <= 0 returns base itself. Never mutates.
 */
export function stackRecipes(base: RenderRecipe, over: RenderRecipe, amount: number): RenderRecipe {
  if (amount <= 0) return base
  const scaled = scaleRecipe(over, amount)
  const shift = base.layers.length
  return {
    ...base,
    layers: [...base.layers, ...scaled.layers],
    tables: [
      // A base table placed beyond base's layers is drawn after all of them: name that place, so that over's tables,
      // which come after it, never name fewer layers than it does.
      ...base.tables.map((t) => (t.after > shift ? { ...t, after: shift } : t)),
      ...scaled.tables.map((t) => ({ ...t, after: t.after + shift })),
    ],
  }
}
