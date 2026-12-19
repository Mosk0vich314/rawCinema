import { openDB } from 'idb'
import { beforeEach, describe, expect, it } from 'vitest'
import { waitFor } from '@testing-library/react'
import { db } from './db'
import type { StoredCamera, StoredProfile } from './db'
import { resetDb } from './db.testutil'
import type { Look } from '../domain/look/look'
import type { Draft } from '../domain/banco/draft'

const profile = (uuid: string, over: Partial<StoredProfile> = {}): StoredProfile => ({
  uuid,
  name: `Pellicola ${uuid}`,
  group: 'Gruppo',
  settings: { values: { Saturation: -10 }, flags: { ConvertToGrayscale: false }, curves: {} },
  tableEncoded: 'abc',
  ...over,
})

const look = (id: string, over: Partial<Look> = {}): Look => ({
  id,
  origin: 'imported',
  modifiedInApp: false,
  title: 'Titolo',
  year: 1972,
  cinematographer: 'A',
  director: 'B',
  description: '',
  profileUuid: 'P1',
  profileName: 'Pellicola',
  profileAmount: 1,
  settings: { values: { Contrast2012: 12 }, flags: {}, curves: { master: [[0, 2], [255, 251]] } },
  importedAt: '2026-12-16T10:00:00.000Z',
  updatedAt: '2026-12-16T10:00:00.000Z',
  ...over,
})

const draft = (key: string, over: Partial<Draft> = {}): Draft => ({
  key,
  profileUuid: 'P1',
  profileName: 'Pellicola',
  profileAmount: 0.8,
  settings: { values: { Contrast2012: 12 }, flags: { ConvertToGrayscale: false }, curves: { master: [[0, 2], [255, 251]] } },
  card: { title: 'Bozza', year: null, cinematographer: '', director: '', description: '' },
  updatedAt: '2026-12-19T10:00:00.000Z',
  ...over,
})

beforeEach(resetDb)

