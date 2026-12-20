// Variants of a render recipe: the same recipe at a fraction of its strength, or without grain. Neither changes its
// argument.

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
