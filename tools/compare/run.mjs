// Compares the app's rendering with the user's Lightroom reference exports (stage 1, Task 11).
//
// For each <photo>-<name>.jpg in samplesDir with a <photo>.ARW beside it: <name> "base" means an unedited export (no
// look); any other <name> is the title of a look (the preset name after "YYYY · ") among the presets in presetsDir,
// preferring the user's group; the look's film profile is found by the UUID of its crs:Look among the settings files
// of presetsDir and rniDir. The settings files are checked against the settings the export's XMP says were applied.
// The ARW is decoded at half size and rendered in the camera's framing with grain off; render and reference are
// box-downscaled to a long edge of LONG_EDGE pixels and compared pixel by pixel with CIEDE2000.
//
//   npm run compare -- [--order lookFirst|profileFirst] [--table-position afterLayers|betweenLayers] [--seed N]
//                      [--set KEY=VALUE ...] [--refs all|base|looks] [--label NAME] [--allow-mismatch]
//
// --set overrides a constant of src/engine/tuning.ts for this run only (through Vite, the file is not edited), or
// sets extraExposure (stops added to the camera profile's baseline exposure offset). Output in samples/compare/:
// <label>/report.json and <label>/<reference>.png (render | reference | CIEDE2000 map, 0 black to 20 white), and a
// copy of the latest report as report.json. Exit code 1 when a reference could not be measured.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { parseArgs } from 'node:util'
import { local, root, withHarness } from '../../tests/gpu/serve.mjs'
import { readExportSettingsFile, readLook } from './readExportSettings.mjs'
import { tableDigest } from './tableDigest.mjs'

const LONG_EDGE = 1376
const CINEMA_GROUP = "RNI CINEMA · Fotografia d'autore"
const OUT_DIR = join(root, 'samples', 'compare')
const TUNING_PATH = join(root, 'src', 'engine', 'tuning.ts')
const EXTRA_EXPOSURE = 'extraExposure'

function fail(message) {
  console.error(message)
  process.exit(2)
}

const { values: args } = parseArgs({
  options: {
    order: { type: 'string' },
    'table-position': { type: 'string' },
    seed: { type: 'string' },
    set: { type: 'string', multiple: true, default: [] },
    refs: { type: 'string', default: 'all' },
    label: { type: 'string' },
    'allow-mismatch': { type: 'boolean', default: false },
  },
})
if (args.order && !['lookFirst', 'profileFirst'].includes(args.order)) fail(`--order: lookFirst or profileFirst, not ${args.order}`)
if (args['table-position'] && !['afterLayers', 'betweenLayers'].includes(args['table-position'])) {
  fail(`--table-position: afterLayers or betweenLayers, not ${args['table-position']}`)
}
if (!['all', 'base', 'looks'].includes(args.refs)) fail(`--refs: all, base or looks, not ${args.refs}`)
if (args.seed !== undefined && !Number.isInteger(Number(args.seed))) fail(`--seed: an integer, not ${args.seed}`)

const tuningNames = new Set([...readFileSync(TUNING_PATH, 'utf8').matchAll(/^export const (\w+) =/gm)].map((m) => m[1]))
const overrides = {}
let extraExposure = 0
for (const item of args.set) {
  const m = /^(\w+)=(.+)$/.exec(item)
  const value = m ? Number(m[2]) : NaN
  if (!m || !Number.isFinite(value)) fail(`--set ${item}: expected KEY=NUMBER`)
  if (m[1] === EXTRA_EXPOSURE) extraExposure = value
  else if (tuningNames.has(m[1])) overrides[m[1]] = value
  else fail(`--set ${m[1]}: not a constant of src/engine/tuning.ts nor ${EXTRA_EXPOSURE}`)
}

/** Replaces the values of overridden constants in tuning.ts as Vite serves it. */
const tuningPlugin = {
  name: 'compare-tuning-overrides',
  enforce: 'pre',
  transform(code, id) {
    if (!id.replaceAll('\\', '/').endsWith('/src/engine/tuning.ts')) return null
    for (const [key, value] of Object.entries(overrides)) code = code.replace(new RegExp(`^(export const ${key} =)[^\\n]*`, 'm'), `$1 ${value}`)
    return code
  },
}

for (const key of ['presetsDir', 'rniDir', 'samplesDir', 'dcpPath']) {
  if (!local?.[key] || !existsSync(local[key])) fail(`tools/local.json: ${key} is missing or does not exist`)
}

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
function indexSettingsFiles() {
  const looks = []
  const profiles = new Map()
  for (const dir of [local.presetsDir, local.rniDir]) {
    for (const path of xmpFiles(dir)) {
      const text = readFileSync(path, 'utf8')
      const type = /crs:PresetType="(\w+)"/.exec(text)?.[1]
      if (type === 'Look') {
        const uuid = /crs:UUID="(\w+)"/.exec(text)?.[1]
        if (uuid && !profiles.has(uuid)) profiles.set(uuid, path)
      } else if (type === 'Normal' && dir === local.presetsDir) {
        const name = altText(text, 'Name')
        looks.push({ path, name, title: (/^\d{4} · (.+)$/s.exec(name)?.[1] ?? name).normalize('NFC'), group: altText(text, 'Group') })
      }
    }
  }
  return { looks, profiles }
}

