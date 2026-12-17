// Stage 2 feasibility: how long the "sala di proiezione" strip (the opened photo rendered in every look) takes with
// the renderer as it is, and whether rendering from a reduced copy of the photo changes the thumbnails visibly.
// Measures in headless Chromium on this machine (a PC GPU, not the phone's), through the GPU harness, with a real
// sample photo and the real looks of tools/local.json; without it the script says so and exits.
//
//   node tools/stage2/thumbnails.mjs [--backend swiftshader|d3d11] [--raw DSC02047.ARW] [--quality | --quality-all]
//
// --backend: headless Chromium's default WebGL is SwiftShader, a software renderer on the CPU; d3d11 passes ANGLE's
// Direct3D 11 backend (Windows) so the PC's own GPU renders. --quality also measures the thumbnails' colour difference
// (on the --raw photo; --quality-all on every ARW in samplesDir). Long edges 320, 640, 960 and 1920 pixels: 320 and 640
// CSS pixels at a device pixel ratio of 1 and 3. Output: samples/stage2/thumbnails-<backend>.json (git-ignored) and a
// summary on the console. Results: docs/notes/2026-12-stage2-feasibility.md.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { local, root, withHarness } from '../../tests/gpu/serve.mjs'
import { readLook } from '../compare/readExportSettings.mjs'
import { indexSettingsFiles } from '../compare/settingsIndex.mjs'

const CINEMA_GROUP = "RNI CINEMA · Fotografia d'autore"
const LONG_EDGES = [320, 640, 960, 1920]
const OUT_DIR = join(root, 'samples', 'stage2')

const missing = ['presetsDir', 'rniDir', 'samplesDir', 'dcpPath'].filter((k) => !local?.[k] || !existsSync(local[k]))
if (missing.length > 0) {
  console.log(`skipped: tools/local.json lacks ${missing.join(', ')} (or the paths do not exist)`)
  process.exit(0)
}
const argv = process.argv.slice(2)
const raw = argv.includes('--raw') ? argv[argv.indexOf('--raw') + 1] : 'DSC02047.ARW'
if (!existsSync(join(local.samplesDir, raw))) {
  console.log(`skipped: ${raw} is not in samplesDir`)
  process.exit(0)
}
const qualityRaws = argv.includes('--quality-all') ? readdirSync(local.samplesDir).filter((f) => /\.arw$/i.test(f)).sort() : argv.includes('--quality') ? [raw] : []
const backend = argv.includes('--backend') ? argv[argv.indexOf('--backend') + 1] : 'swiftshader'
const LAUNCH = { swiftshader: {}, d3d11: { args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] } }
if (!(backend in LAUNCH)) {
  console.error(`unknown --backend ${backend}`)
  process.exit(2)
}

const index = indexSettingsFiles(local.presetsDir, local.rniDir)
const looks = index.looks
  .filter((l) => l.group === CINEMA_GROUP)
  .map((l) => {
    const preset = readFileSync(l.path, 'utf8')
    const uuid = readLook(preset)?.uuid
    const path = uuid ? index.profiles.get(uuid) : undefined
    if (uuid && !path) throw new Error(`film profile ${uuid} of a look not found`)
    return { preset, profile: path ? readFileSync(path, 'utf8') : null, profileUuid: uuid ?? null }
  })
const distinctProfiles = new Set(looks.map((l) => l.profileUuid)).size
console.log(`${looks.length} looks of the group, ${distinctProfiles} distinct film profiles; photo ${raw}`)

const sum = (list) => list.reduce((s, v) => s + v, 0)
const median = (list) => {
  const s = [...list].sort((a, b) => a - b)
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
}
const f = (v) => (v === undefined ? '-' : v.toFixed(1))

function summarise(run) {
  return run.sizes.map((s) => {
    const thumb = (t) => t.recipe + t.setRecipe + t.render + t.readBack
    const setup = s.setup.createRenderer + s.setup.setImage + s.setup.setCamera
    const row = {
      longEdge: s.longEdge,
      size: s.size,
      setup,
      setupParts: s.setup,
      first: setup + thumb(s.thumbs[0]),
      total: setup + sum(s.thumbs.map(thumb)),
      sums: Object.fromEntries(['recipe', 'setRecipe', 'render', 'readBack', 'drawImage', 'maps', 'passes', 'other'].map((k) => [k, s.thumbs[0][k] === undefined ? undefined : sum(s.thumbs.map((t) => t[k]))])),
      medians: Object.fromEntries(['recipe', 'setRecipe', 'render', 'readBack', 'drawImage', 'maps', 'passes', 'other'].map((k) => [k, s.thumbs[0][k] === undefined ? undefined : median(s.thumbs.map((t) => t[k]))])),
      mapsBuilt: s.thumbs.filter((t) => t.mapsBuilt).length,
      usingMaps: s.thumbs.filter((t) => t.usesMaps).length,
      exposures: [...new Set(s.thumbs.filter((t) => t.usesMaps).map((t) => t.exposure))].length,
      putImageMs: s.putImageMs,
      reduced: { resampleMs: s.reduced.resampleMs, total: s.reduced.resampleMs + sum(s.reduced.perThumb), median: median(s.reduced.perThumb), mapsBuilt: s.reduced.mapsBuilt },
    }
    return row
  })
}

