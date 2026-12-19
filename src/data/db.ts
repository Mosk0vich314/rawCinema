import { openDB } from 'idb'
import type { DBSchema, IDBPDatabase } from 'idb'
import { isCorrection } from '../domain/look/look'
import type { Look, LookSettings } from '../domain/look/look'
import type { Draft } from '../domain/banco/draft'

/** A film profile (an RNI "Look" settings file): its settings and the table still in Adobe's text encoding. */
export interface StoredProfile {
  uuid: string
  name: string
  group: string
  settings: LookSettings
  tableEncoded: string | null
}

/** An Adobe camera profile (.dcp), kept as the file's bytes and parsed when a photo needs it. */
export interface StoredCamera {
  model: string
  profileName: string
  bytes: ArrayBuffer
}

interface RawCinemaDB extends DBSchema {
  profiles: { key: string; value: StoredProfile }
  looks: { key: string; value: Look }
  cameras: { key: string; value: StoredCamera }
  drafts: { key: string; value: Draft }
}

const DB_NAME = 'rawcinema'
const SCHEMA_VERSION = 2

/** What a blocked upgrade tells the user: another window still holds the older version open. */
export const DB_BLOCKED_MESSAGE = 'Chiudi le altre finestre di rawCinema e riapri'

/** The database could not be upgraded because another window of the app keeps an older version open. */
export class DatabaseBlocked extends Error {
  override name = 'DatabaseBlocked'
  constructor() {
    super(DB_BLOCKED_MESSAGE)
  }
}

let dbPromise: Promise<IDBPDatabase<RawCinemaDB>> | null = null
let persistRequested = false

function requestPersistence(): void {
  if (persistRequested) return
  persistRequested = true
  // Best effort: asks the browser not to evict the imported profiles under storage pressure.
  try {
    void navigator.storage?.persist?.()?.catch(() => {})
  } catch {
    // no storage manager: nothing to do
  }
}

/**
 * Opens the database. Another window of the app holding an older version open blocks the upgrade: the open then
 * fails at once with DatabaseBlocked (instead of waiting with no word), and the connection that arrives once that
 * window closes is closed again, so the next access opens afresh. This connection closes itself when another window
 * asks for a newer version, and is forgotten when the browser ends it.
 */
function connect(): Promise<IDBPDatabase<RawCinemaDB>> {
  let blocked = false
  let connection: IDBPDatabase<RawCinemaDB> | null = null
  const forget = () => {
    if (dbPromise === opening) dbPromise = null
  }
  const opening: Promise<IDBPDatabase<RawCinemaDB>> = new Promise((resolve, reject) => {
    openDB<RawCinemaDB>(DB_NAME, SCHEMA_VERSION, {
      upgrade(database, oldVersion) {
        // Each step only adds: the stores of earlier versions and their records stay as they are.
        if (oldVersion < 1) {
          database.createObjectStore('profiles', { keyPath: 'uuid' })
          database.createObjectStore('looks', { keyPath: 'id' })
          database.createObjectStore('cameras', { keyPath: 'model' })
        }
        if (oldVersion < 2) {
          database.createObjectStore('drafts', { keyPath: 'key' })
        }
      },
      blocked() {
        blocked = true
        forget()
        reject(new DatabaseBlocked())
      },
      blocking() {
        forget()
        connection?.close()
      },
      terminated() {
        forget()
      },
    }).then((database) => {
      if (blocked) {
        database.close() // too late: the caller was already told
        return
      }
      connection = database
      resolve(database)
    }, reject)
  })
  return opening
}

function open(): Promise<IDBPDatabase<RawCinemaDB>> {
  requestPersistence()
  dbPromise ??= connect()
  return dbPromise
}

/** Closes the connection; the next access opens a new one. */
export async function closeDb(): Promise<void> {
  if (!dbPromise) return
  const pending = dbPromise
  dbPromise = null
  try {
    ;(await pending).close()
  } catch {
    // the open itself failed: nothing to close
  }
}

/** Writes all records in one transaction; `put` replaces a record with the same key. */
async function putAll<S extends 'profiles' | 'looks'>(store: S, records: RawCinemaDB[S]['value'][]): Promise<void> {
  const tx = (await open()).transaction(store, 'readwrite')
  await Promise.all([...records.map((r) => tx.store.put(r)), tx.done])
}

export const db = {
  putProfiles: (profiles: StoredProfile[]): Promise<void> => putAll('profiles', profiles),
  async getProfile(uuid: string): Promise<StoredProfile | undefined> {
    return (await open()).get('profiles', uuid)
  },
  async listProfiles(): Promise<Pick<StoredProfile, 'uuid' | 'name' | 'group'>[]> {
    const all = await (await open()).getAll('profiles')
    return all.map(({ uuid, name, group }) => ({ uuid, name, group }))
  },
  async getLooks(): Promise<Look[]> {
    return (await open()).getAll('looks')
  },
  putLooks: (looks: Look[]): Promise<void> => putAll('looks', looks),
  async putLook(look: Look): Promise<void> {
    await (await open()).put('looks', look)
  },
  /** Removes one look; an unknown id is not an error. */
  async deleteLook(id: string): Promise<void> {
    await (await open()).delete('looks', id)
  },
  async getDrafts(): Promise<Draft[]> {
    return (await open()).getAll('drafts')
  },
  async putDraft(d: Draft): Promise<void> {
    await (await open()).put('drafts', d)
  },
  /** Removes one draft; an unknown key is not an error. */
  async deleteDraft(key: string): Promise<void> {
    await (await open()).delete('drafts', key)
  },
  async putCamera(camera: StoredCamera): Promise<void> {
    await (await open()).put('cameras', camera)
  },
  async getCamera(model: string): Promise<StoredCamera | undefined> {
    return (await open()).get('cameras', model)
  },
  async countCameras(): Promise<number> {
    return (await open()).count('cameras')
  },
  /** How many records of each kind are stored. */
  async counts(): Promise<{ profiles: number; looks: number; corrections: number; cameras: number }> {
    const database = await open()
    const [profiles, presets, cameras] = await Promise.all([
      database.count('profiles'),
      database.getAll('looks'),
      database.count('cameras'),
    ])
    const corrections = presets.filter(isCorrection).length
    return { profiles, looks: presets.length - corrections, corrections, cameras }
  },
}
