import { unzip } from 'fflate'
import { parseCrsXmp } from '../domain/crs/parseXmp'
import { parseDcp } from '../domain/dcp/parseDcp'
import { lookFromPreset, mergeImport } from '../domain/look/look'
import type { Look } from '../domain/look/look'
import { db } from './db'
import type { StoredCamera, StoredProfile } from './db'

export interface ImportReport {
  /** Film profiles stored. */
  profiles: number
  looksAdded: number
  looksRefreshed: number
  /** Imported looks left alone because they were edited in the app. */
  looksKept: number
  /** Camera profiles stored. */
  cameras: number
  /** Files that are not settings files or camera profiles (or are nested too deep). */
  skipped: number
  /** One message per file that could not be read. */
  errors: string[]
}

const BATCH = 50
/** A zip inside a zip is read; a zip inside that is not. */
const MAX_ZIP_DEPTH = 1

interface Item {
  name: string
  bytes: Uint8Array
}

const extensionOf = (name: string) => /\.([^./\\]+)$/.exec(name)?.[1].toLowerCase() ?? ''
const isJunk = (name: string) => name.startsWith('__MACOSX/') || /(^|\/)\._/.test(name)
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))
const nextTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function unzipAsync(bytes: Uint8Array, wanted: (name: string) => boolean): Promise<Record<string, Uint8Array>> {
  return new Promise((resolve, reject) => {
    unzip(bytes, { filter: (entry) => wanted(entry.name) }, (error, files) => (error ? reject(error) : resolve(files)))
  })
}

/** Turns the chosen files into the xmp and dcp items to read, unpacking zips; counts what it leaves out. */
async function collect(files: File[], errors: string[]): Promise<{ items: Item[]; skipped: number }> {
  const items: Item[] = []
  let skipped = 0

  async function addBytes(name: string, bytes: Uint8Array, zipDepth: number): Promise<void> {
    const ext = extensionOf(name)
    if (ext === 'xmp' || ext === 'dcp') {
      items.push({ name, bytes })
    } else if (ext === 'zip' && zipDepth <= MAX_ZIP_DEPTH) {
      try {
        const entries = await unzipAsync(bytes, (entry) => {
          if (entry.endsWith('/')) return false // a folder, not a file
          const keep = !isJunk(entry) && ['xmp', 'dcp', 'zip'].includes(extensionOf(entry))
          if (!keep) skipped++
          return keep
        })
        for (const [entry, data] of Object.entries(entries)) await addBytes(`${name}/${entry}`, data, zipDepth + 1)
      } catch (e) {
        errors.push(`${name}: ${messageOf(e)}`)
      }
    } else {
      skipped++
    }
  }

  for (const file of files) {
    try {
      await addBytes(file.name, new Uint8Array(await file.arrayBuffer()), 0)
    } catch (e) {
      errors.push(`${file.name}: ${messageOf(e)}`)
    }
  }
  return { items, skipped }
}

export async function importFiles(
  files: File[],
  onProgress?: (done: number, total: number) => void,
): Promise<ImportReport> {
  const errors: string[] = []
  const { items, skipped } = await collect(files, errors)
  const report: ImportReport = { profiles: 0, looksAdded: 0, looksRefreshed: 0, looksKept: 0, cameras: 0, skipped, errors }
  const total = items.length + skipped
  const incoming: Look[] = []
  const now = new Date().toISOString()
  onProgress?.(skipped, total)

  for (let start = 0; start < items.length; start += BATCH) {
    const profiles: StoredProfile[] = []
    const cameras: StoredCamera[] = []
    for (const { name, bytes } of items.slice(start, start + BATCH)) {
      try {
        if (extensionOf(name) === 'dcp') {
          const camera = parseDcp(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer)
          if (!camera.cameraModel) throw new Error('camera profile without a camera model')
          cameras.push({ model: camera.cameraModel, profileName: camera.profileName, bytes: bytes.slice().buffer })
          continue
        }
        const preset = parseCrsXmp(new TextDecoder().decode(bytes))
        if (preset.presetType === 'Look') {
          if (!preset.uuid) throw new Error('film profile has no UUID')
          profiles.push({
            uuid: preset.uuid,
            name: preset.name,
            group: preset.group,
            settings: { values: preset.values, flags: preset.flags, curves: preset.curves },
            tableEncoded: preset.table?.encoded ?? null,
          })
        } else if (preset.presetType === 'Normal') {
          incoming.push(lookFromPreset(preset, now))
        } else {
          report.skipped++
        }
      } catch (e) {
        errors.push(`${name}: ${messageOf(e)}`)
      }
    }
    await db.putProfiles(profiles)
    for (const camera of cameras) await db.putCamera(camera)
    report.profiles += profiles.length
    report.cameras += cameras.length
    onProgress?.(skipped + Math.min(start + BATCH, items.length), total)
    await nextTurn()
  }

  if (incoming.length > 0) {
    const merged = mergeImport(await db.getLooks(), incoming)
    await db.putLooks(merged.looks)
    report.looksAdded = merged.added
    report.looksRefreshed = merged.refreshed
    report.looksKept = merged.kept
  }
  return report
}
