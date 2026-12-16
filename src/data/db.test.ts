import { openDB } from 'idb'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import type { StoredCamera, StoredProfile } from './db'
import { resetDb } from './db.testutil'
import type { Look } from '../domain/look/look'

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

beforeEach(resetDb)

describe('db', () => {
  it('creates the rawcinema database, version 1, with the three stores and their keys', async () => {
    await db.listProfiles() // opens the database
    const raw = await openDB('rawcinema')
    try {
      expect(raw.version).toBe(1)
      expect(Array.from(raw.objectStoreNames).sort()).toEqual(['cameras', 'looks', 'profiles'])
      const keyPath = (store: 'profiles' | 'looks' | 'cameras') => raw.transaction(store).store.keyPath
      expect(keyPath('profiles')).toBe('uuid')
      expect(keyPath('looks')).toBe('id')
      expect(keyPath('cameras')).toBe('model')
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
})
