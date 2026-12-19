import type { CrsFile } from '../crs/parseXmp'

export interface LookSettings {
  values: Record<string, number>
  flags: Record<string, boolean>
  curves: CrsFile['curves']
}

export interface Look {
  /** The preset's crs:UUID for imported looks, crypto.randomUUID() for created ones. */
  id: string
  origin: 'imported' | 'created'
  modifiedInApp: boolean
  title: string
  year: number | null
  cinematographer: string
  director: string
  description: string
  /** The preset group the look came with; absent on looks stored before groups were kept (re-import fills it). */
  group?: string
  profileUuid: string | null
  profileName: string
  profileAmount: number
  settings: LookSettings
  /** ISO dates. */
  importedAt: string
  updatedAt: string
  /** The imported record as it was before the first change made in the app, kept so the change can be undone. */
  importedOriginal?: Omit<Look, 'importedOriginal'>
}

/** The group a look saved from the banco goes to when it does not come from an existing look. */
export const OWN_GROUP = 'I miei look'

type Card = Pick<Look, 'title' | 'year' | 'cinematographer' | 'director' | 'description'>

const YEAR_TITLE = /^(\d{4}) · (.+)$/s
// "Fotografia: A · Regia: B · Profilo base: C. free text", the third label also "Emulsione:"; the name after it ends
// at a period followed by whitespace or at the end of the string (names may contain dots such as "v2.1"), and the free
// text is optional.
const CREDITS = /^Fotografia:\s*(.*?)\s*·\s*Regia:\s*(.*?)\s*·\s*(?:Profilo base|Emulsione):\s*.*?(?:\.(?:\s+(.*))?)?$/s

/**
 * Reads the card text the presets carry in their name and description. Looks already stored keep the card read when
 * they were imported (a credits line with "Emulsione:" stayed whole in the description) until the presets are
 * imported again.
 */
export function parseCard(name: string, description: string): Card {
  const nameMatch = YEAR_TITLE.exec(name)
  const year = nameMatch ? Number(nameMatch[1]) : null
  const title = nameMatch ? nameMatch[2] : name

  const credits = CREDITS.exec(description)
  if (!credits) return { title, year, cinematographer: '', director: '', description }
  return {
    title,
    year,
    cinematographer: credits[1],
    director: credits[2],
    description: credits[3] ?? '',
  }
}

export function lookFromPreset(file: CrsFile, now: string): Look {
  if (!file.uuid) throw new Error('preset has no UUID')
  return {
    id: file.uuid,
    origin: 'imported',
    modifiedInApp: false,
    ...parseCard(file.name, file.description),
    group: file.group,
    profileUuid: file.lookRef?.uuid || null,
    profileName: file.lookRef?.name ?? '',
    profileAmount: file.lookRef?.amount ?? 1,
    settings: {
      values: { ...file.values },
      flags: { ...file.flags },
      curves: structuredClone(file.curves),
    },
    importedAt: now,
    updatedAt: now,
  }
}

/**
 * A preset that names no film profile and carries no year is a correction (RNI's toolkit: "Fade +1", "Analog
 * Softness +1" and the like): a few sliders meant to be added to a photo that already has a look, not a look of its
 * own. A slider-only look of the user's, named "YYYY · Title" like the others, stays a look. A look created in the
 * app is always a look, whatever it carries.
 */
export const isCorrection = (look: Look): boolean =>
  look.origin === 'imported' && look.profileUuid === null && look.year === null

/**
 * The looks for the look menu, by preset group, corrections left out. Groups whose looks carry a year (the user's
 * cinema looks) come first, then the others by name; inside a group looks go by year, then title.
 */
export function groupLooks(looks: Look[]): { group: string; looks: Look[] }[] {
  const groups = new Map<string, Look[]>()
  for (const look of looks) {
    if (isCorrection(look)) continue
    const group = look.group ?? ''
    groups.set(group, [...(groups.get(group) ?? []), look])
  }
  const dated = (list: Look[]) => list.some((l) => l.year !== null)
  return [...groups.entries()]
    .map(([group, list]) => ({ group, looks: [...list].sort(byYearThenTitle) }))
    .sort((a, b) => Number(dated(b.looks)) - Number(dated(a.looks)) || a.group.localeCompare(b.group))
}

/** Order of looks on screen: by year (looks without one last), then by title. */
export function byYearThenTitle(a: Look, b: Look): number {
  if (a.year !== b.year) {
    if (a.year === null) return 1
    if (b.year === null) return -1
    return a.year - b.year
  }
  return a.title.localeCompare(b.title)
}

/**
 * Re-import rule: unmodified imported looks are refreshed from the incoming copy, looks edited in the app and
 * created looks are never touched, unknown ids are appended (sorted by year, then title).
 */
export function mergeImport(
  existing: Look[],
  incoming: Look[],
): { looks: Look[]; added: number; refreshed: number; kept: number } {
  const byId = new Map(existing.map((l) => [l.id, l]))
  const replacements = new Map<string, Look>()
  const fresh = new Map<string, Look>()
  let refreshed = 0
  let kept = 0

  for (const look of incoming) {
    const current = byId.get(look.id)
    if (!current) {
      fresh.set(look.id, look)
    } else if (current.origin === 'imported' && !current.modifiedInApp) {
      if (!replacements.has(look.id)) refreshed++
      replacements.set(look.id, look)
    } else if (current.origin === 'imported') {
      kept++
    }
  }

  const appended = [...fresh.values()].sort(byYearThenTitle)
  return {
    looks: [...existing.map((l) => replacements.get(l.id) ?? l), ...appended],
    added: appended.length,
    refreshed,
    kept,
  }
}
