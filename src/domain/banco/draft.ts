// A draft is the working copy of a look that the banco changes: the look's film, amount, sliders and curves plus its
// card text. Nothing here touches storage; saving turns a draft into a Look (asNewLook, asUpdate).

import { OWN_GROUP, type Look, type LookSettings } from '../look/look'
import { BANDS, GRADE_SHARED, GRADE_ZONES, bandControls, controlsOf, gradeControls, sectionOfKey, type SectionId } from './controls'

/** Draft key of the frame with no look. */
export const ORIGINALE = 'originale'

type Card = Draft['card']

export interface Draft {
  key: string
  profileUuid: string | null
  profileName: string
  profileAmount: number
  settings: LookSettings
  card: { title: string; year: number | null; cinematographer: string; director: string; description: string }
  updatedAt: string
}

const cloneSettings = (s: LookSettings): LookSettings => ({
  values: { ...s.values },
  flags: { ...s.flags },
  curves: structuredClone(s.curves),
})

const cardOf = (look: Look): Card => ({
  title: look.title,
  year: look.year,
  cinematographer: look.cinematographer,
  director: look.director,
  description: look.description,
})

const EMPTY_CARD: Card = { title: '', year: null, cinematographer: '', director: '', description: '' }

/** The working copy of a look, or a neutral one for the frame with no look. */
export function draftOf(look: Look | null, now: string): Draft {
  if (!look) {
    return {
      key: ORIGINALE,
      profileUuid: null,
      profileName: '',
      profileAmount: 1,
      settings: { values: {}, flags: {}, curves: {} },
      card: { ...EMPTY_CARD },
      updatedAt: now,
    }
  }
  return {
    key: look.id,
    profileUuid: look.profileUuid,
    profileName: look.profileName,
    profileAmount: look.profileAmount,
    settings: cloneSettings(look.settings),
    card: cardOf(look),
    updatedAt: now,
  }
}

export function editValue(d: Draft, key: string, value: number, now: string): Draft {
  return { ...d, settings: { ...d.settings, values: { ...d.settings.values, [key]: value } }, updatedAt: now }
}

export function editFlag(d: Draft, key: string, value: boolean, now: string): Draft {
  return { ...d, settings: { ...d.settings, flags: { ...d.settings.flags, [key]: value } }, updatedAt: now }
}

export function editFilm(d: Draft, film: { uuid: string; name: string } | null, amount: number, now: string): Draft {
  return { ...d, profileUuid: film?.uuid ?? null, profileName: film?.name ?? '', profileAmount: amount, updatedAt: now }
}

/** The draft as a Look, for buildRecipe: the id is the draft key, everything else comes from the draft. */
export function lookOfDraft(d: Draft, base: Look | null): Look {
  return {
    ...d.card,
    id: d.key,
    origin: base?.origin ?? 'created',
    modifiedInApp: base?.modifiedInApp ?? false,
    group: base?.group,
    profileUuid: d.profileUuid,
    profileName: d.profileName,
    profileAmount: d.profileAmount,
    settings: cloneSettings(d.settings),
    importedAt: base?.importedAt ?? d.updatedAt,
    updatedAt: d.updatedAt,
  }
}

// The value a slider has when the look does not mention it: the catalogue's neutral (Adobe's default).
const NEUTRAL: Map<string, number> = new Map()
for (const section of ['luce', 'colore', 'curve', 'effetti'] as const) {
  for (const g of controlsOf(section)) for (const c of g.controls) NEUTRAL.set(c.key, c.neutral)
}
for (const b of BANDS) for (const c of bandControls(b.id)) NEUTRAL.set(c.key, c.neutral)
for (const z of GRADE_ZONES) for (const c of gradeControls(z.id)) NEUTRAL.set(c.key, c.neutral)
for (const c of GRADE_SHARED) NEUTRAL.set(c.key, c.neutral)

