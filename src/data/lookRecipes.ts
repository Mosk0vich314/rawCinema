// The render recipe of a look with its stored film profile, and the notes the user should see about it. Building one
// reads the profile from IndexedDB and decodes its colour table, so recipes are kept for the looks used most recently.

import type { Look } from '../domain/look/look'
import { buildRecipe, defaultRecipeOptions } from '../domain/recipe/buildRecipe'
import type { RenderRecipe } from '../domain/recipe/layer'
import { db } from './db'

export const MISSING_PROFILE = 'Profilo pellicola mancante: il look è reso senza la sua pellicola.'
export const UNSUPPORTED_TABLE = 'La tabella colori del profilo pellicola non è supportata: il look è reso senza la tabella.'
export const CORRUPT_TABLE = 'La tabella colori del profilo pellicola è illeggibile: il look è reso senza la sua pellicola. Reimporta il profilo.'

export interface LookRecipe {
  recipe: RenderRecipe
  /** What the user should know about how the look is rendered. */
  notes: string[]
}

export const NO_LOOK: LookRecipe = { recipe: buildRecipe(null, null).recipe, notes: [] }

/** Looks whose recipes are kept. */
const CACHE_SIZE = 64

/** The recipe of a look with its stored film profile; a profile whose table cannot be read is left out. */
async function recipeFor(look: Look): Promise<LookRecipe> {
  const profile = look.profileUuid ? ((await db.getProfile(look.profileUuid)) ?? null) : null
  try {
    const built = buildRecipe(look, profile, defaultRecipeOptions)
    const notes = [built.profileMissing ? MISSING_PROFILE : null, built.tableUnsupported ? UNSUPPORTED_TABLE : null]
    return { recipe: built.recipe, notes: notes.filter((n): n is string => n !== null) }
  } catch {
    // decodeRgbTable throws on a corrupt table text.
    return { recipe: buildRecipe(look, null, defaultRecipeOptions).recipe, notes: [CORRUPT_TABLE] }
  }
}

interface Entry {
  updatedAt: string
  recipe: Promise<LookRecipe>
}

/**
 * get(null) is NO_LOOK. Keyed by look id and updatedAt; keeps the 64 most recently used. clear() after an import,
 * which can change profiles without touching the looks that name them.
 */
export function createLookRecipes(): { get(look: Look | null): Promise<LookRecipe>; clear(): void } {
  /** In order of use, the least recently used first. */
  const entries = new Map<string, Entry>()
  return {
    get(look) {
      if (!look) return Promise.resolve(NO_LOOK)
      const known = entries.get(look.id)
      entries.delete(look.id)
      if (known && known.updatedAt === look.updatedAt) {
        entries.set(look.id, known)
        return known.recipe
      }
      const entry: Entry = { updatedAt: look.updatedAt, recipe: recipeFor(look) }
      // A failed read is not kept, unless a newer entry has replaced this one meanwhile.
      entry.recipe.catch(() => {
        if (entries.get(look.id) === entry) entries.delete(look.id)
      })
      entries.set(look.id, entry)
      while (entries.size > CACHE_SIZE) entries.delete(entries.keys().next().value!)
      return entry.recipe
    },
    clear() {
      entries.clear()
    },
  }
}
