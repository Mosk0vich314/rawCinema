// Variants of a render recipe: the same recipe at a fraction of its strength, or without grain. Neither changes its
// argument.

import { scaleLayer, type RenderRecipe } from './layer'

/** k 0..1: every layer through scaleLayer, the table amount times k; k = 1 returns an equal recipe. Never mutates. */
export function scaleRecipe(recipe: RenderRecipe, k: number): RenderRecipe {
  return {
    ...recipe,
    layers: recipe.layers.map((layer) => scaleLayer(layer, k)),
    table: recipe.table ? { table: recipe.table.table, amount: recipe.table.amount * k } : null,
  }
}

/** The same recipe with every layer's grain amount 0. Never mutates. */
export function withoutGrain(recipe: RenderRecipe): RenderRecipe {
  return {
    ...recipe,
    layers: recipe.layers.map((layer) => ({ ...layer, grain: { ...layer.grain, amount: 0 } })),
  }
}
