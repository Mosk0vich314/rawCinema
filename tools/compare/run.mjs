// Compares the app's rendering with the user's Lightroom reference exports (stage 1, Task 11).
//
// For each <photo>-<name>.jpg in samplesDir with a <photo>.ARW beside it: <name> "base" means an unedited export (no
// look); any other <name> is the title of a look (the preset name after "YYYY · ") among the presets in presetsDir,
// preferring the user's group; the look's film profile is found by the UUID of its crs:Look among the settings files
// of presetsDir and rniDir. The settings files are checked against the settings the export's XMP says were applied.
// The ARW is decoded at half size and rendered in the camera's framing with grain off; render and reference are
// box-downscaled to a long edge of LONG_EDGE pixels and compared pixel by pixel with CIEDE2000.
//
// A name "cal-..." is a calibration reference (options.mjs, parseCalibrationName): the named sliders alone, or
// "cal-film-<text>": the film profile the export names with every slider at zero.
//
//   npm run compare -- [--order lookFirst|profileFirst] [--table-position afterLayers|betweenLayers] [--seed N]
//                      [--set KEY=VALUE ...] [--drop look.GROUP|profile.GROUP|table ...] [--refs all|base|looks|cal]
//                      [--label NAME] [--allow-mismatch]
//
// --drop sets a group of controls of the look's or the film profile's layer back to neutral, or leaves the colour
// table out, for an ablation (groups: src/domain/compare/ablation.ts); the settings checks still run on the full look.
//
// --set overrides a constant of src/engine/tuning.ts for this run only (through Vite, the file is not edited), or
// sets extraExposure (stops added to the camera profile's baseline exposure offset). Output in samples/compare/:
// <label>/report.json and <label>/<reference>.png (render | reference | CIEDE2000 map, 0 black to 20 white), and a
// copy of the latest report as report.json. Exit code 1 when a reference could not be measured.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { local, root, withHarness } from '../../tests/gpu/serve.mjs'
import { overrideTuning, parseCalibrationName, parseCompareArgs, tuningConstantNames } from './options.mjs'
import { readExportSettingsFile, readLook } from './readExportSettings.mjs'
import { tableDigest } from './tableDigest.mjs'

const LONG_EDGE = 1376
const CINEMA_GROUP = "RNI CINEMA · Fotografia d'autore"
const OUT_DIR = join(root, 'samples', 'compare')
const TUNING_PATH = join(root, 'src', 'engine', 'tuning.ts')

function fail(message) {
  console.error(message)
  process.exit(2)
}

const TUNING_SOURCE = readFileSync(TUNING_PATH, 'utf8')
let args
try {
  args = parseCompareArgs(process.argv.slice(2), tuningConstantNames(TUNING_SOURCE))
} catch (e) {
  fail(e instanceof Error ? e.message : String(e))
}
const { options, overrides, extraExposure, label, drop } = args

