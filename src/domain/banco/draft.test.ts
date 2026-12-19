import { describe, expect, it } from 'vitest'
import { OWN_GROUP, type Look } from '../look/look'
import {
  ORIGINALE, asNewLook, asUpdate, cardDiffers, changedSections, draftOf, editFilm, editFlag, editValue, isChanged, lookOfDraft,
  restoreOriginal, savedValue,
} from './draft'

const T0 = '2026-01-01T00:00:00.000Z'
const T1 = '2026-02-01T00:00:00.000Z'
const T2 = '2026-03-01T00:00:00.000Z'

function makeLook(over: Partial<Look> = {}): Look {
  return {
    id: 'look-1',
    origin: 'imported',
    modifiedInApp: false,
    title: 'Titolo',
    year: 1990,
    cinematographer: 'A',
    director: 'B',
    description: 'Testo',
    group: 'G',
    profileUuid: 'film-1',
    profileName: 'Pellicola',
    profileAmount: 0.8,
    settings: {
      values: { Exposure2012: 0.5, Contrast2012: 10 },
      flags: { ConvertToGrayscale: false },
      curves: { master: [[0, 0], [128, 140], [255, 255]] },
    },
    importedAt: T0,
    updatedAt: T0,
    ...over,
  }
}

describe('draftOf', () => {
  it('is neutral for no look and keyed by ORIGINALE', () => {
    const d = draftOf(null, T0)
    expect(d.key).toBe(ORIGINALE)
    expect(d.profileUuid).toBeNull()
    expect(d.profileName).toBe('')
    expect(d.profileAmount).toBe(1)
    expect(d.settings).toEqual({ values: {}, flags: {}, curves: {} })
    expect(d.card).toEqual({ title: '', year: null, cinematographer: '', director: '', description: '' })
    expect(d.updatedAt).toBe(T0)
  })

  it('copies a look and deep-copies its curves', () => {
    const base = makeLook()
    const d = draftOf(base, T1)
    expect(d.key).toBe('look-1')
    expect(d.profileUuid).toBe('film-1')
    expect(d.card).toEqual({ title: 'Titolo', year: 1990, cinematographer: 'A', director: 'B', description: 'Testo' })
    d.settings.curves.master![1][1] = 99
    d.settings.values.Exposure2012 = 3
    expect(base.settings.curves.master![1][1]).toBe(140)
    expect(base.settings.values.Exposure2012).toBe(0.5)
  })
})

describe('edits', () => {
  it('are immutable and stamp updatedAt', () => {
    const d = draftOf(makeLook(), T0)
    const e = editValue(d, 'Contrast2012', 20, T1)
    expect(d.settings.values.Contrast2012).toBe(10)
    expect(e.settings.values.Contrast2012).toBe(20)
    expect(e.updatedAt).toBe(T1)
    const f = editFlag(e, 'ConvertToGrayscale', true, T2)
    expect(e.settings.flags.ConvertToGrayscale).toBe(false)
    expect(f.settings.flags.ConvertToGrayscale).toBe(true)
    const g = editFilm(f, { uuid: 'film-2', name: 'Altra' }, 0.5, T2)
    expect(f.profileUuid).toBe('film-1')
    expect(g).toMatchObject({ profileUuid: 'film-2', profileName: 'Altra', profileAmount: 0.5 })
    const h = editFilm(g, null, 1, T2)
    expect(h).toMatchObject({ profileUuid: null, profileName: '', profileAmount: 1 })
  })
})

describe('isChanged', () => {
  it('is false right after draftOf, true after an edit, false again when set back', () => {
    const base = makeLook()
    const d = draftOf(base, T0)
    expect(isChanged(d, base)).toBe(false)
    const e = editValue(d, 'Contrast2012', 20, T1)
    expect(isChanged(e, base)).toBe(true)
    expect(isChanged(editValue(e, 'Contrast2012', 10, T2), base)).toBe(false)
  })

  it('treats a value set to the neutral as unchanged when the base lacks the key', () => {
    const d = draftOf(null, T0)
    expect(isChanged(d, null)).toBe(false)
    const e = editValue(d, 'Contrast2012', 5, T1)
    expect(isChanged(e, null)).toBe(true)
    expect(isChanged(editValue(e, 'Contrast2012', 0, T2), null)).toBe(false)
  })

  it('sees film and amount changes but not card changes', () => {
    const base = makeLook()
    const d = draftOf(base, T0)
    expect(isChanged(editFilm(d, { uuid: 'film-1', name: 'Pellicola' }, 0.5, T1), base)).toBe(true)
    expect(isChanged(editFilm(d, null, 1, T1), base)).toBe(true)
    expect(isChanged({ ...d, card: { ...d.card, title: 'Altro' } }, base)).toBe(false)
  })
})

describe('cardDiffers', () => {
  it('is false right after draftOf and true once a card field differs from the base', () => {
    const base = makeLook()
    const d = draftOf(base, T0)
    expect(cardDiffers(d, base)).toBe(false)
    expect(cardDiffers({ ...d, card: { ...d.card, title: 'Altro' } }, base)).toBe(true)
    expect(cardDiffers({ ...d, card: { ...d.card, year: null } }, base)).toBe(true)
    expect(cardDiffers({ ...d, card: { ...d.card, description: '' } }, base)).toBe(true)
    expect(cardDiffers(editValue(d, 'Contrast2012', 20, T1), base)).toBe(false)
  })

  it('compares the card of the frame with no look with an empty card', () => {
    const d = draftOf(null, T0)
    expect(cardDiffers(d, null)).toBe(false)
    expect(cardDiffers({ ...d, card: { ...d.card, director: 'C' } }, null)).toBe(true)
  })
})

