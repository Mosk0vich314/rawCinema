// Stage 2: the preset groups of the user's library and how many looks and corrections each holds, to see whether
// the reel size matters (Task 11: frame cap and fallback). Reads presetsDir and rniDir of the git-ignored
// tools/local.json the way tools/stage2/thumbnails.mjs does; prints one line per group to the terminal and the
// totals; writes no file.
//
//   node tools/stage2/groups.mjs
//
// A correction is a preset that names no film profile and carries no year (isCorrection in src/domain/look/look.ts).
import { existsSync, readFileSync } from 'node:fs'
import { local } from '../../tests/gpu/serve.mjs'
import { readLook } from '../compare/readExportSettings.mjs'
import { indexSettingsFiles } from '../compare/settingsIndex.mjs'

const missing = ['presetsDir', 'rniDir'].filter((k) => !local?.[k] || !existsSync(local[k]))
if (!local || missing.length > 0) {
  console.log(local ? `skipped: tools/local.json lacks ${missing.join(', ')} (or the paths do not exist)` : 'skipped: no tools/local.json')
  process.exit(0)
}

const groups = new Map()
for (const l of indexSettingsFiles(local.presetsDir, local.rniDir).looks) {
  const hasYear = /^\d{4} · /.test(l.name)
  const hasProfile = Boolean(readLook(readFileSync(l.path, 'utf8'))?.uuid)
  const g = groups.get(l.group) ?? { looks: 0, corrections: 0, dated: false }
  if (!hasYear && !hasProfile) g.corrections++
  else g.looks++
  g.dated ||= hasYear
  groups.set(l.group, g)
}

// Same order as groupLooks: groups with a dated look first, then by name.
const sorted = [...groups.entries()].sort(([an, a], [bn, b]) => Number(b.dated) - Number(a.dated) || an.localeCompare(bn))
for (const [name, g] of sorted) console.log(`${g.looks} looks, ${g.corrections} corrections: ${name === '' ? '(no group)' : name}`)
const total = (key) => sorted.reduce((s, [, g]) => s + g[key], 0)
console.log(`total: ${sorted.length} groups, ${total('looks')} looks, ${total('corrections')} corrections`)