/** Replaces the values of overridden constants in tuning.ts as Vite serves it. */
const tuningPlugin = {
  name: 'compare-tuning-overrides',
  enforce: 'pre',
  transform(code, id) {
    return id.replaceAll('\\', '/').endsWith('/src/engine/tuning.ts') ? overrideTuning(code, overrides) : null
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
    if (!m || !raws.has(m[1])) continue
    const name = m[2].normalize('NFC')
    const ref = { file: f, photo: m[1], raw: raws.get(m[1]), name, base: name.toLowerCase() === 'base', kind: 'look', calibration: null, nameProblem: null }
    if (ref.base) ref.kind = 'base'
    try {
      ref.calibration = parseCalibrationName(name)
      if (ref.calibration) ref.kind = 'cal'
    } catch (e) {
      ref.kind = 'cal'
      ref.nameProblem = e instanceof Error ? e.message : String(e)
    }
    refs.push(ref)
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
  const wanted = { all: null, base: 'base', looks: 'look', cal: 'cal' }[args.refs]
  const refs = allRefs.filter((r) => wanted === null || r.kind === wanted)
  if (refs.length === 0) fail(`no ${args.refs === 'all' ? '' : args.refs + ' '}references in ${local.samplesDir}`)

  const index = indexSettingsFiles()

  const rows = []
  const report = await withHarness(
    async (page) => {
      const tuning = await page.evaluate(() => window.__harness.tuning())
      for (const [key, value] of Object.entries(overrides)) {
        if (tuning[key] !== value) throw new Error(`--set ${key}=${value} did not reach the page (it has ${tuning[key]})`)
      }
      const groups = await page.evaluate(() => window.__harness.ablationGroups())
      for (const group of [...drop.look, ...drop.profile]) {
        if (!groups.includes(group)) throw new Error(`--drop: unknown group ${group} (known: ${groups.join(', ')})`)
      }

      for (const ref of refs) {
        const row = { reference: ref.file, photo: ref.photo, kind: ref.kind, problems: [] }
        rows.push(row)
        try {
          if (ref.nameProblem) throw new Error(ref.nameProblem)
          const exported = readExportSettingsFile(join(local.samplesDir, ref.file))
          row.lensProfile = exported.lensProfile
          row.crop = exported.crop
          row.whiteBalance = exported.strings.WhiteBalance ?? null
          row.cameraProfile = exported.strings.CameraProfile ?? null
          if (row.whiteBalance !== 'As Shot') row.problems.push(`white balance is ${row.whiteBalance}, not As Shot`)
          if (row.cameraProfile !== 'Adobe Standard') row.problems.push(`camera profile is ${row.cameraProfile}, not Adobe Standard`)

          let preset = null
          let profile = null
          let calibration = null
          if (ref.calibration) {
            row.calibration = ref.calibration
            calibration = { values: ref.calibration.values, curves: ref.calibration.curves, profileAmount: exported.look?.amount ?? 1 }
            if (ref.calibration.film) {
              if (!exported.look?.uuid) throw new Error('a cal-film reference whose export names no film profile')
              const path = index.profiles.get(exported.look.uuid)
              if (!path) throw new Error(`film profile ${exported.look.uuid} of the export not found in presetsDir or rniDir`)
              row.look = { title: ref.name, profileFile: path }
              profile = readFileSync(path, 'utf8')
            }
          } else if (!ref.base) {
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
            calibration,
            drop,
          }
          const check = await page.evaluate(([s]) => window.__harness.checkSettings(s), [spec])
          row.options = check.options
          if (check.look) Object.assign((row.look ??= {}), { profileName: check.look.profileName, profileUuid: check.look.profileUuid, amount: check.look.profileAmount })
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

          if (row.problems.length > 0 && !args.allowMismatch) {
            row.status = 'not measured'
            continue
          }
          const result = await page.evaluate(([s]) => window.__harness.compareSample(s), [spec])
          row.status = row.problems.length > 0 ? 'measured despite problems' : 'measured'
          Object.assign(row, {
            mean: result.mean,
            p95: result.p95,
            meanLightness: { ...result.meanLightness, difference: result.meanLightness.render - result.meanLightness.reference },
            breakdown: result.breakdown,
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
    ['base', 'look', 'cal'].map((kind) => {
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
    drop,
    tuningOverrides: overrides,
    tuning: report.tuning,
    method: { decode: 'half size', framing: "camera's default crop", grain: 'off', longEdge: LONG_EDGE, downscale: 'box, whole factor, sRGB-encoded values', measure: 'CIEDE2000 on sRGB (D65) values, mean and 95th percentile; meanLightness: mean L*; breakdown: by thirds of the reference L*, and centre (middle half each way) and corners (fifths)' },
    summary,
    missingBase,
    rows,
  }
  writeFileSync(join(outDir, 'report.json'), JSON.stringify(out, null, 2))
  copyFileSync(join(outDir, 'report.json'), join(OUT_DIR, 'report.json'))

  const dropped = [...drop.look.map((g) => `look.${g}`), ...drop.profile.map((g) => `profile.${g}`), ...(drop.table ? ['table'] : [])]
  console.log(`\n${label}: order ${out.options?.order ?? '-'}, table ${out.options?.tablePosition ?? '-'}, seed ${out.options?.seed ?? '-'}, extraExposure ${extraExposure}, dropped ${dropped.join(' ') || 'nothing'}`)
  for (const r of rows) {
    console.log(
      `${r.reference.padEnd(34)} ${(r.status ?? '').padEnd(12)} mean ${fmt(r.mean)}  p95 ${fmt(r.p95)}  dL* ${fmt(r.meanLightness?.difference)}  lens profile ${r.lensProfile ? 'on' : 'off'}`,
    )
    const b = r.breakdown
    if (b) {
      const part = (s) => (s.mean === null ? '-' : `${fmt(s.mean)}/${fmt(s.lightnessDifference)} (${Math.round(s.fraction * 100)}%)`)
      console.log(`    mean/dL* shadows ${part(b.bands.shadows)}  midtones ${part(b.bands.midtones)}  highlights ${part(b.bands.highlights)}  centre ${part(b.regions.centre)}  corners ${part(b.regions.corners)}`)
    }
    for (const p of r.problems) console.log(`    problem: ${p}`)
  }
  for (const kind of ['base', 'look', 'cal']) {
    if (summary[kind].count) console.log(`${kind}: mean over ${summary[kind].count} = ${fmt(summary[kind].meanOfMeans)}, mean p95 = ${fmt(summary[kind].meanOfP95)}`)
  }
  console.log(`report: ${join(outDir, 'report.json')}`)
  if (rows.some((r) => r.mean === undefined)) process.exitCode = 1
}

const outDir = join(OUT_DIR, label)
mkdirSync(outDir, { recursive: true })
await main()