describe('changedSections', () => {
  it('names the sections of changed keys, the film and the curves', () => {
    const base = makeLook()
    const d = draftOf(base, T0)
    expect(changedSections(d, base).size).toBe(0)
    expect([...changedSections(editValue(d, 'SaturationAdjustmentOrange', 10, T1), base)]).toEqual(['bande'])
    expect([...changedSections(editValue(d, 'Exposure2012', 1, T1), base)]).toEqual(['luce'])
    expect([...changedSections(editFilm(d, { uuid: 'x', name: 'x' }, 0.8, T1), base)]).toEqual(['pellicola'])
    expect([...changedSections(editFilm(d, { uuid: 'film-1', name: 'Pellicola' }, 0.4, T1), base)]).toEqual(['pellicola'])
    expect([...changedSections(editFlag(d, 'ConvertToGrayscale', true, T1), base)]).toEqual(['colore'])
    const curved = { ...d, settings: { ...d.settings, curves: { master: [[0, 0], [255, 255]] as [number, number][] } } }
    expect([...changedSections(curved, base)]).toEqual(['curve'])
  })
})

describe('savedValue', () => {
  it('returns the base value, or the neutral when the base lacks it or is null', () => {
    const base = makeLook()
    expect(savedValue(base, 'Contrast2012', 0)).toBe(10)
    expect(savedValue(base, 'Shadows2012', 0)).toBe(0)
    expect(savedValue(null, 'GrainSize', 25)).toBe(25)
  })
})

describe('lookOfDraft', () => {
  it('builds a look for buildRecipe with the draft key as id', () => {
    const base = makeLook()
    const d = editValue(draftOf(base, T0), 'Contrast2012', 20, T1)
    const look = lookOfDraft(d, base)
    expect(look.id).toBe('look-1')
    expect(look.settings.values.Contrast2012).toBe(20)
    expect(look.profileUuid).toBe('film-1')
    expect(lookOfDraft(draftOf(null, T0), null).id).toBe(ORIGINALE)
  })
})

describe('asNewLook', () => {
  it('keeps the group of the base, falls back to OWN_GROUP, and carries the card', () => {
    const base = makeLook()
    const d = { ...draftOf(base, T0), card: { title: 'Nuovo', year: null, cinematographer: 'C', director: 'D', description: 'E' } }
    const a = asNewLook(d, base, 'new-1', T1)
    expect(a).toMatchObject({
      id: 'new-1', origin: 'created', group: 'G', title: 'Nuovo', year: null, cinematographer: 'C', director: 'D',
      description: 'E', modifiedInApp: false, importedAt: T1, updatedAt: T1,
    })
    expect(a.importedOriginal).toBeUndefined()
    expect(asNewLook(draftOf(null, T0), null, 'new-2', T1).group).toBe(OWN_GROUP)
  })

  it('takes the group from the fifth argument when given', () => {
    const base = makeLook({ group: 'Altro gruppo' })
    expect(asNewLook(draftOf(base, T0), base, 'new-3', T1, OWN_GROUP).group).toBe(OWN_GROUP)
    expect(asNewLook(draftOf(base, T0), base, 'new-4', T1).group).toBe('Altro gruppo')
  })

  it('does not share curves with the draft', () => {
    const base = makeLook()
    const d = draftOf(base, T0)
    const a = asNewLook(d, base, 'n', T1)
    d.settings.curves.master![0][1] = 50
    expect(a.settings.curves.master![0][1]).toBe(0)
  })
})

describe('asUpdate and restoreOriginal', () => {
  it('keeps the first importedOriginal across updates', () => {
    const base = makeLook()
    const first = asUpdate(editValue(draftOf(base, T0), 'Contrast2012', 20, T1), base, T1)
    expect(first.modifiedInApp).toBe(true)
    expect(first.updatedAt).toBe(T1)
    expect(first.importedOriginal?.settings.values.Contrast2012).toBe(10)
    expect(first.importedOriginal).not.toHaveProperty('importedOriginal')
    const second = asUpdate(editValue(draftOf(first, T1), 'Contrast2012', 30, T2), first, T2)
    expect(second.settings.values.Contrast2012).toBe(30)
    expect(second.importedOriginal).toEqual(first.importedOriginal)
    expect(second.importedOriginal?.settings.values.Contrast2012).toBe(10)
  })

  it('does not keep an original for a created look', () => {
    const base = makeLook({ origin: 'created' })
    const u = asUpdate(draftOf(base, T0), base, T1)
    expect(u.importedOriginal).toBeUndefined()
    expect(u.modifiedInApp).toBe(true)
  })

  it('does not alias the base when keeping the original', () => {
    const base = makeLook()
    const u = asUpdate(draftOf(base, T0), base, T1)
    base.settings.curves.master![1][1] = 1
    expect(u.importedOriginal?.settings.curves.master![1][1]).toBe(140)
  })

  it('restores the imported record without the marker or the copy', () => {
    const base = makeLook()
    const updated = asUpdate(editValue(draftOf(base, T0), 'Contrast2012', 20, T1), base, T1)
    const back = restoreOriginal(updated, T2)
    expect(back.modifiedInApp).toBe(false)
    expect(back).not.toHaveProperty('importedOriginal')
    expect(back.settings).toEqual(base.settings)
    expect(back.title).toBe('Titolo')
    expect(back.id).toBe('look-1')
    expect(back.origin).toBe('imported')
  })

  it('throws when there is no importedOriginal', () => {
    expect(() => restoreOriginal(makeLook(), T1)).toThrow()
  })
})
