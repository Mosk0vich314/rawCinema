/// <reference types="node" />
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseCrsXmp } from './parseXmp'
import { decodeRgbTable } from './rgbTable'

// Reads the user's real RNI profiles and presets through the git-ignored tools/local.json; skipped without it.
interface LocalConfig {
  rniDir?: string
  presetsDir?: string
}
const CONFIG_PATH = join(process.cwd(), 'tools', 'local.json')
const config: LocalConfig = existsSync(CONFIG_PATH) ? JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) : {}
const haveFiles =
  !!config.rniDir && !!config.presetsDir && existsSync(config.rniDir) && existsSync(config.presetsDir)

function xmpFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? xmpFiles(join(dir, e.name)) : e.name.toLowerCase().endsWith('.xmp') ? [join(dir, e.name)] : [],
  )
}

const CINEMA_GROUP = "RNI CINEMA · Fotografia d'autore"

describe.skipIf(!haveFiles)('real RNI files', () => {
  it('decodes every film profile table and resolves the cinema looks to them', { timeout: 300_000 }, () => {
    const profileUuids = new Set<string>()
    const triples = new Set<string>()
    let tables = 0
    for (const path of xmpFiles(config.rniDir!)) {
      const text = readFileSync(path, 'utf8')
      if (!text.includes('PresetType="Look"')) continue
      const f = parseCrsXmp(text)
      if (f.presetType !== 'Look' || !f.table) continue
      const t = decodeRgbTable(f.table.encoded)
      expect(t.divisions, path).toBe(32)
      triples.add(`primaries=${t.primaries} gamma=${t.gamma} gamut=${t.gamut}`)
      profileUuids.add(f.uuid)
      tables++
    }
    expect(tables).toBeGreaterThan(0)

    const cinema = xmpFiles(config.presetsDir!)
      .map((p) => readFileSync(p, 'utf8'))
      .filter((text) => text.includes(CINEMA_GROUP))
      .map(parseCrsXmp)
      .filter((f) => f.group === CINEMA_GROUP)
    expect(cinema).toHaveLength(36)
    for (const f of cinema) {
      expect(f.lookRef, f.name).toBeDefined()
      expect(profileUuids.has(f.lookRef!.uuid), `${f.name}: profile ${f.lookRef!.uuid}`).toBe(true)
    }
    console.log(`${tables} film profile tables; distinct (primaries, gamma, gamut): ${[...triples].join(' | ')}`)
  })
})
