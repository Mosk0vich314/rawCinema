// End-to-end check of a deploy while the app is open: the first session after a new version must still open photos.
//
// Builds the app twice into a temporary folder: A as it is, B with the decoder worker changed, so that B's hashed
// worker file has another name, as after a library update (a change to the app's own code alone keeps the decoder's
// file names). A small server serves A, then B, as GitHub Pages would after a deploy. In headless Chromium:
//   idle:  A is open and controls the page; B is deployed; the user opens the app again. The page comes from A's
//          precache while B's service worker installs and waits; the app sees no photo open, says it reloads, and
//          reloads into B. Opening a raw file then works.
//   photo: A is open with a photo; B is deployed and found. B waits (no reload: the photo would be lost), the app says
//          the new version comes at the next start, and opening another raw file still works with A's decoder.
// Before the "prompt" strategy (autoUpdate), B took over at once, dropped A's precache, and A's page asked for its
// own worker file, which no longer existed: "Non riesco ad aprire questo file".
import http from 'node:http'
import { createReadStream, existsSync, mkdtempSync, readdirSync as readdir, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { chromium } from 'playwright'
import { syntheticDng } from '../gpu/syntheticDng.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const BASE = '/rawCinema/'
const DEFERRED = "È pronta una nuova versione: si attiverà alla prossima apertura dell'app."
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' }

class Failure extends Error {}
const check = (ok, what) => {
  if (!ok) throw new Failure(what)
}

/** Changes libraw-wasm's worker in the bundle only (node_modules is not touched). */
const changedWorker = {
  name: 'e2e-changed-decoder-worker',
  transform(code, id) {
    if (/libraw-wasm[\\/]dist[\\/]worker\.js$/.test(id)) return code + '\nself.__rawCinemaDeployB = 1;\n'
    return null
  },
}

async function buildInto(outDir, workerPlugins) {
  await build({ root: ROOT, logLevel: 'warn', build: { outDir, emptyOutDir: true }, worker: { format: 'es', plugins: () => workerPlugins } })
}

const DNG = syntheticDng({ width: 512, height: 384, black: 512, white: 16383, value: (r, c) => 512 + ((r + c) % 7) * 1500 })

async function openFile(page, name) {
  await page.getByLabel('File RAW da aprire').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: DNG })
  return Promise.race([
    page.getByRole('img', { name: 'Foto: ' + name }).waitFor({ timeout: 30_000 }).then(() => 'opened'),
    page.getByRole('alert').waitFor({ timeout: 30_000 }).then(async () => 'alert: ' + (await page.getByRole('alert').innerText())),
  ])
}

const entryScript = (page) => page.evaluate(() => [...document.scripts].map((s) => s.src).find((s) => /\/assets\/index-/.test(s)) ?? '')

async function scenario(browser, origin, serve, dirs, name) {
  serve.dir = dirs.a
  const context = await browser.newContext({ serviceWorkers: 'allow' })
  try {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(origin + BASE)
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready
      if (!navigator.serviceWorker.controller) await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }))
    })
    const scriptA = await entryScript(page)
    if (name === 'idle') {
      serve.dir = dirs.b
      await page.reload()
      // The notice ("Nuova versione: ricarico…") shows only for the moment before the reload.
      await page.waitForFunction((a) => [...document.scripts].some((s) => /\/assets\/index-/.test(s.src) && s.src !== a), scriptA, { timeout: 20_000 })
      await page.getByRole('button', { name: 'Apri una foto' }).waitFor()
      const outcome = await openFile(page, 'uno.dng')
      check(outcome === 'opened', 'idle: after the reload into the new version the photo did not open: ' + outcome)
    } else {
      check((await openFile(page, 'uno.dng')) === 'opened', 'photo: the photo did not open before the deploy')
      serve.dir = dirs.b
      // Finds B and waits until its service worker is installed, and a moment more for it to take over if it would.
      await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration()
        const found = new Promise((r) => reg.addEventListener('updatefound', r, { once: true }))
        await reg.update()
        await found
        const sw = reg.installing
        if (sw) {
          await new Promise((r) => {
            const done = () => ['installed', 'activated', 'redundant'].includes(sw.state) && r()
            sw.addEventListener('statechange', done)
            done()
          })
        }
        await new Promise((r) => setTimeout(r, 1000))
      })
      const outcome = await openFile(page, 'due.dng')
      check(outcome === 'opened', 'photo: after the deploy another photo did not open: ' + outcome)
      await page.getByText(DEFERRED).waitFor({ timeout: 20_000 })
      check((await entryScript(page)) === scriptA, 'photo: the page reloaded although a photo was open')
    }
    check(errors.length === 0, name + ': uncaught errors in the page: ' + errors.join('; '))
  } finally {
    await context.close()
  }
}

async function main() {
  const work = mkdtempSync(join(tmpdir(), 'rawcinema-update-'))
  const dirs = { a: join(work, 'a'), b: join(work, 'b') }
  const serve = { dir: dirs.a }
  const server = http.createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)
    const file = path.startsWith(BASE) ? join(serve.dir, path.slice(BASE.length) || 'index.html') : null
    if (!file || !existsSync(file) || statSync(file).isDirectory()) {
      res.statusCode = 404
      return res.end()
    }
    res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream')
    res.setHeader('Cache-Control', 'no-cache')
    createReadStream(file).pipe(res)
  })
  let browser = null
  const results = []
  try {
    await buildInto(dirs.a, [])
    await buildInto(dirs.b, [changedWorker])
    const worker = (dir) => readdir(join(dir, 'assets')).find((f) => /^worker-/.test(f))
    check(worker(dirs.a) !== worker(dirs.b), 'the two builds have the same decoder worker file: the check would prove nothing')
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    const origin = 'http://127.0.0.1:' + server.address().port
    browser = await chromium.launch()
    for (const name of ['idle', 'photo']) {
      const started = Date.now()
      try {
        await scenario(browser, origin, serve, dirs, name)
        results.push({ name, ok: true, ms: Date.now() - started })
      } catch (e) {
        results.push({ name, ok: false, ms: Date.now() - started, error: e.message.split('\n')[0] })
      }
    }
  } catch (e) {
    results.push({ name: 'setup', ok: false, error: e.message.split('\n')[0] })
  } finally {
    await browser?.close().catch(() => {})
    server.close()
    rmSync(work, { recursive: true, force: true })
  }
  for (const r of results) console.log((r.ok ? 'PASS' : 'FAIL') + '  update-' + r.name + ' (' + (r.ms ?? 0) + ' ms)' + (r.ok ? '' : ': ' + r.error))
  const ok = results.length === 2 && results.every((r) => r.ok)
  console.log(ok ? 'e2e update: all steps passed' : 'e2e update: FAILED')
  process.exitCode = ok ? 0 : 1
}

await main()
