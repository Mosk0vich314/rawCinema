import { groupLooks, type Look } from './look'

/** A preset group shown as a strip of frames in the projection room. */
export interface Reel {
  name: string
  looks: Look[]
}

/** The name of the reel that holds looks stored with no preset group. */
export const OTHER_REEL = 'Altri look'

/**
 * A group is a cinema reel when one of its looks carries a year (the user's cinema looks) or was created in the app.
 * An imported look counts by the year of its imported record, so a year typed onto a stock in the banco ("Aggiorna")
 * does not turn its family into a reel. Every other group of imported looks is a family of film stocks, shown on the
 * shelf (see shelf.ts).
 */
export const isReelGroup = (looks: Look[]): boolean =>
  looks.some((l) => l.origin === 'created' || (l.importedOriginal ?? l).year !== null)

/** groupLooks order, reel groups only; the group '' is named OTHER_REEL; corrections are left out; no empty reel. */
export function reelsOf(looks: Look[]): Reel[] {
  return groupLooks(looks)
    .filter((g) => g.looks.length > 0 && isReelGroup(g.looks))
    .map((g) => ({ name: g.group === '' ? OTHER_REEL : g.group, looks: g.looks }))
}

/** null is the frame "Originale", always first; a null reel has that frame only. */
export function framesOf(reel: Reel | null): (Look | null)[] {
  return [null, ...(reel?.looks ?? [])]
}

/** Index of the remembered reel by name, else 0; -1 when there is no reel. */
export function startReel(reels: Reel[], remembered: string | null): number {
  if (reels.length === 0) return -1
  const index = remembered === null ? -1 : reels.findIndex((r) => r.name === remembered)
  return index === -1 ? 0 : index
}

/** Index in framesOf(reel) of the look with this id, or 0 ("Originale") when it is not in the reel. */
export function frameOfLook(reel: Reel | null, lookId: string | null): number {
  if (!reel || lookId === null) return 0
  const index = reel.looks.findIndex((l) => l.id === lookId)
  return index === -1 ? 0 : index + 1
}