const result = await withHarness(async (page) => {
  const bench = (mode) => page.evaluate((spec) => window.__harness.thumbnailBench(spec), { raw, looks, longEdges: LONG_EDGES, mode })
  const plain1 = await bench('plain')
  const plain2 = await bench('plain')
  const attributed = await bench('attributed')
  const quality = []
  for (const name of qualityRaws) {
    const q = await page.evaluate((spec) => window.__harness.thumbnailQuality(spec), { raw: name, looks, longEdges: LONG_EDGES })
    quality.push({ raw: name, ...q })
  }
  return { plain1, plain2, attributed, quality }
}, { launch: LAUNCH[backend] })

const out = {
  date: new Date().toISOString(),
  backend,
  command: `node tools/stage2/thumbnails.mjs ${argv.join(' ')}`.trim(),
  raw,
  looks: looks.length,
  distinctProfiles,
  gpu: result.plain1.gpu,
  userAgent: result.plain1.userAgent,
  decodeMs: [result.plain1.decodeMs, result.plain2.decodeMs, result.attributed.decodeMs],
  parseMs: [result.plain1.parseMs, result.plain2.parseMs],
  summary: { plain1: summarise(result.plain1), plain2: summarise(result.plain2), attributed: summarise(result.attributed) },
  quality: result.quality.map((q) => ({
    raw: q.raw,
    byLongEdge: LONG_EDGES.map((longEdge) => {
      const rows = q.rows.filter((r) => r.longEdge === longEdge)
      return {
        longEdge,
        direct: { meanOfMeans: sum(rows.map((r) => r.direct.mean)) / rows.length, maxMean: Math.max(...rows.map((r) => r.direct.mean)), meanP95: sum(rows.map((r) => r.direct.p95)) / rows.length },
        reduced: { meanOfMeans: sum(rows.map((r) => r.reduced.mean)) / rows.length, maxMean: Math.max(...rows.map((r) => r.reduced.mean)), meanP95: sum(rows.map((r) => r.reduced.p95)) / rows.length },
        reducedVsDirect: sum(rows.map((r) => r.reducedVsDirect)) / rows.length,
      }
    }),
  })),
  raw_runs: result,
}
mkdirSync(OUT_DIR, { recursive: true })
writeFileSync(join(OUT_DIR, `thumbnails-${backend}.json`), JSON.stringify(out, null, 2))

console.log(`GPU: ${out.gpu}; decode ${out.decodeMs.map(f).join(' / ')} ms; parse of all looks ${out.parseMs.map(f).join(' / ')} ms`)
for (const [name, rows] of Object.entries(out.summary)) {
  console.log(`\n${name}`)
  for (const r of rows) {
    console.log(
      `  ${r.longEdge}px (${r.size.join('x')}): setup ${f(r.setup)} (create ${f(r.setupParts.createRenderer)}, image ${f(r.setupParts.setImage)}, camera ${f(r.setupParts.setCamera)}); first ${f(r.first)}; total ${f(r.total)}; ` +
        `sums recipe ${f(r.sums.recipe)} setRecipe ${f(r.sums.setRecipe)} render ${f(r.sums.render)} readBack ${f(r.sums.readBack)} (drawImage instead ${f(r.sums.drawImage)}, putImageData ${f(r.putImageMs)})` +
        (r.sums.maps !== undefined ? ` [maps ${f(r.sums.maps)} passes ${f(r.sums.passes)} other ${f(r.sums.other)}]` : '') +
        `; maps built ${r.mapsBuilt}, looks using maps ${r.usingMaps} with ${r.exposures} distinct exposures; reduced copy: resample ${f(r.reduced.resampleMs)} total ${f(r.reduced.total)} maps built ${r.reduced.mapsBuilt}`,
    )
  }
}
for (const q of out.quality) {
  console.log(`\nquality ${q.raw}`)
  for (const r of q.byLongEdge) {
    console.log(`  ${r.longEdge}px: direct mean ${r.direct.meanOfMeans.toFixed(2)} (worst look ${r.direct.maxMean.toFixed(2)}, p95 ${r.direct.meanP95.toFixed(2)}); reduced mean ${r.reduced.meanOfMeans.toFixed(2)} (worst ${r.reduced.maxMean.toFixed(2)}, p95 ${r.reduced.meanP95.toFixed(2)}); reduced vs direct ${r.reducedVsDirect.toFixed(2)}`)
  }
}
