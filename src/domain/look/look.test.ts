import { describe, expect, it } from 'vitest'
import type { CrsFile } from '../crs/parseXmp'
import { groupLooks, isCorrection, lookFromPreset, mergeImport, parseCard, type Look } from './look'

function makeLook(over: Partial<Look> & { id: string }): Look {
  return {
    origin: 'imported',
    modifiedInApp: false,
    title: 'Titolo',
    year: 2000,
    cinematographer: '',
    director: '',
    description: '',
    profileUuid: null,
    profileName: '',
    profileAmount: 1,
    settings: { values: {}, flags: {}, curves: {} },
    importedAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  }
}

describe('parseCard', () => {
  it('splits year, title, cinematographer, director and free text', () => {
    expect(
      parseCard(
        '1972 · Titolo Finto',
        'Fotografia: Nome Uno · Regia: Nome Due · Profilo base: RNI Pellicola Finta. Testo libero.',
      ),
    ).toEqual({
      title: 'Titolo Finto',
      year: 1972,
      cinematographer: 'Nome Uno',
      director: 'Nome Due',
      description: 'Testo libero.',
    })
  })

  it('keeps the whole title after the first separator', () => {
    expect(parseCard('1979 · Titolo — Sottotitolo', '').title).toBe('Titolo — Sottotitolo')
    expect(parseCard('1979 · Titolo · Altro', '').title).toBe('Titolo · Altro')
  })

  it('gives year null and the whole name as title when there is no year', () => {
    const c = parseCard('Titolo Senza Anno', '')
    expect(c.year).toBeNull()
    expect(c.title).toBe('Titolo Senza Anno')
  })

  it('keeps a description that does not follow the pattern whole, with empty names', () => {
    const c = parseCard('1980 · Titolo', 'Una descrizione libera, senza schema.')
    expect(c.description).toBe('Una descrizione libera, senza schema.')
    expect(c.cinematographer).toBe('')
    expect(c.director).toBe('')
  })

  it('accepts a base profile with no trailing period', () => {
    const c = parseCard('1990 · T', 'Fotografia: A · Regia: B · Profilo base: RNI Finta')
    expect(c).toMatchObject({ cinematographer: 'A', director: 'B', description: '' })
  })

  it('does not end the base profile name at a dot inside it', () => {
    const c = parseCard('1990 · T', 'Fotografia: A · Regia: B · Profilo base: RNI Finta v2.1. Testo libero.')
    expect(c).toMatchObject({ cinematographer: 'A', director: 'B', description: 'Testo libero.' })
    const d = parseCard('1990 · T', 'Fotografia: A · Regia: B · Profilo base: RNI Finta v2.1')
    expect(d).toMatchObject({ cinematographer: 'A', director: 'B', description: '' })
  })

  it('accepts a card with no free text after the base profile', () => {
    const c = parseCard('1990 · T', 'Fotografia: A · Regia: B · Profilo base: RNI Finta.')
    expect(c).toMatchObject({ cinematographer: 'A', director: 'B', description: '' })
  })
})

describe('parseCard with "Emulsione:"', () => {
  it('reads the credits when the third label is "Emulsione:"', () => {
    expect(parseCard('1990 · T', 'Fotografia: Nome Uno · Regia: Nome Due · Emulsione: Pellicola Finta 200. Testo libero.')).toEqual({
      title: 'T',
      year: 1990,
      cinematographer: 'Nome Uno',
      director: 'Nome Due',
      description: 'Testo libero.',
    })
  })

  it('ends the emulsion name as it ends the base-profile name', () => {
    expect(parseCard('1990 · T', 'Fotografia: A · Regia: B · Emulsione: Finta v2.1').description).toBe('')
    expect(parseCard('1990 · T', 'Fotografia: A · Regia: B · Emulsione: Finta v2.1. Testo libero.').description).toBe('Testo libero.')
    expect(parseCard('1990 · T', 'Fotografia: A · Regia: B · Emulsione: Finta.').description).toBe('')
  })

  it('keeps the whole text as the description for another third label', () => {
    const text = 'Fotografia: A · Regia: B · Altro: Finta. Testo libero.'
    expect(parseCard('1990 · T', text)).toMatchObject({ cinematographer: '', director: '', description: text })
  })
})

