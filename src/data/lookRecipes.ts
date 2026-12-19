// The render recipe of a look with its stored film profile, and the notes the user should see about it. Building one
// reads the profile from IndexedDB and decodes its colour table, so recipes are kept for the looks used most recently.

import type { Look } from '../domain/look/look'
import type { RgbTable } from '../domain/crs/rgbTable'
import { buildRecipe, defaultRecipeOptions } from '../domain/recipe/buildRecipe'
import type { RenderRecipe } from '../domain/recipe/layer'
import { db, type StoredProfile } from './db'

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
  return recipeWith(look, profile, defaultRecipeOptions)
}

function recipeWith(look: Look, profile: StoredProfile | null, options: typeof defaultRecipeOptions): LookRecipe {
  try {
    const built = buildRecipe(look, profile, options)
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

/**
 * Recipes for the drafts of the banco, which change on every slider move: the film profile is read from the store
 * once per uuid and its table is decoded once, so only the look layer is built again. get() takes lookOfDraft(...).
 * forget() after an import, which can change profiles.
 */
export function createDraftRecipes(): { get(look: Look): Promise<LookRecipe>; forget(): void } {
  const profiles = new Map<string, Promise<StoredProfile | null>>()
  const tables = new Map<string, RgbTable>()
  return {
    async get(look) {
      let profile: StoredProfile | null = null
      if (look.profileUuid) {
        const uuid = look.profileUuid
        let read = profiles.get(uuid)
        if (!read) {
          read = db.getProfile(uuid).then((p) => p ?? null)
          profiles.set(uuid, read)
          // A failed read is not kept, unless forget() or a newer read has replaced this one meanwhile.
          const failed = read
          read.catch(() => {
            if (profiles.get(uuid) === failed) profiles.delete(uuid)
          })
        }
        profile = await read
      }
      return recipeWith(look, profile, { ...defaultRecipeOptions, tables })
    },
    forget() {
      profiles.clear()
      tables.clear()
    },
  }
}
