// Indexes the settings files of tools/local.json: the user's looks (Normal presets of presetsDir) and the film
// profiles (Look presets of presetsDir and rniDir) by UUID. Shared by the comparison tool and the Stage 2 measurement.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

function xmpFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? xmpFiles(join(dir, e.name)) : e.name.toLowerCase().endsWith('.xmp') ? [join(dir, e.name)] : [],
  )
}

const altText = (text, tag) => {
  const li = new RegExp(`<crs:${tag}>\\s*<rdf:Alt>\\s*<rdf:li[^>]*>([^<]*)</rdf:li>`).exec(text)?.[1] ?? ''
  return li.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
}

/** Looks (Normal presets) by title and film profiles (Look presets) by UUID; presetsDir before rniDir. */
export function indexSettingsFiles(presetsDir, rniDir) {
  const looks = []
  const profiles = new Map()
  for (const dir of [presetsDir, rniDir]) {
    for (const path of xmpFiles(dir)) {
      const text = readFileSync(path, 'utf8')
      const type = /crs:PresetType="(\w+)"/.exec(text)?.[1]
      if (type === 'Look') {
        const uuid = /crs:UUID="(\w+)"/.exec(text)?.[1]
        if (uuid && !profiles.has(uuid)) profiles.set(uuid, path)
      } else if (type === 'Normal' && dir === presetsDir) {
        const name = altText(text, 'Name')
        looks.push({ path, name, title: (/^\d{4} · (.+)$/s.exec(name)?.[1] ?? name).normalize('NFC'), group: altText(text, 'Group') })
      }
    }
  }
  return { looks, profiles }
}