describe('lookFromPreset', () => {
  const file: CrsFile = {
    presetType: 'Normal',
    uuid: 'AAAA-1111',
    name: '1972 · Titolo Finto',
    group: 'Gruppo',
    description: 'Fotografia: Nome Uno · Regia: Nome Due · Profilo base: RNI Pellicola Finta. Testo libero.',
    values: { Contrast2012: 12, Saturation: -5 },
    flags: { ConvertToGrayscale: false },
    curves: { master: [[0, 0], [128, 140], [255, 255]] },
    lookRef: { name: 'RNI Pellicola Finta', uuid: 'BBBB-2222', amount: 0.8 },
  }

  it('builds an imported, unmodified look from a preset', () => {
    const now = '2026-12-16T10:00:00.000Z'
    const look = lookFromPreset(file, now)
    expect(look).toEqual({
      id: 'AAAA-1111',
      origin: 'imported',
      modifiedInApp: false,
      title: 'Titolo Finto',
      year: 1972,
      cinematographer: 'Nome Uno',
      director: 'Nome Due',
      description: 'Testo libero.',
      group: file.group,
      profileUuid: 'BBBB-2222',
      profileName: 'RNI Pellicola Finta',
      profileAmount: 0.8,
      settings: { values: file.values, flags: file.flags, curves: file.curves },
      importedAt: now,
      updatedAt: now,
    })
  })

  it('leaves the profile empty when the preset has no film profile', () => {
    const look = lookFromPreset({ ...file, lookRef: undefined }, 'x')
    expect(look.profileUuid).toBeNull()
    expect(look.profileName).toBe('')
    expect(look.profileAmount).toBe(1)
  })

  it('does not share mutable state with the parsed file', () => {
    const look = lookFromPreset(file, 'x')
    look.settings.values.Contrast2012 = 99
    expect(file.values.Contrast2012).toBe(12)
  })

  it('rejects a preset without a UUID', () => {
    expect(() => lookFromPreset({ ...file, uuid: '' }, 'x')).toThrow(/UUID/)
  })
})

describe('mergeImport', () => {
  it('adds a look with a new id', () => {
    const r = mergeImport([makeLook({ id: 'a' })], [makeLook({ id: 'b' })])
    expect(r.looks.map((l) => l.id)).toEqual(['a', 'b'])
    expect(r).toMatchObject({ added: 1, refreshed: 0, kept: 0 })
  })

  it('replaces an unmodified imported look and counts it as refreshed', () => {
    const r = mergeImport([makeLook({ id: 'a', title: 'Vecchio' })], [makeLook({ id: 'a', title: 'Nuovo' })])
    expect(r.looks).toHaveLength(1)
    expect(r.looks[0].title).toBe('Nuovo')
    expect(r).toMatchObject({ added: 0, refreshed: 1, kept: 0 })
  })

  it('leaves a look modified in the app untouched and counts it as kept', () => {
    const r = mergeImport(
      [makeLook({ id: 'a', title: 'Mio', modifiedInApp: true })],
      [makeLook({ id: 'a', title: 'Nuovo' })],
    )
    expect(r.looks[0].title).toBe('Mio')
    expect(r).toMatchObject({ added: 0, refreshed: 0, kept: 1 })
  })

  it('never touches created looks', () => {
    const r = mergeImport(
      [makeLook({ id: 'a', origin: 'created', title: 'Creato' })],
      [makeLook({ id: 'a', title: 'Importato' })],
    )
    expect(r.looks).toHaveLength(1)
    expect(r.looks[0]).toMatchObject({ origin: 'created', title: 'Creato' })
    expect(r.added).toBe(0)
    expect(r.refreshed).toBe(0)
  })

  it('keeps the order of existing looks and appends new ones sorted by year then title', () => {
    const existing = [makeLook({ id: 'z', year: 2010 }), makeLook({ id: 'y', year: 1950 })]
    const incoming = [
      makeLook({ id: 'n1', year: 1990, title: 'B' }),
      makeLook({ id: 'n2', year: null, title: 'A' }),
      makeLook({ id: 'n3', year: 1990, title: 'A' }),
      makeLook({ id: 'y', year: 1950, title: 'Aggiornato' }),
      makeLook({ id: 'n4', year: 1980, title: 'Z' }),
    ]
    const r = mergeImport(existing, incoming)
    expect(r.looks.map((l) => l.id)).toEqual(['z', 'y', 'n4', 'n3', 'n1', 'n2'])
    expect(r).toMatchObject({ added: 4, refreshed: 1, kept: 0 })
  })

  it('does not mutate its inputs', () => {
    const existing = [makeLook({ id: 'a' })]
    mergeImport(existing, [makeLook({ id: 'a', title: 'Nuovo' }), makeLook({ id: 'b' })])
    expect(existing).toHaveLength(1)
    expect(existing[0].title).toBe('Titolo')
  })
})

