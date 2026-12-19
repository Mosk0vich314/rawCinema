import { describe, expect, it } from 'vitest'
import { isCorrection, type Look } from './look'
import { OTHER_REEL, reelsOf } from './reels'
import { familyName, shelfOf, spineColor, spineHue } from './shelf'

function makeLook(over: Partial<Look> & { id: string }): Look {
  return {
    origin: 'imported',
    modifiedInApp: false,
    title: over.id,
    year: null,
    cinematographer: '',
    director: '',
    description: '',
    profileUuid: 'P1',
    profileName: 'Pellicola di prova',
    profileAmount: 1,
    settings: { values: {}, flags: {}, curves: {} },
    importedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  }
}

const correction = (id: string, group?: string) => makeLook({ id, profileUuid: null, group })

const mixed: Look[] = [
  makeLook({ id: 'f-b', title: 'Mistral 400', group: 'Famiglia B' }),
  makeLook({ id: 'f-a2', title: 'Zefiro 800', group: 'Famiglia A' }),
  makeLook({ id: 'f-a1', title: 'Aurora 200', group: 'Famiglia A' }),
  makeLook({ id: 'loose', title: 'Brezza 100' }),
  makeLook({ id: 'empty-group', title: 'Calima 50', group: '' }),
  makeLook({ id: 'r-1', title: 'Film datato', year: 1980, group: 'Rullo datato' }),
  makeLook({ id: 'r-2', title: 'Film creato', origin: 'created', group: 'Rullo creato' }),
  correction('fade', 'Famiglia A'),
  correction('fade-2'),
]

describe('shelfOf', () => {
  it('makes a family of each group with no dated and no created look', () => {
    expect(shelfOf(mixed).map((f) => f.name)).toEqual([OTHER_REEL, 'Famiglia A', 'Famiglia B'])
  })

  it('sorts families by name and looks by title', () => {
    const families = shelfOf(mixed)
    expect(families.find((f) => f.name === 'Famiglia A')!.looks.map((l) => l.title)).toEqual(['Aurora 200', 'Zefiro 800'])
  })

  it('sorts titles and family names with their numbers in numeric order', () => {
    const looks = [
      makeLook({ id: 'n1', title: 'Aurora 200', group: 'Famiglia 10' }),
      makeLook({ id: 'n2', title: 'Aurora 50', group: 'Famiglia 10' }),
      makeLook({ id: 'n3', title: 'Aurora 1000', group: 'Famiglia 10' }),
      makeLook({ id: 'n4', title: 'Brezza 9', group: 'Famiglia 9' }),
    ]
    const families = shelfOf(looks)
    expect(families.map((f) => f.name)).toEqual(['Famiglia 9', 'Famiglia 10'])
    expect(families[1].looks.map((l) => l.title)).toEqual(['Aurora 50', 'Aurora 200', 'Aurora 1000'])
  })

  it('names the group of undated looks with no group OTHER_REEL', () => {
    const other = shelfOf(mixed).find((f) => f.name === OTHER_REEL)!
    expect(other.looks.map((l) => l.title)).toEqual(['Brezza 100', 'Calima 50'])
  })

  it('leaves corrections out', () => {
    const ids = shelfOf(mixed).flatMap((f) => f.looks.map((l) => l.id))
    expect(ids).not.toContain('fade')
    expect(ids).not.toContain('fade-2')
  })

  it('shows every look that is not a correction exactly once, as a reel frame or on the shelf', () => {
    const shown = [...reelsOf(mixed).flatMap((r) => r.looks), ...shelfOf(mixed).flatMap((f) => f.looks)].map((l) => l.id)
    const expected = mixed.filter((l) => !isCorrection(l)).map((l) => l.id)
    expect([...shown].sort()).toEqual([...expected].sort())
    expect(new Set(shown).size).toBe(shown.length)
  })

  it('keeps on the shelf a family whose stock got a year typed in the app', () => {
    const aurora = makeLook({ id: 'f-a1', title: 'Aurora 200', group: 'Famiglia A' })
    const updated = { ...aurora, year: 1990, modifiedInApp: true, importedOriginal: aurora }
    const looks = [updated, makeLook({ id: 'f-a2', title: 'Zefiro 800', group: 'Famiglia A' })]
    expect(shelfOf(looks).map((f) => f.name)).toEqual(['Famiglia A'])
    expect(shelfOf(looks)[0].looks.map((l) => l.id)).toEqual(['f-a1', 'f-a2'])
    expect(reelsOf(looks)).toEqual([])
  })

  it('gives no families for an empty library', () => {
    expect(shelfOf([])).toEqual([])
  })
})

describe('familyName', () => {
  it('is the group, or OTHER_REEL when absent or empty', () => {
    expect(familyName(makeLook({ id: 'a', group: 'Famiglia A' }))).toBe('Famiglia A')
    expect(familyName(makeLook({ id: 'b' }))).toBe(OTHER_REEL)
    expect(familyName(makeLook({ id: 'c', group: '' }))).toBe(OTHER_REEL)
  })
})

describe('spineHue', () => {
  it('is the same integer for the same name', () => {
    expect(spineHue('Famiglia A')).toBe(spineHue('Famiglia A'))
  })

  it('is an integer in 0..359 for the empty name and for non-ASCII names', () => {
    for (const name of ['', 'Pellicola è più dolce ☕ 日本語', 'Famiglia A']) {
      const hue = spineHue(name)
      expect(Number.isInteger(hue)).toBe(true)
      expect(hue).toBeGreaterThanOrEqual(0)
      expect(hue).toBeLessThan(360)
    }
  })

  it('differs for two different names', () => {
    expect(spineHue('Famiglia A')).not.toBe(spineHue('Famiglia B'))
  })
})

describe('spineColor', () => {
  it('is an hsl colour of the name\'s hue, the same for the same name', () => {
    expect(spineColor('Famiglia A')).toBe(`hsl(${spineHue('Famiglia A')} 42% 46%)`)
    expect(spineColor('Famiglia A')).toBe(spineColor('Famiglia A'))
    expect(spineColor('Famiglia A')).not.toBe(spineColor('Famiglia B'))
  })
})
