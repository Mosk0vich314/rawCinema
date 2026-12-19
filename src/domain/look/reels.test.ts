import { describe, expect, it } from 'vitest'
import type { Look } from './look'
import { framesOf, frameOfLook, isReelGroup, OTHER_REEL, reelsOf, startReel } from './reels'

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

const correction = (id: string, group?: string) => makeLook({ id, year: null, title: id, group })

const library: Look[] = [
  makeLook({ id: 'plain', year: null, origin: 'created', title: 'Plain', profileUuid: 'P1' }),
  makeLook({ id: 'b-1', year: 1980, title: 'B', group: 'Gruppo datato' }),
  makeLook({ id: 'a-1', year: 1975, title: 'A', group: 'Gruppo datato' }),
  makeLook({ id: 'c-1', year: null, origin: 'created', title: 'C', group: 'Altro gruppo', profileUuid: 'P2' }),
  correction('fade', 'Altro gruppo'),
]

describe('reelsOf', () => {
  it('puts the dated group first and names the ungrouped one "Altri look"', () => {
    const reels = reelsOf(library)
    expect(reels.map((r) => r.name)).toEqual(['Gruppo datato', OTHER_REEL, 'Altro gruppo'])
    expect(OTHER_REEL).toBe('Altri look')
  })

  it('keeps the looks in groupLooks order and leaves corrections out', () => {
    const reels = reelsOf(library)
    expect(reels[0].looks.map((l) => l.id)).toEqual(['a-1', 'b-1'])
    expect(reels[1].looks.map((l) => l.id)).toEqual(['plain'])
    expect(reels[2].looks.map((l) => l.id)).toEqual(['c-1'])
  })

  it('gives no reels for a library of corrections only, or an empty one', () => {
    expect(reelsOf([correction('x'), correction('y', 'G')])).toEqual([])
    expect(reelsOf([])).toEqual([])
  })
})

describe('isReelGroup', () => {
  const undated = (id: string, over: Partial<Look> = {}) =>
    makeLook({ id, year: null, title: id, profileUuid: 'P1', group: 'Famiglia di prova', ...over })

  it('is false for imported looks with a film profile and no year', () => {
    expect(isReelGroup([undated('a'), undated('b')])).toBe(false)
  })

  it('is true when one look has a year', () => {
    expect(isReelGroup([undated('a'), undated('b', { year: 1990 })])).toBe(true)
  })

  it('is true when one look was created in the app, even with no year', () => {
    expect(isReelGroup([undated('a'), undated('b', { origin: 'created' })])).toBe(true)
  })

  it('counts an imported look by the year of its imported record, not by a year typed in the app', () => {
    const typed = undated('b', { year: 1990, modifiedInApp: true, importedOriginal: undated('b') })
    expect(isReelGroup([undated('a'), typed])).toBe(false)
    const cleared = undated('c', { year: null, modifiedInApp: true, importedOriginal: undated('c', { year: 1990 }) })
    expect(isReelGroup([undated('a'), cleared])).toBe(true)
  })

  it('counts a created look as before, whatever its year', () => {
    expect(isReelGroup([undated('a'), undated('b', { origin: 'created', year: 1990 })])).toBe(true)
  })
})

describe('reelsOf and shelf families', () => {
  const undated = (id: string, group: string) =>
    makeLook({ id, year: null, title: id, profileUuid: 'P1', group })

  it('leaves out a group of undated imported looks', () => {
    const looks = [undated('a', 'Famiglia di prova'), makeLook({ id: 'd', group: 'Gruppo datato' })]
    expect(reelsOf(looks).map((r) => r.name)).toEqual(['Gruppo datato'])
  })

  it('keeps a group with one dated look, or one created look', () => {
    const looks = [
      undated('a', 'Mista'),
      makeLook({ id: 'b', year: 1990, title: 'B', group: 'Mista', profileUuid: 'P1' }),
      undated('c', 'Creata'),
      makeLook({ id: 'd', origin: 'created', year: null, title: 'D', group: 'Creata' }),
    ]
    expect(reelsOf(looks).map((r) => r.name).sort()).toEqual(['Creata', 'Mista'])
  })

  it('gives startReel 0 for the name of a family that is not a reel', () => {
    const looks = [undated('a', 'Famiglia di prova'), makeLook({ id: 'd', group: 'Gruppo datato' })]
    expect(startReel(reelsOf(looks), 'Famiglia di prova')).toBe(0)
  })
})

describe('framesOf', () => {
  const reel = reelsOf(library)[0]

  it('starts with the original (null) and goes on with the reel looks', () => {
    const frames = framesOf(reel)
    expect(frames[0]).toBeNull()
    expect(frames.slice(1)).toEqual(reel.looks)
  })

  it('has the original only for a null reel', () => {
    expect(framesOf(null)).toEqual([null])
  })
})

describe('startReel', () => {
  const reels = reelsOf(library)

  it('finds the remembered reel by name', () => {
    expect(startReel(reels, 'Altro gruppo')).toBe(2)
    expect(startReel(reels, OTHER_REEL)).toBe(1)
  })

  it('falls back to the first reel when the name is unknown or missing', () => {
    expect(startReel(reels, 'missing')).toBe(0)
    expect(startReel(reels, null)).toBe(0)
  })

  it('is -1 when there is no reel', () => {
    expect(startReel([], null)).toBe(-1)
    expect(startReel([], 'Gruppo datato')).toBe(-1)
  })
})

describe('frameOfLook', () => {
  const reel = reelsOf(library)[0]

  it('is the index in framesOf, counting the original at 0', () => {
    expect(frameOfLook(reel, 'a-1')).toBe(1)
    expect(frameOfLook(reel, 'b-1')).toBe(2)
  })

  it('is 0 (the original) for a look that is not in the reel, a null id or a null reel', () => {
    expect(frameOfLook(reel, 'elsewhere')).toBe(0)
    expect(frameOfLook(reel, null)).toBe(0)
    expect(frameOfLook(null, 'a-1')).toBe(0)
  })
})