describe('db', () => {
  it('creates the rawcinema database, version 2, with the four stores and their keys', async () => {
    await db.listProfiles() // opens the database
    const raw = await openDB('rawcinema')
    try {
      expect(raw.version).toBe(2)
      expect(Array.from(raw.objectStoreNames).sort()).toEqual(['cameras', 'drafts', 'looks', 'profiles'])
      const keyPath = (store: 'profiles' | 'looks' | 'cameras' | 'drafts') => raw.transaction(store).store.keyPath
      expect(keyPath('profiles')).toBe('uuid')
      expect(keyPath('looks')).toBe('id')
      expect(keyPath('cameras')).toBe('model')
      expect(keyPath('drafts')).toBe('key')
    } finally {
      raw.close()
    }
  })

  it('round-trips profiles and lists them without their settings', async () => {
    await db.putProfiles([profile('A'), profile('B', { tableEncoded: null })])
    expect(await db.getProfile('A')).toEqual(profile('A'))
    expect((await db.getProfile('B'))?.tableEncoded).toBeNull()
    expect(await db.getProfile('missing')).toBeUndefined()
    expect(await db.listProfiles()).toEqual([
      { uuid: 'A', name: 'Pellicola A', group: 'Gruppo' },
      { uuid: 'B', name: 'Pellicola B', group: 'Gruppo' },
    ])
  })

  it('keeps one record when a profile uuid is stored twice', async () => {
    await db.putProfiles([profile('A', { name: 'Prima' })])
    await db.putProfiles([profile('A', { name: 'Seconda' })])
    expect(await db.listProfiles()).toEqual([{ uuid: 'A', name: 'Seconda', group: 'Gruppo' }])
  })

  it('round-trips looks and replaces a look stored under the same id', async () => {
    await db.putLooks([look('L1'), look('L2')])
    expect(await db.getLooks()).toEqual([look('L1'), look('L2')])
    await db.putLooks([look('L1', { title: 'Cambiato' })])
    const looks = await db.getLooks()
    expect(looks).toHaveLength(2)
    expect(looks.find((l) => l.id === 'L1')?.title).toBe('Cambiato')
  })

  it('round-trips a camera profile with its bytes and counts the stored ones', async () => {
    expect(await db.countCameras()).toBe(0)
    const camera: StoredCamera = { model: 'Sony ILCE-6700', profileName: 'Adobe Standard', bytes: new Uint8Array([1, 2, 3, 250]).buffer }
    await db.putCamera(camera)
    const stored = await db.getCamera('Sony ILCE-6700')
    expect(stored?.profileName).toBe('Adobe Standard')
    expect(Array.from(new Uint8Array(stored!.bytes))).toEqual([1, 2, 3, 250])
    expect(await db.getCamera('Other')).toBeUndefined()
    expect(await db.countCameras()).toBe(1)
  })

  it('keeps the records of a version 1 database when it upgrades to version 2', async () => {
    const old = await openDB('rawcinema', 1, {
      upgrade(database) {
        database.createObjectStore('profiles', { keyPath: 'uuid' })
        database.createObjectStore('looks', { keyPath: 'id' })
        database.createObjectStore('cameras', { keyPath: 'model' })
      },
    })
    await old.put('profiles', profile('A'))
    await old.put('looks', look('L1'))
    old.close()

    expect(await db.getLooks()).toEqual([look('L1')])
    expect(await db.getProfile('A')).toEqual(profile('A'))
    expect(await db.getDrafts()).toEqual([])
    expect(await db.counts()).toEqual({ profiles: 1, looks: 1, corrections: 0, cameras: 0 })
  })

  it('says to close the other windows when an open version 1 connection blocks the upgrade, and recovers once it closes', async () => {
    const old = await openDB('rawcinema', 1, {
      upgrade(database) {
        database.createObjectStore('profiles', { keyPath: 'uuid' })
        database.createObjectStore('looks', { keyPath: 'id' })
        database.createObjectStore('cameras', { keyPath: 'model' })
      },
    })
    await old.put('looks', look('L1'))
    // `old` stands for another window of the deployed app: it does not close on the version change.
    await expect(db.getLooks()).rejects.toThrow('Chiudi le altre finestre di rawCinema e riapri')
    old.close()
    // The late connection, once the upgrade goes through, is closed again; the next access opens a fresh one.
    await waitFor(async () => expect(await db.getLooks()).toEqual([look('L1')]))
    expect(await db.getDrafts()).toEqual([])
  })

  it('lets a newer version open: its connection closes when another window upgrades', async () => {
    await db.getLooks() // this window's connection, version 2
    const newer = await openDB('rawcinema', 3)
    try {
      expect(newer.version).toBe(3)
    } finally {
      newer.close()
    }
  })

  it('round-trips drafts and replaces one stored under the same key', async () => {
    expect(await db.getDrafts()).toEqual([])
    await db.putDraft(draft('L1'))
    await db.putDraft(draft('originale', { profileUuid: null, profileName: '' }))
    expect(await db.getDrafts()).toEqual([draft('L1'), draft('originale', { profileUuid: null, profileName: '' })])
    await db.putDraft(draft('L1', { profileAmount: 0.5 }))
    const drafts = await db.getDrafts()
    expect(drafts).toHaveLength(2)
    expect(drafts.find((d) => d.key === 'L1')?.profileAmount).toBe(0.5)
  })

  it('deletes a draft, and an unknown key resolves', async () => {
    await db.putDraft(draft('L1'))
    await db.putDraft(draft('L2'))
    await db.deleteDraft('L1')
    expect((await db.getDrafts()).map((d) => d.key)).toEqual(['L2'])
    await expect(db.deleteDraft('missing')).resolves.toBeUndefined()
    expect(await db.getDrafts()).toHaveLength(1)
  })

  it('writes and deletes a single look without touching the others', async () => {
    await db.putLooks([look('L1'), look('L2')])
    await db.putLook(look('L3', { origin: 'created' }))
    await db.putLook(look('L1', { title: 'Cambiato' }))
    expect((await db.getLooks()).map((l) => l.id).sort()).toEqual(['L1', 'L2', 'L3'])
    expect((await db.getLooks()).find((l) => l.id === 'L1')?.title).toBe('Cambiato')
    await db.deleteLook('L2')
    expect((await db.getLooks()).map((l) => l.id).sort()).toEqual(['L1', 'L3'])
    await expect(db.deleteLook('missing')).resolves.toBeUndefined()
    expect(await db.getLooks()).toHaveLength(2)
  })

  it('does not count drafts in counts()', async () => {
    await db.putLooks([look('L1')])
    const before = await db.counts()
    await db.putDraft(draft('L1'))
    await db.putDraft(draft('originale'))
    expect(await db.counts()).toEqual(before)
  })
})