describe('isCorrection', () => {
  it('is true for an imported look with no film profile and no year', () => {
    expect(isCorrection(makeLook({ id: 'a', year: null, profileUuid: null }))).toBe(true)
  })

  it('is false for a created look with no film profile and no year', () => {
    expect(isCorrection(makeLook({ id: 'a', origin: 'created', year: null, profileUuid: null }))).toBe(false)
  })
})

describe('mergeImport and importedOriginal', () => {
  it('keeps a look updated in the app together with its importedOriginal', () => {
    const { importedOriginal: _drop, ...original } = makeLook({ id: 'a', title: 'Originale' })
    const updated = makeLook({ id: 'a', title: 'Mio', modifiedInApp: true, importedOriginal: original })
    const r = mergeImport([updated], [makeLook({ id: 'a', title: 'Nuovo' })])
    expect(r.looks[0].title).toBe('Mio')
    expect(r.looks[0].importedOriginal?.title).toBe('Originale')
    expect(r.kept).toBe(1)
  })
})

describe('groupLooks', () => {
  const cinema = (id: string, title: string, year: number) => makeLook({ id, title, year, group: 'Cinema', profileUuid: 'p' })
  const film = (id: string, title: string) => makeLook({ id, title, year: null, group: 'Alfa pellicole', profileUuid: 'p' })

  it('leaves out corrections, which name no film profile', () => {
    const fade = makeLook({ id: 'x', title: 'Fade +1', year: null, group: 'Toolkit', profileUuid: null })
    expect(isCorrection(fade)).toBe(true)
    expect(isCorrection(makeLook({ id: 's', year: 1960, profileUuid: null }))).toBe(false) // a slider-only look
    expect(isCorrection(cinema('a', 'A', 1990))).toBe(false)
    expect(groupLooks([fade, cinema('a', 'A', 1990)])).toEqual([{ group: 'Cinema', looks: [cinema('a', 'A', 1990)] }])
  })

  it('puts groups of dated looks first, then the others by name, each sorted by year then title', () => {
    const groups = groupLooks([film('f2', 'Zeta'), cinema('b', 'B', 1999), film('f1', 'Beta'), cinema('a', 'A', 1972)])
    expect(groups.map((g) => g.group)).toEqual(['Cinema', 'Alfa pellicole'])
    expect(groups[0].looks.map((l) => l.id)).toEqual(['a', 'b'])
    expect(groups[1].looks.map((l) => l.id)).toEqual(['f1', 'f2'])
  })

  it('keeps looks stored without a group together', () => {
    const old = makeLook({ id: 'o', profileUuid: 'p' })
    expect(groupLooks([old])).toEqual([{ group: '', looks: [old] }])
  })
})