const EMPTY: LookSettings = { values: {}, flags: {}, curves: {} }

/** The keys whose effective value differs between the draft and the base (a missing key counts as neutral). */
function differingKeys(d: Draft, base: Look | null): string[] {
  const a = d.settings
  const b = base?.settings ?? EMPTY
  const keys: string[] = []
  for (const k of new Set([...Object.keys(a.values), ...Object.keys(b.values)])) {
    const neutral = NEUTRAL.get(k) ?? 0
    if ((a.values[k] ?? neutral) !== (b.values[k] ?? neutral)) keys.push(k)
  }
  for (const k of new Set([...Object.keys(a.flags), ...Object.keys(b.flags)])) {
    if ((a.flags[k] ?? false) !== (b.flags[k] ?? false)) keys.push(k)
  }
  return keys
}

const curvesDiffer = (d: Draft, base: Look | null): boolean =>
  JSON.stringify(d.settings.curves) !== JSON.stringify(base?.settings.curves ?? {})

const filmDiffers = (d: Draft, base: Look | null): boolean =>
  d.profileUuid !== (base?.profileUuid ?? null) || d.profileAmount !== (base?.profileAmount ?? 1)

/** Whether the draft differs from the base in settings, film or amount (the card text does not count). */
export function isChanged(d: Draft, base: Look | null): boolean {
  return filmDiffers(d, base) || curvesDiffer(d, base) || differingKeys(d, base).length > 0
}

/** Whether the draft's card text differs from the base's (from an empty card for the frame with no look). */
export function cardDiffers(d: Draft, base: Look | null): boolean {
  const saved = base ? cardOf(base) : EMPTY_CARD
  return (Object.keys(saved) as (keyof Card)[]).some((k) => d.card[k] !== saved[k])
}

/** The sections of the banco that hold a change, for the dots on their tabs. */
export function changedSections(d: Draft, base: Look | null): Set<SectionId> {
  const sections = new Set<SectionId>()
  if (filmDiffers(d, base)) sections.add('pellicola')
  if (curvesDiffer(d, base)) sections.add('curve')
  for (const k of differingKeys(d, base)) {
    try {
      sections.add(sectionOfKey(k))
    } catch {
      // a setting the banco has no control for cannot be edited there, so it names no section
    }
  }
  return sections
}

/** What a double tap on a slider returns to: the saved value, or the neutral when the look does not mention it. */
export function savedValue(base: Look | null, key: string, neutral: number): number {
  return base?.settings.values[key] ?? neutral
}

const fromDraft = (d: Draft) => ({
  ...d.card,
  profileUuid: d.profileUuid,
  profileName: d.profileName,
  profileAmount: d.profileAmount,
  settings: cloneSettings(d.settings),
})

/** A new look of the user's: it joins the given group, by default the group of the look it started from, or "I miei look". */
export function asNewLook(d: Draft, base: Look | null, id: string, now: string, group: string = base?.group ?? OWN_GROUP): Look {
  return {
    ...fromDraft(d),
    id,
    origin: 'created',
    modifiedInApp: false,
    group,
    importedAt: now,
    updatedAt: now,
  }
}

/** The base look with the draft's changes; an imported look keeps its first record so the change can be undone. */
export function asUpdate(d: Draft, base: Look, now: string): Look {
  const { importedOriginal, ...plain } = base
  const original = base.origin === 'imported' ? (importedOriginal ?? structuredClone(plain)) : undefined
  return {
    ...plain,
    ...fromDraft(d),
    modifiedInApp: true,
    updatedAt: now,
    ...(original ? { importedOriginal: original } : {}),
  }
}

/** Puts an updated imported look back to the record it was imported as. */
export function restoreOriginal(look: Look, now: string): Look {
  if (!look.importedOriginal) throw new Error('look has no imported original to restore')
  const original = structuredClone(look.importedOriginal)
  return { ...original, modifiedInApp: false, updatedAt: now }
}
