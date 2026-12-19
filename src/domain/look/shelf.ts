import { groupLooks, type Look } from './look'
import { isReelGroup, OTHER_REEL } from './reels'

/** A group of imported film-stock looks that is not a cinema reel: one row of the shelf. */
export interface Family {
  name: string
  looks: Look[]
}

/** Text order with the numbers in it compared as numbers. */
const byNumber = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true })

/** The family a look belongs to: its preset group, or OTHER_REEL when it has none. */
export const familyName = (look: Look): string => (look.group ? look.group : OTHER_REEL)

/**
 * The groups that are not reels (see isReelGroup), corrections left out: families by name, looks by title, both with
 * numeric collation ("Aurora 50" before "Aurora 200"), the group '' named OTHER_REEL.
 */
export function shelfOf(looks: Look[]): Family[] {
  return groupLooks(looks)
    .filter((g) => g.looks.length > 0 && !isReelGroup(g.looks))
    .map((g) => ({
      name: g.group === '' ? OTHER_REEL : g.group,
      looks: [...g.looks].sort((a, b) => byNumber(a.title, b.title)),
    }))
    .sort((a, b) => byNumber(a.name, b.name))
}

/** The colour of a family's spine, from its stable hue: the only saturated colour on the shelf. */
export const spineColor = (name: string): string => `hsl(${spineHue(name)} 42% 46%)`

/** A stable hue (0..359) for a family's spine: FNV-1a, 32 bit, over the UTF-16 code units of the name. */
export function spineHue(name: string): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < name.length; i++) {
    hash ^= name.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0) % 360
}
