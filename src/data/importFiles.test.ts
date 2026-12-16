import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { resetDb } from './db.testutil'
import { importFiles } from './importFiles'
import { lookXmp, normalXmp, toFile, zipFile } from './files.testutil'
import { buildDcp, profileTags } from '../domain/dcp/dcp.testutil'

const FILM_A = '11111111111111111111111111111111'
const FILM_B = '22222222222222222222222222222222'
const LOOK_1 = 'AAAA0000BBBB1111CCCC2222DDDD3333'

const pack = () =>
  zipFile('rni.zip', {
    'Pellicole/Film A.xmp': lookXmp(FILM_A, 'Film A'),
    'Pellicole/Film B.xmp': lookXmp(FILM_B, 'Film B'),
    'Look/1972 Titolo.xmp': normalXmp(LOOK_1, '1972 · Titolo', FILM_A),
    'readme.txt': 'ignored',
  })
const dcp = () => toFile('Sony ILCE-6700 Adobe Standard.dcp', buildDcp(profileTags({ 50708: 'Sony ILCE-6700', 50936: 'Adobe Standard' })))

beforeEach(resetDb)

describe('importFiles', () => {
  it('imports a zip and a loose camera profile and reports what it did', async () => {
    const report = await importFiles([pack(), dcp()])
    expect(report).toEqual({ profiles: 2, looksAdded: 1, looksRefreshed: 0, looksKept: 0, cameras: 1, skipped: 1, errors: [] })

    const profile = await db.getProfile(FILM_A)
    expect(profile?.name).toBe('Film A')
    expect(profile?.group).toBe('Gruppo Pellicole')
    expect(profile?.settings.values.Saturation).toBe(-10)
    expect(profile?.tableEncoded).toEqual(expect.any(String))
    expect(profile?.tableEncoded?.length).toBeGreaterThan(10)

    const looks = await db.getLooks()
    expect(looks).toHaveLength(1)
    expect(looks[0]).toMatchObject({ id: LOOK_1, title: 'Titolo', year: 1972, profileUuid: FILM_A, origin: 'imported' })

    const camera = await db.getCamera('Sony ILCE-6700')
    expect(camera?.profileName).toBe('Adobe Standard')
    expect(camera!.bytes.byteLength).toBeGreaterThan(100)
  })

  it('refreshes instead of duplicating when the same files are imported again', async () => {
    await importFiles([pack(), dcp()])
    const report = await importFiles([pack(), dcp()])
    expect(report).toEqual({ profiles: 2, looksAdded: 0, looksRefreshed: 1, looksKept: 0, cameras: 1, skipped: 1, errors: [] })
    expect(await db.listProfiles()).toHaveLength(2)
    expect(await db.getLooks()).toHaveLength(1)
    expect(await db.countCameras()).toBe(1)
  })

  it('keeps a look edited in the app when it is imported again', async () => {
    await importFiles([pack()])
    const [look] = await db.getLooks()
    await db.putLooks([{ ...look, modifiedInApp: true, title: 'Mio' }])
    const report = await importFiles([pack()])
    expect(report.looksKept).toBe(1)
    expect(report.looksRefreshed).toBe(0)
    expect((await db.getLooks())[0].title).toBe('Mio')
  })

  it('imports every look whatever its group', async () => {
    const report = await importFiles([
      toFile('a.xmp', normalXmp('A1', '2001 · Uno', FILM_A, 'Gruppo X')),
      toFile('b.xmp', normalXmp('B2', '2002 · Due', FILM_A, 'Altro gruppo')),
      toFile('c.xmp', normalXmp('C3', '2003 · Tre', FILM_A, '')),
    ])
    expect(report.looksAdded).toBe(3)
    expect(await db.getLooks()).toHaveLength(3)
  })

  it('reads a zip nested one level deep and ignores deeper ones', async () => {
    const bytes = async (f: File) => new Uint8Array(await f.arrayBuffer())
    const inner = zipFile('inner.zip', { 'f.xmp': lookXmp(FILM_A, 'Film A') })
    const deep = zipFile('deep.zip', { 'g.xmp': lookXmp(FILM_B, 'Film B') })
    const middle = zipFile('middle.zip', { 'deep.zip': await bytes(deep) })
    const outer = zipFile('outer.zip', { 'inner.zip': await bytes(inner), 'middle.zip': await bytes(middle) })
    const report = await importFiles([outer])
    expect(report).toMatchObject({ profiles: 1, skipped: 1, errors: [] })
    expect(await db.getProfile(FILM_A)).toBeDefined()
    expect(await db.getProfile(FILM_B)).toBeUndefined()
  })

  it('reports a corrupt file and goes on with the rest', async () => {
    const report = await importFiles([
      toFile('rotto.xmp', 'this is not xml <<<'),
      toFile('film.xmp', lookXmp(FILM_A, 'Film A')),
      toFile('rotto.dcp', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])),
      toFile('rotto.zip', new Uint8Array([9, 9, 9, 9])),
    ])
    expect(report.profiles).toBe(1)
    expect(report.errors).toHaveLength(3)
    for (const name of ['rotto.xmp', 'rotto.dcp', 'rotto.zip']) {
      expect(report.errors.filter((message) => message.startsWith(`${name}: `))).toHaveLength(1)
    }
    expect(await db.getProfile(FILM_A)).toBeDefined()
  })

  it('stores more profiles than one batch holds', async () => {
    const entries = Object.fromEntries(
      Array.from({ length: 120 }, (_, i) => [`p${i}.xmp`, lookXmp(`P${String(i).padStart(3, '0')}`, `Film ${i}`)]),
    )
    const report = await importFiles([zipFile('many.zip', entries)])
    expect(report.profiles).toBe(120)
    expect(await db.listProfiles()).toHaveLength(120)
  })

  it('ignores settings files that are neither film profiles nor looks', async () => {
    const plain = lookXmp('X', 'Altro').replace('crs:PresetType="Look"', '')
    const report = await importFiles([toFile('plain.xmp', plain)])
    expect(report).toMatchObject({ profiles: 0, looksAdded: 0, skipped: 1, errors: [] })
  })

  it('reports progress and ends with (total, total)', async () => {
    const calls: [number, number][] = []
    await importFiles([pack(), dcp()], (done, total) => calls.push([done, total]))
    expect(calls.length).toBeGreaterThan(1)
    const [done, total] = calls[calls.length - 1]
    expect(done).toBe(total)
    expect(total).toBe(5) // four zip entries and the camera profile
    expect(calls.every(([d, t]) => d <= t)).toBe(true)
  })

  it('reports an empty import without failing', async () => {
    const calls: [number, number][] = []
    const report = await importFiles([], (d, t) => calls.push([d, t]))
    expect(report).toEqual({ profiles: 0, looksAdded: 0, looksRefreshed: 0, looksKept: 0, cameras: 0, skipped: 0, errors: [] })
    expect(calls[calls.length - 1]).toEqual([0, 0])
  })
})