/** References in samplesDir: <photo>-<name>.jpg with <photo>.ARW present. */
function listReferences() {
  const files = readdirSync(local.samplesDir)
  const raws = new Map(files.filter((f) => /\.arw$/i.test(f)).map((f) => [f.replace(/\.arw$/i, ''), f]))
  const refs = []
  for (const f of files) {
    const m = /^([^-]+)-(.+)\.jpe?g$/i.exec(f)
    if (m && raws.has(m[1])) refs.push({ file: f, photo: m[1], raw: raws.get(m[1]), name: m[2].normalize('NFC'), base: m[2].toLowerCase() === 'base' })
  }
  return { refs: refs.sort((a, b) => a.file.localeCompare(b.file)), raws }
}

const fmt = (v, digits = 2) => (v === undefined || v === null ? '-' : v.toFixed(digits))

async function main() {
  const { refs: allRefs, raws } = listReferences()
  const missingBase = [...raws.keys()].filter((photo) => !allRefs.some((r) => r.photo === photo && r.base)).map((p) => `${p}-base.jpg`)
  for (const name of missingBase) {
    console.log(`missing base reference: ${name} (export it unedited: Adobe Standard, white balance As Shot, every slider at zero)`)
  }
  const refs = allRefs.filter((r) => args.refs === 'all' || (args.refs === 'base') === r.base)
  if (refs.length === 0) fail(`no ${args.refs === 'all' ? '' : args.refs + ' '}references in ${local.samplesDir}`)

  const index = indexSettingsFiles()
  const options = {
    ...(args.order && { order: args.order }),
    ...(args['table-position'] && { tablePosition: args['table-position'] }),
    ...(args.seed !== undefined && { seed: Number(args.seed) }),
  }

  const rows = []
  const report = await withHarness(
    async (page) => {
      const tuning = await page.evaluate(() => window.__harness.tuning())
      for (const [key, value] of Object.entries(overrides)) {
        if (tuning[key] !== value) throw new Error(`--set ${key}=${value} did not reach the page (it has ${tuning[key]})`)
      }

      for (const ref of refs) {
        const row = { reference: ref.file, photo: ref.photo, kind: ref.base ? 'base' : 'look', problems: [] }
        rows.push(row)
        try {
          const exported = readExportSettingsFile(join(local.samplesDir, ref.file))
          row.lensProfile = exported.lensProfile
          row.crop = exported.crop
          row.whiteBalance = exported.strings.WhiteBalance ?? null
          row.cameraProfile = exported.strings.CameraProfile ?? null
          if (row.whiteBalance !== 'As Shot') row.problems.push(`white balance is ${row.whiteBalance}, not As Shot`)
          if (row.cameraProfile !== 'Adobe Standard') row.problems.push(`camera profile is ${row.cameraProfile}, not Adobe Standard`)

          let preset = null
          let profile = null
          if (!ref.base) {
            const found = index.looks.filter((l) => l.title === ref.name)
            const inGroup = found.filter((l) => l.group === CINEMA_GROUP)
            const chosen = inGroup.length > 0 ? inGroup : found
            if (chosen.length !== 1) throw new Error(`${chosen.length} looks titled "${ref.name}" among the presets`)
            const text = readFileSync(chosen[0].path, 'utf8')
            row.look = { title: ref.name, group: chosen[0].group, presetFile: basename(chosen[0].path) }
            preset = text
            const lookRef = readLook(text)
            if (lookRef?.uuid) {
              const path = index.profiles.get(lookRef.uuid)
              if (!path) throw new Error(`film profile ${lookRef.name} (${lookRef.uuid}) not found in presetsDir or rniDir`)
              row.look.profileFile = path
              profile = readFileSync(path, 'utf8')
            }
          }

          const spec = {
            raw: ref.raw,
            reference: ref.file,
            preset,
            profile,
            exportPacket: exported.packet,
            exportProfilePacket: exported.look?.packet ?? null,
            options,
            extraExposure,
            longEdge: LONG_EDGE,
          }
          const check = await page.evaluate(([s]) => window.__harness.checkSettings(s), [spec])
          row.options = check.options
          if (check.look) Object.assign(row.look, { profileName: check.look.profileName, profileUuid: check.look.profileUuid, amount: check.look.profileAmount })
          if (check.profileMissing) row.problems.push('the look names a film profile that is not available')
          if (check.tableUnsupported) row.problems.push("the film profile's table is not supported")
          const applied = exported.look
          if ((check.look?.profileUuid ?? null) !== (applied?.uuid ?? null)) {
            row.problems.push(`film profile ${check.look?.profileUuid ?? 'none'} in the preset, ${applied?.uuid ?? 'none'} in the export`)
          }
          if (check.look && applied && Math.abs(check.look.profileAmount - applied.amount) > 1e-6) {
            row.problems.push(`profile amount ${check.look.profileAmount} in the preset, ${applied.amount} in the export`)
          }
          const tableId = check.profile?.tableId
          const digest = tableId ? tableDigest(new RegExp(`crs:Table_${tableId}="([^"]*)"`).exec(profile)?.[1] ?? '') : null
          if (digest !== (applied?.rgbTable ?? null)) {
            row.problems.push(`colour table digest ${digest ?? 'none'} of the film profile, ${applied?.rgbTable ?? 'none'} in the export`)
          }
          row.problems.push(...check.mismatches)

          if (row.problems.length > 0 && !args['allow-mismatch']) {
            row.status = 'not measured'
            continue
          }
          const result = await page.evaluate(([s]) => window.__harness.compareSample(s), [spec])
          row.status = row.problems.length > 0 ? 'measured despite problems' : 'measured'
          Object.assign(row, {
            mean: result.mean,
            p95: result.p95,
            meanLightness: { ...result.meanLightness, difference: result.meanLightness.render - result.meanLightness.reference },
            size: [result.width, result.height],
            renderSize: result.renderSize,
            referenceSize: result.referenceSize,
          })
          row.png = join(outDir, `${ref.file.replace(/\.jpe?g$/i, '')}.png`)
          writeFileSync(row.png, Buffer.from(result.png, 'base64'))
        } catch (e) {
          row.status = 'error'
          row.problems.push(e instanceof Error ? e.message : String(e))
        }
      }
      return { tuning }
    },
    { plugins: [tuningPlugin] },
  )

  const measured = (kind) => rows.filter((r) => r.kind === kind && r.mean !== undefined)
  const average = (list, key) => (list.length ? list.reduce((s, r) => s + key(r), 0) / list.length : null)
  const summary = Object.fromEntries(
    ['base', 'look'].map((kind) => {
      const list = measured(kind)
      return [kind, { count: list.length, meanOfMeans: average(list, (r) => r.mean), meanOfP95: average(list, (r) => r.p95) }]
    }),
  )
  const out = {
    date: new Date().toISOString(),
    label,
    command: `npm run compare -- ${process.argv.slice(2).join(' ')}`.trim(),
    options: rows.find((r) => r.options)?.options ?? null,
    extraExposure,
    tuningOverrides: overrides,
    tuning: report.tuning,
    method: { decode: 'half size', framing: "camera's default crop", grain: 'off', longEdge: LONG_EDGE, downscale: 'box, whole factor, sRGB-encoded values', measure: 'CIEDE2000 on sRGB (D65) values, mean and 95th percentile; meanLightness: mean L*' },
    summary,
    missingBase,
    rows,
  }
  writeFileSync(join(outDir, 'report.json'), JSON.stringify(out, null, 2))
  copyFileSync(join(outDir, 'report.json'), join(OUT_DIR, 'report.json'))

  console.log(`\n${label}: order ${out.options?.order ?? '-'}, table ${out.options?.tablePosition ?? '-'}, seed ${out.options?.seed ?? '-'}, extraExposure ${extraExposure}`)
  for (const r of rows) {
    console.log(
      `${r.reference.padEnd(34)} ${(r.status ?? '').padEnd(12)} mean ${fmt(r.mean)}  p95 ${fmt(r.p95)}  dL* ${fmt(r.meanLightness?.difference)}  lens profile ${r.lensProfile ? 'on' : 'off'}`,
    )
    for (const p of r.problems) console.log(`    problem: ${p}`)
  }
  for (const kind of ['base', 'look']) {
    if (summary[kind].count) console.log(`${kind}: mean over ${summary[kind].count} = ${fmt(summary[kind].meanOfMeans)}, mean p95 = ${fmt(summary[kind].meanOfP95)}`)
  }
  console.log(`report: ${join(outDir, 'report.json')}`)
  if (rows.some((r) => r.mean === undefined)) process.exitCode = 1
}

const label =
  args.label ??
  [args.order ?? 'defaultOrder', args['table-position'] ?? 'defaultTable', ...Object.entries({ ...overrides, ...(extraExposure ? { [EXTRA_EXPOSURE]: extraExposure } : {}) }).map(([k, v]) => `${k}=${v}`)].join('-')
const outDir = join(OUT_DIR, label)
mkdirSync(outDir, { recursive: true })
await main()
