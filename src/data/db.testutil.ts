import { IDBFactory } from 'fake-indexeddb'
import { closeDb } from './db'

/** Test helper: gives the next database access a fresh, empty database. */
export async function resetDb(): Promise<void> {
  await closeDb()
  globalThis.indexedDB = new IDBFactory()
}
