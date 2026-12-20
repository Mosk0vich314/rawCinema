// End-to-end smoke check of the production build on a phone viewport (Galaxy S25 Ultra: 412 CSS px wide).
//
// Starts `vite preview` on dist/ (run `npm run build` first; `npm run e2e` does both), then in headless Chromium:
// opens the app, checks the layout fits the phone (no horizontal overflow or scrolling, controls at least 44 px tall),
// reloads offline through the service worker and finds the two buttons. When tools/local.json exists it goes on, still
// offline: imports the real film profiles, the RNI CINEMA looks and the camera profile from their folders (read in
// place, never copied), opens a sample photo in the sala, moves the strip to the first look, waits for it on the photo
// and for its frame, saves a screenshot of the sala and receives the exported JPEG as a download through the
// moviola ("Esporta" opens it, its own "Esporta" exports, "Torna alla sala" goes back; every export below goes the same
// way). In the moviola ("fotogramma") it takes moviola.png (the gates' names on one line), chooses 2.39 with bars and
// caption (the stage keeps the photo's shape, the picture is 2.39, the caption sits in the lower bar;
// moviola-bande.png), exports it (" 2.39.jpg", the framing's size, black top rows), drags the picture with the mouse
// (down: "Posizione del taglio" goes down, and stops at -100; across: it stays), exports again and finds the picture
// moved by the expected rows against the centred export, exports "Social" without bars or caption (long edge 2048,
// 2.39 wide), leaves the moviola with 2.39 chosen by "‹ Sala" and by the back button (the canvas back to the framing's
// shape, strip and card back, 2.39 chosen on opening again), reloads and finds 2.39 still chosen, checks the controls
// on a 360 px screen (moviola-360.png) and goes back to the neutral choice. In the banco it
// moves Esposizione, checks that the photo changed, saves screenshots of the banco (banco.png, and banco-bande.png with the
// Bande section open), saves the edit as a new look, finds it on the strip and deletes it again through the save
// sheet, leaving neither the look nor a draft behind. On the shelf it adds two made-up families of copies of an imported
// look, checks that the reel sheet leaves them out, opens the shelf (screenshot scaffale.png), puts a stock on the
// photo (screenshot scaffale-etichetta.png with its label), checks that the four buttons of the bottom bar fit the
// screen, taps the strip's centre frame to bring the card back and deletes the copies again. Then it puts a made-up
// stock on top of the look the strip rests on, with the shelf's switch: the chip names the stock, the card stays, the strip
// is not dimmed and the photo changes (screenshot sovrapposta.png); Intensità pellicola at 0 gives back the look alone
// and at 100 the stock again; the export is named after both and has the full size; the chip's button takes the stock off
// and the slider is Intensità again. Then it adds a
// second reel of copies of an imported look (in the browser's own storage, under made-up names), rests the strip far
// along the first reel and picks the second one: the strip must open on "Originale" with the photo back to the
// original (a jump the strip makes itself was once reported as the user's choice). Two steps cover developed photos:
// "developed" opens a JPEG the page draws itself (a gradient with four coloured blocks), checks the card's note, the
// strip's first frame, the export (a .jpg of the same size; screenshot sviluppata.png) and, in the banco's Luce
// section, the white-balance hint; "phone-files" runs only when tools/local.json also has phoneJpegPath and
// phoneDngPath naming existing files (a phone JPEG and the DNG of its Expert RAW mode): it opens each, checks the note
// and the export (the DNG's JPEG is 8160 pixels or less on its long edge and at least 4000) and prints the time each
// open and export took, never a file name or value. Any request to a host other than the preview server fails the
// check: nothing may leave the device.
//
// Environment:
//   RAWCINEMA_E2E_SHOTS=dir  where screenshots and the downloaded JPEG go (default: <os tmp>/rawcinema-e2e; they may
//                            show the user's photo, so they never go into the repository)
//   RAWCINEMA_E2E_PORT=n     port for the preview server (default 4174)
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const SHOTS = resolve(process.env.RAWCINEMA_E2E_SHOTS || join(tmpdir(), 'rawcinema-e2e'))
const PORT = Number(process.env.RAWCINEMA_E2E_PORT || 4174)
const HOST = `127.0.0.1:${PORT}`
const APP_URL = `http://${HOST}/rawCinema/`
const TIMEOUT = 30_000
const EXPORT_TIMEOUT = 180_000
/** Length of the dip that reveals a look on the photo (src/ui/sala/PhotoStage.tsx). */
const DIP_MS = 800
const DRY_MS = 500
const LOCAL_JSON = join(ROOT, 'tools', 'local.json')
const local = existsSync(LOCAL_JSON) ? JSON.parse(readFileSync(LOCAL_JSON, 'utf8')) : null
const CINEMA_GROUP = "RNI CINEMA · Fotografia d'autore"
/** The made-up reel the reel-switch step adds, its number of looks, and the frame of the first reel it rests on. */
const TEST_REEL = 'Bobina di prova'
const TEST_REEL_LOOKS = 20
const REST_FRAME = 30
/** How long the strip rests on a frame before its look goes on the photo (REST_MS in src/ui/sala/Sala.tsx). */
const REST_MS = 150
/** The camera's framing of the a6700 sample files, at full size. */
const FULL_SIZE = [5504, 4128]
/** The cards' notes for a developed photo and for the JPEG preview of a DNG (src/ui/sala/usePhotoSession.ts). */
const DEVELOPED_NOTE = 'Foto già sviluppata (JPEG): i look sono pensati per i RAW, qui la resa è indicativa.'
const PREVIEW_NOTE = "Questo DNG non si può ancora decodificare: uso l'anteprima JPEG che contiene."
const WHITE_HINT = 'Il bianco di una foto già sviluppata è deciso nel file'
/** The picture the developed step builds, and the long edge a DNG's preview export must have (inclusive range). */
const MADE_UP_JPEG = [1200, 900]
const PREVIEW_LONG_EDGE = [4000, 8160]
/** The look the banco step saves and deletes again. */
const TEST_LOOK = 'Prova e2e'
/** The made-up shelf families the shelf step adds: more stocks than SHELF_OPEN_ALL (src/ui/sala/ShelfSheet.tsx), so
 *  that the sheet opens only the first family. */
const TEST_FAMILY = 'Scaffale di prova'
const TEST_FAMILY_STOCKS = 40
const SECOND_FAMILY = 'Seconda famiglia'
const SECOND_FAMILY_STOCKS = 3
const TEST_STOCK = 'Pellicola 3'
/** The stock the stacking step puts on top of a look. It carries a setting of its own (a made-up value) so that it
 *  differs from the look it is a copy of. */
const OVER_STOCK = 'Pellicola sopra'
const OVER_VALUES = { Saturation: -60 }

/**
 * Waits until the photo shows the look asked for (aria-busy turns false) and the dip that brings it in has started
 * and ended: the dip's copy of the previous picture stays over the photo for DIP_MS + DRY_MS.
 */
async function waitForDip(page) {
  await page.waitForFunction(() => document.querySelector('[role="img"][aria-label^="Foto: "]')?.getAttribute('aria-busy') === 'false')
  const dip = page.locator('.sala-dip')
  await dip.waitFor({ state: 'attached', timeout: 2_000 })
  await dip.waitFor({ state: 'detached', timeout: DIP_MS + DRY_MS + 5_000 })
}

/** Runs fn(database) on the app's IndexedDB in the page and closes it afterwards. */
const inDatabase = (page, fn, arg) =>
  page.evaluate(
    async ({ source, arg }) => {
      const database = await new Promise((resolve, reject) => {
        const request = indexedDB.open('rawcinema')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const all = (store) =>
        new Promise((resolve, reject) => {
          const request = database.transaction(store, 'readonly').objectStore(store).getAll()
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      try {
        return await new Function('database', 'all', 'arg', `return (${source})(database, all, arg)`)(database, all, arg)
      } finally {
        database.close()
      }
    },
    { source: fn.toString(), arg },
  )

/** Ids of the stored looks with this title. */
const storedIds = (page, title) => inDatabase(page, async (_, all, t) => (await all('looks')).filter((l) => l.title === t).map((l) => l.id), title)

const storedCount = (page, store) => inDatabase(page, async (_, all, s) => (await all(s)).length, store)

/** Deletes the stored looks with this title whose ids are not in keep. */
const removeLooks = (page, title, keep) =>
  inDatabase(
    page,
    async (database, all, { t, keep }) => {
      const ids = (await all('looks')).filter((l) => l.title === t && !keep.includes(l.id)).map((l) => l.id)
      const tx = database.transaction('looks', 'readwrite')
      for (const id of ids) tx.objectStore('looks').delete(id)
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve
        tx.onerror = () => reject(tx.error)
      })
    },
    { t: title, keep },
  )

/** Stores copies of the first stored look with a film profile, each with the fields given (id, title, ..., and
 *  values: slider settings that replace the model's); resolves how many looks were stored before. */
const putLookCopies = (page, copies) =>
  inDatabase(
    page,
    async (database, all, copies) => {
      const looks = await all('looks')
      const model = looks.find((l) => l.profileUuid)
      const tx = database.transaction('looks', 'readwrite')
      // A copy's "values" are slider settings of its own, laid over the model's.
      for (const { values, ...copy } of copies) {
        const settings = values ? { ...model.settings, values: { ...model.settings.values, ...values } } : model.settings
        tx.objectStore('looks').put({ ...model, settings, ...copy })
      }
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve
        tx.onerror = () => reject(tx.error)
      })
      return looks.length
    },
    copies,
  )

/** Deletes the stored looks whose ids start with prefix. */
const removeLooksById = (page, prefix) =>
  inDatabase(
    page,
    async (database, all, prefix) => {
      const ids = (await all('looks')).filter((l) => l.id.startsWith(prefix)).map((l) => l.id)
      const tx = database.transaction('looks', 'readwrite')
      for (const id of ids) tx.objectStore('looks').delete(id)
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve
        tx.onerror = () => reject(tx.error)
      })
    },
    prefix,
  )

class Failure extends Error {}
const check = (ok, what) => {
  if (!ok) throw new Failure(what)
}

function xmpFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? xmpFiles(join(dir, e.name)) : e.name.toLowerCase().endsWith('.xmp') ? [join(dir, e.name)] : [],
  )
}

/** Paths of the user's real files to import, or null when tools/local.json or one of the folders is missing. */
function realFiles() {
  if (!local) return null
  const { rniDir, presetsDir, dcpPath, samplesDir } = local
  if (![rniDir, presetsDir, dcpPath, samplesDir].every((p) => p && existsSync(p))) return null
  const sample = readdirSync(samplesDir).filter((f) => /\.arw$/i.test(f)).sort()[0]
  if (!sample) return null
  const profiles = xmpFiles(rniDir).filter((p) => readFileSync(p, 'utf8').includes('PresetType="Look"'))
  const looks = xmpFiles(presetsDir).filter((p) => readFileSync(p, 'utf8').includes(CINEMA_GROUP))
  return { imports: [...profiles, ...looks, dcpPath], profiles: profiles.length, looks: looks.length, sample: join(samplesDir, sample) }
}

/** The phone's JPEG and DNG named in tools/local.json, or null when either key or file is missing. */
function phoneFiles() {
  const { phoneJpegPath, phoneDngPath } = local ?? {}
  if (!phoneJpegPath || !phoneDngPath || !existsSync(phoneJpegPath) || !existsSync(phoneDngPath)) return null
  return { jpeg: phoneJpegPath, dng: phoneDngPath }
}

/** Width and height in the frame header (SOF) of a baseline or progressive JPEG. */
function jpegSize(bytes) {
  check(bytes[0] === 0xff && bytes[1] === 0xd8, 'the download is not a JPEG')
  let at = 2
  while (at + 9 < bytes.length) {
    check(bytes[at] === 0xff, `JPEG marker expected at byte ${at}`)
    const marker = bytes[at + 1]
    const length = bytes.readUInt16BE(at + 2)
    if (marker >= 0xc0 && marker <= 0xc2) return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)]
    at += 2 + length
  }
  throw new Failure('no frame header in the JPEG')
}

/** Starts vite preview on dist/ and resolves once it answers. */
async function startPreview() {
  check(existsSync(join(ROOT, 'dist', 'index.html')), 'dist/ is missing: run npm run build first (npm run e2e does)')
  const vite = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
  const child = spawn(process.execPath, [vite, 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', (b) => (output += b))
  child.stderr.on('data', (b) => (output += b))
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Failure(`vite preview exited early:\n${output}`)
    try {
      if ((await fetch(APP_URL)).ok) return child
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  child.kill()
  throw new Failure(`vite preview did not answer on ${APP_URL}:\n${output}`)
}

async function main() {
  let preview = null
  let browser = null
  const results = []
  const shots = []
  const pageErrors = []
  const foreign = new Set()
  const real = realFiles()
  const phone = real ? phoneFiles() : null
  const expected = real ? 11 + (phone ? 1 : 0) : 3
  try {
    await mkdir(SHOTS, { recursive: true })
    preview = await startPreview()
    browser = await chromium.launch().catch((e) => {
      console.log('Chromium could not start; if it is not installed, run: npx playwright install chromium')
      throw e
    })
    const context = await browser.newContext({
      viewport: { width: 412, height: 892 },
      deviceScaleFactor: 3.5,
      isMobile: true,
      hasTouch: true,
      locale: 'it-IT',
      acceptDownloads: true,
      serviceWorkers: 'allow',
    })
    context.setDefaultTimeout(TIMEOUT)
    context.on('request', (req) => {
      const url = req.url()
      if (url.startsWith('data:') || url.startsWith('blob:')) return
      if (new URL(url).host !== HOST) foreign.add(new URL(url).host)
    })

    const page = await context.newPage()
    page.on('pageerror', (e) => pageErrors.push(e.message))
    const openButton = page.getByRole('button', { name: 'Apri una foto', exact: true })
    const exportButton = page.getByRole('button', { name: 'Esporta', exact: true })
    const libraryButton = page.getByRole('button', { name: 'Libreria', exact: true })
    const gates = page.getByRole('radiogroup', { name: 'Formato' })
    /** Opens the moviola with the bottom bar's "Esporta"; in it, exportButton is the moviola's own "Esporta". */
    const openMoviola = async () => {
      await exportButton.click()
      await gates.waitFor({ state: 'visible' })
    }
    /** Goes back from the moviola to the sala, whose strip shows again. */
    const closeMoviola = async () => {
      await page.getByRole('button', { name: 'Torna alla sala', exact: true }).click()
      await gates.waitFor({ state: 'detached' })
      await page.getByRole('listbox', { name: 'Pellicola dei look' }).waitFor({ state: 'visible' })
    }
    /** Exports the open photo through the moviola (opened unless it is open) and resolves the download. */
    const exportThroughMoviola = async () => {
      if (!(await gates.count())) await openMoviola()
      const [download] = await Promise.all([page.waitForEvent('download', { timeout: EXPORT_TIMEOUT }), exportButton.click()])
      return download
    }
    // Before a photo is open: the dark screen that opens one, and "Libreria" where "Esporta" will be.
    const buttonsShown = async () => {
      await openButton.waitFor({ state: 'visible' })
      await libraryButton.waitFor({ state: 'visible' })
    }

    let n = 0
    const step = async (name, fn) => {
      const started = Date.now()
      try {
        await fn()
        results.push({ name, ok: true, ms: Date.now() - started })
      } catch (e) {
        results.push({ name, ok: false, ms: Date.now() - started, error: e.message.split('\n')[0] })
        throw e
      } finally {
        const file = join(SHOTS, `${String(++n).padStart(2, '0')}-${name}.png`)
        await page.screenshot({ path: file, fullPage: true }).catch(() => {})
        shots.push(file)
      }
    }

    await step('open', async () => {
      await page.goto(APP_URL)
      await page.getByRole('heading', { name: 'rawCinema' }).waitFor({ state: 'visible' })
      await buttonsShown()
      check((await exportButton.count()) === 0, 'Esporta shows before a photo is open')
      const controlled = await page.evaluate(async () => {
        await navigator.serviceWorker.ready
        if (!navigator.serviceWorker.controller) {
          await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }))
        }
        return !!navigator.serviceWorker.controller
      })
      check(controlled, 'no service worker controls the page')
    })

    await step('phone-layout', async () => {
      const layout = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        small: [...document.querySelectorAll('button, select, input')]
          .filter((e) => e.getClientRects().length > 0)
          .map((e) => ({ what: e.getAttribute('aria-label') || e.textContent?.trim() || e.tagName, height: e.getBoundingClientRect().height }))
          .filter((c) => c.height < 44),
      }))
      check(layout.overflow <= 0, `the page is ${layout.overflow} px wider than the screen`)
      const scrolled = await page.evaluate(() => {
        window.scrollTo(10_000, 0)
        const x = window.scrollX
        window.scrollTo(0, 0)
        return x
      })
      check(scrolled === 0, `the page scrolls ${scrolled} px sideways`)
      check(layout.small.length === 0, `controls lower than 44 px: ${JSON.stringify(layout.small)}`)
    })

    await step('offline-reload', async () => {
      await context.setOffline(true)
      await page.reload()
      await buttonsShown()
      check(!(await page.evaluate(() => navigator.onLine)), 'the page still reports being online')
    })

    if (real) {
      await step('import-real-files', async () => {
        await page.getByLabel('Importa profili, look e profilo fotocamera').setInputFiles(real.imports)
        await page.getByText(/^Look aggiunti: \d+$/).waitFor({ state: 'visible', timeout: 120_000 })
        const counts = await page.locator('section[aria-label="Importazione"] li').allInnerTexts()
        check(counts.includes(`Profili pellicola: ${real.profiles}`), `profile count: ${counts.join(', ')}`)
        check(counts.includes(`Look aggiunti: ${real.looks}`), `look count: ${counts.join(', ')}`)
        check(counts.includes('Profili fotocamera: 1'), `camera profile count: ${counts.join(', ')}`)
      })

      await step('export-first-look', async () => {
        const name = real.sample.split(/[\\/]/).pop()
        await page.getByLabel('Foto da aprire').setInputFiles(real.sample)
        const strip = page.getByRole('listbox', { name: 'Pellicola dei look' })
        await strip.waitFor({ state: 'visible', timeout: 60_000 })
        const photo = page.getByRole('img', { name: `Foto: ${name}` })
        await photo.waitFor({ state: 'visible' })
        await strip.focus()
        await page.keyboard.press('ArrowRight')
        const cardTitle = page.getByRole('region', { name: 'Scheda del look' }).getByRole('heading', { level: 2 })
        await page.waitForFunction(
          () => {
            const heading = document.querySelector('section[aria-label="Scheda del look"] h2')
            return heading !== null && heading.textContent !== 'Originale'
          },
          null,
          { timeout: TIMEOUT },
        )
        const title = (await cardTitle.textContent()) ?? ''
        // The photo shows the card's look once the strip has rested on it (aria-busy turns false).
        await page.locator('[role="img"][aria-busy="false"]').waitFor({ state: 'attached' })
        await page.waitForFunction(
          () => document.querySelectorAll('[role="listbox"] [role="option"]')[1]?.getAttribute('data-rendered') === 'true',
          null,
          { timeout: 60_000 },
        )
        check(!(await page.getByText('Profilo pellicola mancante').count()), 'the first look reports its film profile missing')
        await page.waitForTimeout(DIP_MS + DRY_MS + 200) // the dip has ended and dried
        const sala = join(SHOTS, 'sala.png')
        await page.screenshot({ path: sala })
        shots.push(sala)
        const download = await exportThroughMoviola()
        const file = join(SHOTS, download.suggestedFilename())
        await download.saveAs(file)
        shots.push(file)
        check(download.suggestedFilename() === `${name.replace(/\.[^.]*$/, '')}-${title.replace(/[\\/:*?"<>|]/g, '').trim()}.jpg`, `file name ${download.suggestedFilename()}`)
        const size = jpegSize(await readFile(file))
        check([...size].sort().join('x') === [...FULL_SIZE].sort().join('x'), `the JPEG is ${size.join('x')}, not the full-size framing`)
        await page.getByText(`JPEG pronto: ${download.suggestedFilename()}`).waitFor({ state: 'visible', timeout: 60_000 })
        check(await exportButton.isEnabled(), "the moviola's Esporta stays disabled after the export")
        await closeMoviola()
        await page.getByRole('button', { name: "Apri un'altra foto", exact: true }).waitFor({ state: 'visible' })
        check(await exportButton.isEnabled(), 'Esporta stays disabled after the export')
      })

      await step('fotogramma', async () => {
        const name = real.sample.split(/[\\/]/).pop()
        const stem = name.replace(/\.[^.]*$/, '')
        const strip = page.getByRole('listbox', { name: 'Pellicola dei look' })
        const card = page.getByRole('region', { name: 'Scheda del look' })
        const title = (await card.getByRole('heading', { level: 2 }).textContent()) ?? ''
        const gate = (label) => gates.getByRole('radio', { name: label, exact: true })
        const toggle = (label) => page.getByRole('switch', { name: label, exact: true })
        const size = (label) => page.getByRole('radiogroup', { name: 'Dimensione' }).getByRole('radio', { name: label, exact: true })
        /** Turns a switch to on (true) or off (false) when it is not so already. */
        const turn = async (label, on) => {
          if ((await toggle(label).getAttribute('aria-checked')) !== String(on)) await toggle(label).click()
          check((await toggle(label).getAttribute('aria-checked')) === String(on), `"${label}" did not turn ${on ? 'on' : 'off'}`)
        }
        /** The boxes of the stage, the picture in it and the caption, in CSS pixels. */
        const boxes = () =>
          page.evaluate(() => {
            const box = (selector) => {
              const r = document.querySelector(selector)?.getBoundingClientRect()
              return r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } : null
            }
            const text = document.querySelector('.frame-caption span')
            return { stage: box('[data-testid="frame-stage"]'), picture: box('.frame-picture'), caption: box('.frame-caption span'), text: text?.textContent ?? null }
          })
        /** The exported JPEG decoded in the page: the brightest value in its top tenth and in its middle two fifths
         *  (a dark photo can have a black row anywhere, not a black band that wide). */
        const rows = (bytes) =>
          page.evaluate(async (base64) => {
            const binary = atob(base64)
            const data = new Uint8Array(binary.length)
            for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i)
            const bitmap = await createImageBitmap(new Blob([data], { type: 'image/jpeg' }))
            const w = 688
            const h = Math.round((bitmap.height * w) / bitmap.width)
            const context = new OffscreenCanvas(w, h).getContext('2d')
            context.drawImage(bitmap, 0, 0, w, h)
            const pixels = context.getImageData(0, 0, w, h).data
            const brightest = (y) => {
              let most = 0
              for (let x = 0; x < w; x++) most = Math.max(most, pixels[(y * w + x) * 4], pixels[(y * w + x) * 4 + 1], pixels[(y * w + x) * 4 + 2])
              return most
            }
            let top = 0
            for (let y = 0; y < Math.floor(h / 10); y++) top = Math.max(top, brightest(y))
            let middle = 0
            for (let y = Math.floor(h * 0.3); y < Math.ceil(h * 0.7); y++) middle = Math.max(middle, brightest(y))
            return { top, middle }
          }, bytes.toString('base64'))
        /** The exported JPEG decoded in the page at width w: the mean brightness of each row. */
        const rowMeans = (bytes, w) =>
          page.evaluate(
            async ([base64, width]) => {
              const binary = atob(base64)
              const data = new Uint8Array(binary.length)
              for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i)
              const bitmap = await createImageBitmap(new Blob([data], { type: 'image/jpeg' }))
              const h = Math.round((bitmap.height * width) / bitmap.width)
              const context = new OffscreenCanvas(width, h).getContext('2d')
              context.drawImage(bitmap, 0, 0, width, h)
              const pixels = context.getImageData(0, 0, width, h).data
              const means = []
              for (let y = 0; y < h; y++) {
                let sum = 0
                for (let x = 0; x < width; x++) {
                  const i = (y * width + x) * 4
                  sum += 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2]
                }
                means.push(sum / width)
              }
              return means
            },
            [bytes.toString('base64'), w],
          )
        /** How far apart the gates' names sit vertically, in CSS pixels (0: on one line). */
        const namesSpread = () =>
          page.evaluate(() => {
            const tops = [...document.querySelectorAll('.moviola-gate-name')].map((n) => n.getBoundingClientRect().top)
            return Math.max(...tops) - Math.min(...tops)
          })
        /** The photo's canvas: width / height of its drawing and of its box on the screen. */
        const canvasShape = () =>
          page.evaluate(() => {
            const canvas = document.querySelector('.sala-canvas')
            const box = canvas.getBoundingClientRect()
            return { drawn: canvas.width / canvas.height, shown: box.width / box.height }
          })
        const settle = () => page.waitForTimeout(400)
        try {
          await openMoviola()
          check(!(await strip.count()) && !(await card.count()), 'the strip or the card still shows in the moviola')
          await settle()
          const plainShot = join(SHOTS, 'moviola.png')
          await page.screenshot({ path: plainShot })
          shots.push(plainShot)
          const spread = await namesSpread()
          check(spread <= 0.5, `the gates' names are ${spread.toFixed(1)} px apart vertically at 412 px`)

          await gate('2.39').click()
          await turn('Bande nere', true)
          await turn('Didascalia', true)
          await settle()
          const shown = await boxes()
          check(shown.stage && shown.picture, 'the stage or its picture is missing')
          const framing = FULL_SIZE[0] / FULL_SIZE[1]
          const stageRatio = shown.stage.width / shown.stage.height
          const pictureRatio = shown.picture.width / shown.picture.height
          check(Math.abs(stageRatio / framing - 1) < 0.01, `the stage is ${stageRatio.toFixed(3)} wide for 1 high, not the photo's ${framing.toFixed(3)}`)
          check(Math.abs(pictureRatio / 2.39 - 1) < 0.01, `the picture is ${pictureRatio.toFixed(3)} wide for 1 high, not 2.39`)
          check(shown.picture.top - shown.stage.top > 1 && shown.stage.bottom - shown.picture.bottom > 1, 'no bars above and below the picture')
          check(Math.abs(shown.picture.top - shown.stage.top - (shown.stage.bottom - shown.picture.bottom)) <= 2, 'the bars differ')
          check(shown.caption !== null && (await page.locator('.frame-caption span').isVisible()), 'the caption is not shown')
          check(shown.text?.startsWith(title.toUpperCase()), 'the caption does not read the look\'s title')
          const middle = (shown.caption.top + shown.caption.bottom) / 2
          check(middle > shown.picture.bottom && middle < shown.stage.bottom, 'the caption is not in the lower bar')
          check(shown.caption.left >= shown.stage.left && shown.caption.right <= shown.stage.right, 'the caption leaves the stage')
          const barsShot = join(SHOTS, 'moviola-bande.png')
          await page.screenshot({ path: barsShot })
          shots.push(barsShot)

          const framed = await exportThroughMoviola()
          const framedFile = join(SHOTS, 'moviola-esportata.jpg')
          await framed.saveAs(framedFile)
          shots.push(framedFile)
          check(framed.suggestedFilename().startsWith(stem + '-') && framed.suggestedFilename().endsWith(' 2.39.jpg'), `file name ${framed.suggestedFilename()}`)
          const framedBytes = await readFile(framedFile)
          const framedSize = jpegSize(framedBytes)
          check(framedSize.join('x') === FULL_SIZE.join('x'), `the JPEG with bars is ${framedSize.join('x')}, not the framing's ${FULL_SIZE.join('x')}`)
          const decoded = await rows(framedBytes)
          check(decoded.top <= 8, `the top rows are not black (brightest ${decoded.top})`)
          check(decoded.middle > 16, `the middle of the picture is black (brightest ${decoded.middle})`)
          await page.getByText(`JPEG pronto: ${framed.suggestedFilename()}`).waitFor({ state: 'visible', timeout: 60_000 })
          check(await gates.isVisible(), 'the moviola closed after the export')
          check(await page.locator('[data-testid="frame-stage"]').isVisible(), 'the stage did not come back after the export')

          // Dragging the picture along the cut axis moves the cut: down shows what is higher in the photo, so the
          // position goes down, and it stops at -100; a drag across the axis changes nothing.
          const position = page.getByRole('slider', { name: 'Posizione del taglio', exact: true })
          const positionNow = async () => Number(await position.inputValue())
          /** Drags the mouse from the middle of the picture by dx, dy CSS pixels. */
          const drag = async (dx, dy) => {
            const { picture } = await boxes()
            const [x, y] = [picture.left + picture.width / 2, picture.top + picture.height / 2]
            await page.mouse.move(x, y)
            await page.mouse.down()
            await page.mouse.move(x + dx, y + dy, { steps: 10 })
            await page.mouse.up()
          }
          check((await positionNow()) === 0, `the cut is not centred after the export (${await positionNow()})`)
          await drag(0, 12)
          const nudged = await positionNow()
          check(nudged < 0 && nudged > -100, `a short drag down left the position at ${nudged}`)
          await drag(80, 0)
          check((await positionNow()) === nudged, `a drag across the axis moved the position from ${nudged} to ${await positionNow()}`)
          const pictureHeight = (await boxes()).picture.height
          await drag(0, 3 * pictureHeight)
          check((await positionNow()) === -100, `a long drag down left the position at ${await positionNow()}, not -100`)
          await drag(0, 2 * pictureHeight)
          check((await positionNow()) === -100, `a drag down past the limit left the position at ${await positionNow()}`)

          // At -100 the file's picture starts at the framing's top: its rows are those of the centred export moved
          // down by half the height the format cuts away. The row means of the two files are compared over the
          // picture at every shift, and the best one must be that one.
          const shifted = await exportThroughMoviola()
          const shiftedFile = join(SHOTS, 'moviola-spostata.jpg')
          await shifted.saveAs(shiftedFile)
          shots.push(shiftedFile)
          await page.getByText(`JPEG pronto: ${shifted.suggestedFilename()}`).waitFor({ state: 'visible', timeout: 60_000 })
          const shiftedBytes = await readFile(shiftedFile)
          check(jpegSize(shiftedBytes).join('x') === FULL_SIZE.join('x'), 'the moved export has another size')
          const width = 688
          const k = width / FULL_SIZE[0]
          const kept = Math.min(FULL_SIZE[1], Math.round(FULL_SIZE[0] / 2.39))
          const picTop = 2 * Math.round((FULL_SIZE[1] - kept) / 4)
          const expected = ((FULL_SIZE[1] - kept) / 2) * k
          const [centredRows, shiftedRows] = await Promise.all([rowMeans(framedBytes, width), rowMeans(shiftedBytes, width)])
          const [from, to] = [Math.ceil(picTop * k) + 2, Math.floor((picTop + kept) * k) - 2]
          const differenceAt = (s) => {
            let sum = 0
            let n = 0
            for (let y = Math.max(from, from + s); y < Math.min(to, to + s); y++) {
              sum += Math.abs(shiftedRows[y] - centredRows[y - s])
              n++
            }
            return sum / n
          }
          const reach = Math.round(1.5 * expected)
          let best = -reach
          for (let s = -reach; s <= reach; s++) if (differenceAt(s) < differenceAt(best)) best = s
          check(
            Math.abs(best - expected) <= 3,
            `the moved picture matches the centred one ${best} rows lower, not ${expected.toFixed(1)}`,
          )
          check(differenceAt(0) > 2 * differenceAt(best), 'the moved export hardly differs from the centred one')

          await size('Social').click()
          await turn('Bande nere', false)
          await turn('Didascalia', false)
          const social = await exportThroughMoviola()
          const socialFile = join(SHOTS, 'moviola-social.jpg')
          await social.saveAs(socialFile)
          shots.push(socialFile)
          const socialSize = jpegSize(await readFile(socialFile))
          check(Math.max(...socialSize) === 2048, `the Social JPEG is ${socialSize.join('x')}, its long edge not 2048`)
          check(Math.abs(socialSize[0] / socialSize[1] / 2.39 - 1) < 0.01, `the Social JPEG is ${socialSize.join('x')}, not 2.39`)
          await page.getByText(`JPEG pronto: ${social.suggestedFilename()}`).waitFor({ state: 'visible', timeout: 60_000 })

          // Leaving the moviola with 2.39 still chosen gives the sala its camera framing back, the strip and the card,
          // by "‹ Sala" and by the back button; opening it again shows 2.39.
          for (const leave of ['top bar', 'back button']) {
            if (leave === 'top bar') {
              await closeMoviola()
            } else {
              await page.goBack()
              await gates.waitFor({ state: 'detached' })
              await strip.waitFor({ state: 'visible' })
            }
            await settle()
            const shape = await canvasShape()
            check(Math.abs(shape.drawn / framing - 1) < 0.01, `after the ${leave} the photo is drawn ${shape.drawn.toFixed(3)} wide`)
            check(Math.abs(shape.shown / framing - 1) < 0.01, `after the ${leave} the photo shows ${shape.shown.toFixed(3)} wide`)
            check((await strip.isVisible()) && (await card.isVisible()), `the strip or the card is not back after the ${leave}`)
            await openMoviola()
            check((await gate('2.39').getAttribute('aria-checked')) === 'true', `"2.39" is not chosen on opening after the ${leave}`)
          }
          // The caption on again, for the reload below.
          await turn('Didascalia', true)

          // The choice is remembered on the device.
          await page.reload()
          await page.getByLabel('Foto da aprire').setInputFiles(real.sample)
          await strip.waitFor({ state: 'visible', timeout: 60_000 })
          // Back on the first look, so that the caption can be switched (and is switched off again below).
          await strip.focus()
          await page.keyboard.press('ArrowRight')
          await page.waitForFunction(() => {
            const heading = document.querySelector('section[aria-label="Scheda del look"] h2')
            return heading !== null && heading.textContent !== 'Originale'
          })
          await page.locator('[role="img"][aria-busy="false"]').waitFor({ state: 'attached' })
          await openMoviola()
          check((await gate('2.39').getAttribute('aria-checked')) === 'true', '"2.39" is not chosen after a reload')
          check((await toggle('Didascalia').getAttribute('aria-checked')) === 'true', '"Didascalia" is not on after a reload')
          check((await size('Social').getAttribute('aria-checked')) === 'true', '"Social" is not chosen after a reload')

          // On a 360 px screen every control is on the screen, uncovered, and the rows do not overlap.
          await page.setViewportSize({ width: 360, height: 760 })
          await turn('Bande nere', true)
          await settle()
          const narrow = await page.evaluate(() => {
            const all = [
              ...document.querySelectorAll('.moviola-gate, .moviola-switch, .moviola-size, .moviola-position input, .moviola-export, .moviola-top button'),
            ]
            const width = document.documentElement.clientWidth
            const height = window.innerHeight
            const problems = []
            for (const el of all) {
              el.scrollIntoView({ block: 'nearest' })
              const r = el.getBoundingClientRect()
              const what = el.getAttribute('aria-label') || el.textContent.trim() || el.className
              if (r.left < 0 || r.right > width || r.top < 0 || r.bottom > height) problems.push(`${what} leaves the screen`)
              const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)
              if (!hit || !(el === hit || el.contains(hit))) problems.push(`${what} is covered`)
              if (el.scrollWidth > el.clientWidth + 1) problems.push(`${what} is cut`)
            }
            const tops = []
            for (const name of document.querySelectorAll('.moviola-gate-name')) {
              if (name.scrollWidth > name.clientWidth + 1) problems.push(`${name.textContent} is cut`)
              tops.push(name.getBoundingClientRect().top)
            }
            if (Math.max(...tops) - Math.min(...tops) > 0.5) problems.push("the gates' names are not on one line")
            const rows = (selector) => [...document.querySelectorAll(selector)].map((el) => el.getBoundingClientRect())
            for (const row of [rows('.moviola-gate'), rows('.moviola-size')]) {
              row.forEach((r, i) => {
                if (i > 0 && r.left < row[i - 1].right - 0.5) problems.push('two buttons of a row overlap')
              })
            }
            return { problems, overflow: document.documentElement.scrollWidth - width }
          })
          check(narrow.overflow <= 0, `the moviola is ${narrow.overflow} px wider than a 360 px screen`)
          check(narrow.problems.length === 0, `at 360 px: ${narrow.problems.join('; ')}`)
          const narrowShot = join(SHOTS, 'moviola-360.png')
          await page.screenshot({ path: narrowShot })
          shots.push(narrowShot)
          await page.setViewportSize({ width: 412, height: 892 })

          // Back to the neutral choice, so that the exports of the steps after this one keep the camera's framing.
          await gate('Originale').click()
          await size('Piena').click()
          await turn('Bande nere', false)
          await turn('Didascalia', false)
          await closeMoviola()
          check(await strip.isVisible(), 'the strip is not back in the sala')
          check(await card.isVisible(), 'the card is not back in the sala')
        } finally {
          await page.setViewportSize({ width: 412, height: 892 }).catch(() => {})
          await page.evaluate(() => localStorage.removeItem('rawcinema.frame')).catch(() => {})
        }
      })

      // The photo that is open is a developed one or a DNG's preview from here to the end of the next two steps: the
      // card says so, the strip draws a first frame, the export ends in a .jpg. Each opens its photo under a neutral
      // name.
      const stripBox = page.getByRole('listbox', { name: 'Pellicola dei look' })
      const card = page.getByRole('region', { name: 'Scheda del look' })
      /** Opens a file through the sala's input and returns the milliseconds until the photo and its strip are up. */
      const openDeveloped = async (file, name, note) => {
        const started = Date.now()
        await page.getByLabel('Foto da aprire').setInputFiles(file)
        await page.getByRole('img', { name: `Foto: ${name}` }).waitFor({ state: 'visible', timeout: 120_000 })
        await stripBox.waitFor({ state: 'visible', timeout: 60_000 })
        await page.waitForFunction(
          () => document.querySelector('[role="listbox"] [role="option"]')?.getAttribute('data-rendered') === 'true',
          null,
          { timeout: 60_000 },
        )
        const opened = Date.now() - started
        await card.getByText(note).waitFor({ state: 'visible' })
        await page.locator('[role="img"][aria-busy="false"]').waitFor({ state: 'attached' })
        return opened
      }
      /** Exports the open photo; returns the saved file, the name the browser suggested and the milliseconds taken. */
      const exportOpen = async (saveAs) => {
        await openMoviola()
        const started = Date.now()
        const download = await exportThroughMoviola()
        const file = join(SHOTS, saveAs)
        await download.saveAs(file)
        shots.push(file)
        const ms = Date.now() - started
        await page.getByText(`JPEG pronto: ${download.suggestedFilename()}`).waitFor({ state: 'visible', timeout: 60_000 })
        check(await exportButton.isEnabled(), "the moviola's Esporta stays disabled after the export")
        await closeMoviola()
        check(await exportButton.isEnabled(), 'Esporta stays disabled after the export')
        return { file, name: download.suggestedFilename(), ms }
      }
      /** Puts the sample ARW back on the screen for the steps that follow. */
      const reopenSample = async () => {
        await page.getByLabel('Foto da aprire').setInputFiles(real.sample)
        await page.getByRole('img', { name: `Foto: ${real.sample.split(/[\\/]/).pop()}` }).waitFor({ state: 'visible', timeout: 60_000 })
        await stripBox.waitFor({ state: 'visible', timeout: 60_000 })
        await page.locator('[role="img"][aria-busy="false"]').waitFor({ state: 'attached' })
      }

      await step('developed', async () => {
        const [width, height] = MADE_UP_JPEG
        const base64 = await page.evaluate(
          async ([w, h]) => {
            const canvas = document.createElement('canvas')
            canvas.width = w
            canvas.height = h
            const g = canvas.getContext('2d')
            const gradient = g.createLinearGradient(0, 0, w, h)
            gradient.addColorStop(0, '#202830')
            gradient.addColorStop(1, '#e8e0d0')
            g.fillStyle = gradient
            g.fillRect(0, 0, w, h)
            const blocks = ['#c03020', '#30a040', '#2040c0', '#e0c020']
            blocks.forEach((colour, i) => {
              g.fillStyle = colour
              g.fillRect(100 + i * 260, 300, 200, 300)
            })
            const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9))
            const url = await new Promise((resolve) => {
              const reader = new FileReader()
              reader.onload = () => resolve(reader.result)
              reader.readAsDataURL(blob)
            })
            return url.split(',')[1]
          },
          [width, height],
        )
        const name = 'sviluppata-e2e.jpg'
        const opened = await openDeveloped({ name, mimeType: 'image/jpeg', buffer: Buffer.from(base64, 'base64') }, name, DEVELOPED_NOTE)
        await page.waitForTimeout(DIP_MS + DRY_MS + 200)
        const shot = join(SHOTS, 'sviluppata.png')
        await page.screenshot({ path: shot })
        shots.push(shot)
        const exported = await exportOpen('sviluppata-esportata.jpg')
        check(exported.name.startsWith('sviluppata-e2e-') && exported.name.endsWith('.jpg'), `file name ${exported.name}`)
        const size = jpegSize(await readFile(exported.file))
        check(size.join('x') === MADE_UP_JPEG.join('x'), `the JPEG is ${size.join('x')}, not ${MADE_UP_JPEG.join('x')}`)
        console.log(`developed: open ${opened} ms, export ${exported.ms} ms`)

        await page.getByRole('button', { name: 'Banco', exact: true }).click()
        const tabs = page.getByRole('tablist', { name: 'Sezioni del banco' })
        await tabs.waitFor({ state: 'visible' })
        await tabs.getByRole('tab', { name: 'Luce', exact: true }).click()
        await page.getByText(WHITE_HINT).waitFor({ state: 'visible' })
        await page.getByRole('button', { name: '‹ Sala', exact: true }).click()
        await stripBox.waitFor({ state: 'visible' })
        await reopenSample()
      })

      if (phone) {
        await step('phone-files', async () => {
          // Neutral copies in the screenshot folder, outside the repository, so that no file name reaches the page, the
          // log or a failure message; removed at the end.
          const jpeg = join(SHOTS, 'phone-jpeg.jpg')
          const dng = join(SHOTS, 'phone-dng.dng')
          try {
            await copyFile(phone.jpeg, jpeg)
            await copyFile(phone.dng, dng)
            const jpegOpened = await openDeveloped(jpeg, 'phone-jpeg.jpg', DEVELOPED_NOTE)
            const jpegExport = await exportOpen('phone-jpeg-esportata.jpg')
            check(jpegExport.name.startsWith('phone-jpeg-') && jpegExport.name.endsWith('.jpg'), 'the phone JPEG export is not named after the photo')
            console.log(`phone-files: JPEG open ${jpegOpened} ms, export ${jpegExport.ms} ms`)

            const dngOpened = await openDeveloped(dng, 'phone-dng.dng', PREVIEW_NOTE)
            const dngExport = await exportOpen('phone-dng-esportata.jpg')
            check(dngExport.name.startsWith('phone-dng-') && dngExport.name.endsWith('.jpg'), 'the phone DNG export is not named after the photo')
            const [w, h] = jpegSize(await readFile(dngExport.file))
            const long = Math.max(w, h)
            check(long >= PREVIEW_LONG_EDGE[0] && long <= PREVIEW_LONG_EDGE[1], `the DNG's JPEG has a long edge of ${long} px`)
            console.log(`phone-files: DNG open ${dngOpened} ms, export ${dngExport.ms} ms, long edge ${long} px`)
            await reopenSample()
          } finally {
            await Promise.all([jpeg, dng].map((f) => rm(f, { force: true })))
          }
        })
      }

      await step('banco', async () => {
        const strip = page.getByRole('listbox', { name: 'Pellicola dei look' })
        const tabs = page.getByRole('tablist', { name: 'Sezioni del banco' })
        const sheet = page.getByRole('dialog', { name: 'Salva il look' })
        const selected = () => page.evaluate(() => document.querySelector('[role="listbox"] [aria-selected="true"]')?.getAttribute('aria-label'))
        const before = await storedIds(page, TEST_LOOK)
        try {
          await page.getByRole('button', { name: 'Banco', exact: true }).click()
          await tabs.waitFor({ state: 'visible' })
          check(!(await strip.count()), 'the strip still shows in the banco')
          const layout = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
          check(layout <= 0, `the banco is ${layout} px wider than the screen`)
          await tabs.getByRole('tab', { name: 'Luce', exact: true }).click()
          // The photo is smaller in the banco: let it settle before taking the picture to compare with.
          await page.waitForTimeout(300)
          const canvas = page.locator('.sala-canvas')
          const unchanged = await canvas.screenshot()
          const exposure = page.getByRole('slider', { name: 'Tono Esposizione', exact: true })
          await exposure.focus()
          for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight')
          const deadline = Date.now() + TIMEOUT
          let changed = false
          while (!changed && Date.now() < deadline) {
            await page.waitForTimeout(100)
            changed = !(await canvas.screenshot()).equals(unchanged)
          }
          check(changed, 'the photo did not change after moving Esposizione')
          const bancoShot = join(SHOTS, 'banco.png')
          await page.screenshot({ path: bancoShot })
          shots.push(bancoShot)
          await tabs.getByRole('tab', { name: 'Bande', exact: true }).click()
          await page.getByRole('radiogroup', { name: 'Bande di colore' }).waitFor({ state: 'visible' })
          const bandsShot = join(SHOTS, 'banco-bande.png')
          await page.screenshot({ path: bandsShot })
          shots.push(bandsShot)

          await page.getByRole('button', { name: 'Salva', exact: true }).click()
          await sheet.getByLabel('Titolo').fill(TEST_LOOK)
          await sheet.getByRole('button', { name: 'Salva come nuovo look', exact: true }).click()
          await tabs.waitFor({ state: 'detached' })
          await strip.waitFor({ state: 'visible' })
          await page.waitForFunction((title) => document.querySelector('[role="listbox"] [aria-selected="true"]')?.getAttribute('aria-label') === title, TEST_LOOK)
          check((await storedIds(page, TEST_LOOK)).length === before.length + 1, `"${TEST_LOOK}" was not stored`)

          await page.getByRole('button', { name: 'Banco', exact: true }).click()
          await tabs.waitFor({ state: 'visible' })
          await page.getByRole('button', { name: 'Salva', exact: true }).click()
          await sheet.getByRole('button', { name: 'Elimina questo look', exact: true }).click()
          await sheet.getByRole('button', { name: 'Elimina', exact: true }).click()
          await strip.waitFor({ state: 'visible' })
          await page.waitForFunction(() => document.querySelector('[role="listbox"] [aria-selected="true"]')?.getAttribute('aria-label') === 'Originale')
          check((await selected()) === 'Originale', 'the strip is not back on "Originale" after the delete')
          check((await storedIds(page, TEST_LOOK)).length === before.length, `"${TEST_LOOK}" is still stored after the delete`)
          // The edit was saved as a new look, so no draft may stay behind on the first look (drafts are written after 400 ms).
          await page.waitForTimeout(600)
          check((await storedCount(page, 'drafts')) === 0, 'a draft stayed behind after saving it as a new look')
        } finally {
          // A failed step must not leave its look behind for the steps after it, or for a second run in this browser.
          await removeLooks(page, TEST_LOOK, before).catch(() => {})
        }
      })

      await step('shelf', async () => {
        const footer = page.locator('footer.sala-bottom')
        const strip = page.getByRole('listbox', { name: 'Pellicola dei look' })
        const shelfButton = page.getByRole('button', { name: 'Scaffale', exact: true })
        const label = page.getByRole('region', { name: 'Etichetta della pellicola' })
        const card = page.getByRole('region', { name: 'Scheda del look' })
        try {
          // Two families of copies of an imported look, undated, written straight into the app's storage.
          const copies = [
            ...Array.from({ length: TEST_FAMILY_STOCKS }, (_, i) => ({ id: 'e2e-shelf-' + i, title: 'Pellicola ' + (i + 1), year: null, group: TEST_FAMILY })),
            ...Array.from({ length: SECOND_FAMILY_STOCKS }, (_, i) => ({ id: 'e2e-shelf-b-' + i, title: 'Pellicola B' + (i + 1), year: null, group: SECOND_FAMILY })),
          ]
          await putLookCopies(page, copies)
          await page.reload()
          await page.getByLabel('Foto da aprire').setInputFiles(real.sample)
          await strip.waitFor({ state: 'visible', timeout: 60_000 })
          await page.locator('[role="img"][aria-busy="false"]').waitFor({ state: 'attached' })
          await shelfButton.waitFor({ state: 'visible' })

          await footer.locator('button').first().click()
          const reels = page.getByRole('dialog', { name: 'Bobine' })
          await reels.waitFor({ state: 'visible' })
          const reelNames = await reels.locator('.sala-sheet-name').allTextContents()
          check(!reelNames.includes(TEST_FAMILY) && !reelNames.includes(SECOND_FAMILY), `the reel sheet lists a shelf family: ${reelNames.length} reels`)
          await page.keyboard.press('Escape')
          await reels.waitFor({ state: 'detached' })

          // The frame in the middle of the strip, read while it is still marked: the stock takes the mark away.
          const centred = await strip.locator('[role="option"][aria-selected="true"]').getAttribute('aria-label')
          await shelfButton.click()
          const shelf = page.getByRole('dialog', { name: 'Scaffale delle pellicole' })
          await shelf.waitFor({ state: 'visible' })
          const families = await shelf.locator('details').evaluateAll((all) =>
            all.map((d) => ({ name: d.querySelector('.sala-shelf-family-name')?.textContent, open: d.open })),
          )
          check(
            JSON.stringify(families) === JSON.stringify([{ name: TEST_FAMILY, open: true }, { name: SECOND_FAMILY, open: false }]),
            `the shelf's families: ${JSON.stringify(families)}`,
          )
          await page.waitForTimeout(300) // the sheet has risen
          const shelfShot = join(SHOTS, 'scaffale.png')
          await page.screenshot({ path: shelfShot })
          shots.push(shelfShot)

          await shelf.getByRole('button', { name: TEST_STOCK, exact: true }).click()
          await shelf.waitFor({ state: 'detached' })
          await label.waitFor({ state: 'visible' })
          const labelTitle = await label.getByRole('heading', { level: 2 }).textContent()
          check(labelTitle === TEST_STOCK, `the label shows "${labelTitle}", not "${TEST_STOCK}"`)
          await waitForDip(page)
          const labelShot = join(SHOTS, 'scaffale-etichetta.png')
          await page.screenshot({ path: labelShot })
          shots.push(labelShot)

          const bar = await footer.locator('button').evaluateAll((all) =>
            all.map((b) => {
              const r = b.getBoundingClientRect()
              return { text: b.textContent.trim(), left: r.left, right: r.right, cut: b.scrollWidth > b.clientWidth }
            }),
          )
          const width = await page.evaluate(() => document.documentElement.clientWidth)
          check(bar.length === 4, `the bottom bar holds ${bar.length} buttons, not 4`)
          check(bar.every((b) => b.left >= 0 && b.right <= width), `a bottom bar button leaves the screen: ${JSON.stringify(bar.map((b) => [b.left, b.right]))}`)
          check(bar.every((b, i) => i === 0 || b.left >= bar[i - 1].right - 0.5), `bottom bar buttons overlap: ${JSON.stringify(bar.map((b) => [b.left, b.right]))}`)
          // The reel name may end in an ellipsis; the three fixed labels may not.
          const cut = bar.slice(1).filter((b) => b.cut).map((b) => b.text)
          check(cut.length === 0, `bottom bar labels cut: ${cut.join(', ')}`)

          // The mounted frame nearest the middle of the strip, wherever along the reel the strip rests.
          const middle = await strip.evaluate((list) => {
            const box = list.getBoundingClientRect()
            const mid = box.left + box.width / 2
            const off = [...list.querySelectorAll('[role="option"]')].map((o) => {
              const r = o.getBoundingClientRect()
              return Math.abs(r.left + r.width / 2 - mid)
            })
            return off.indexOf(Math.min(...off))
          })
          const frame = strip.getByRole('option').nth(middle)
          const tapped = await frame.getAttribute('aria-label')
          check(tapped === centred, `the frame in the middle is "${tapped}", not "${centred}" as before the stock`)
          await frame.click()
          await card.waitFor({ state: 'visible' })
          check(!(await label.count()), 'the label still shows after a tap on the centre frame')
          check((await frame.getAttribute('aria-selected')) === 'true', 'the tapped centre frame is not marked')
          await waitForDip(page)
        } finally {
          // The steps after this one, and a second run in this browser, find the library as it was.
          await removeLooksById(page, 'e2e-shelf-').catch(() => {})
        }
      })

      await step('stack', async () => {
        const footer = page.locator('footer.sala-bottom')
        const strip = page.getByRole('listbox', { name: 'Pellicola dei look' })
        const shelfButton = page.getByRole('button', { name: 'Scaffale', exact: true })
        const card = page.getByRole('region', { name: 'Scheda del look' })
        const label = page.getByRole('region', { name: 'Etichetta della pellicola' })
        const chip = page.getByText(/^sopra: /)
        const canvas = page.locator('.sala-canvas')
        // The photo shows what it should: nothing is being drawn and the dip, if one ran, has ended.
        const settled = async () => {
          await page.waitForFunction(() => document.querySelector('[role="img"][aria-label^="Foto: "]')?.getAttribute('aria-busy') === 'false')
          await page.locator('.sala-dip').waitFor({ state: 'detached', timeout: DIP_MS + DRY_MS + 5_000 })
          await page.waitForTimeout(200)
        }
        // Takes the picture of the photo until it is (or is not) the one given, for up to TIMEOUT.
        const photoIs = async (picture, same) => {
          const deadline = Date.now() + TIMEOUT
          for (;;) {
            await settled()
            const now = await canvas.screenshot()
            if (now.equals(picture) === same) return true
            if (Date.now() > deadline) return false
            await page.waitForTimeout(200)
          }
        }
        try {
          await putLookCopies(page, [{ id: 'e2e-stack-0', title: OVER_STOCK, year: null, group: TEST_FAMILY, values: OVER_VALUES }])
          await page.reload()
          await page.getByLabel('Foto da aprire').setInputFiles(real.sample)
          await strip.waitFor({ state: 'visible', timeout: 60_000 })
          await page.locator('[role="img"][aria-busy="false"]').waitFor({ state: 'attached' })
          await shelfButton.waitFor({ state: 'visible' })

          // The strip rests on the first look of the first reel, and the photo shows it.
          await strip.focus()
          await page.keyboard.press('ArrowRight')
          await page.waitForFunction(() => {
            const heading = document.querySelector('section[aria-label="Scheda del look"] h2')
            return heading !== null && heading.textContent !== 'Originale'
          })
          const lookTitle = (await card.getByRole('heading', { level: 2 }).textContent()) ?? ''
          await page.waitForFunction(
            () => document.querySelectorAll('[role="listbox"] [role="option"]')[1]?.getAttribute('data-rendered') === 'true',
            null,
            { timeout: 60_000 },
          )
          await settled()
          const alone = await canvas.screenshot()

          await shelfButton.click()
          const shelf = page.getByRole('dialog', { name: 'Scaffale delle pellicole' })
          await shelf.waitFor({ state: 'visible' })
          const stackSwitch = shelf.getByRole('switch', { name: 'Sopra il look attuale', exact: true })
          check((await stackSwitch.getAttribute('aria-checked')) === 'false', 'the switch is on before it was turned on')
          await stackSwitch.click()
          check((await stackSwitch.getAttribute('aria-checked')) === 'true', 'the switch did not turn on')
          await shelf.getByRole('button', { name: OVER_STOCK, exact: true }).click()
          await shelf.waitFor({ state: 'detached' })

          await chip.waitFor({ state: 'visible' })
          check((await chip.textContent()) === 'sopra: ' + OVER_STOCK, `the chip reads "${await chip.textContent()}"`)
          check(await card.isVisible(), 'the card is gone with a stock on top')
          check((await card.getByRole('heading', { level: 2 }).textContent()) === lookTitle, 'the card no longer shows the look')
          check(!(await label.count()), 'the stock label shows for a stock on top')
          check(!(await strip.getAttribute('class'))?.includes('sala-strip-dimmed'), 'the strip is dimmed with a stock on top')
          check(await page.getByRole('slider', { name: 'Intensità pellicola', exact: true }).isVisible(), 'the slider is not "Intensità pellicola"')
          check(!(await page.getByRole('slider', { name: 'Intensità', exact: true }).count()), 'a slider still named "Intensità" shows')
          check((await page.getByRole('slider', { name: 'Intensità pellicola', exact: true }).inputValue()) === '100', 'the stock is not on top at 100')
          check(await photoIs(alone, false), 'the photo did not change with the stock on top')
          const stackShot = join(SHOTS, 'sovrapposta.png')
          await page.screenshot({ path: stackShot })
          shots.push(stackShot)

          // Intensità pellicola at 0 is the look alone, at 100 the stock again.
          const mix = page.getByRole('slider', { name: 'Intensità pellicola', exact: true })
          await mix.focus()
          await page.keyboard.press('Home')
          check(await photoIs(alone, true), 'the photo is not the look alone with Intensità pellicola at 0')
          await page.keyboard.press('End')
          check(await photoIs(alone, false), 'the photo did not change with Intensità pellicola back at 100')

          const name = real.sample.split(/[\\/]/).pop()
          const download = await exportThroughMoviola()
          const file = join(SHOTS, download.suggestedFilename())
          await download.saveAs(file)
          shots.push(file)
          const clean = (t) => t.replace(/[\\/:*?"<>|]/g, '').trim()
          check(
            download.suggestedFilename() === `${name.replace(/\.[^.]*$/, '')}-${clean(lookTitle)} + ${OVER_STOCK}.jpg`,
            `file name ${download.suggestedFilename()}`,
          )
          const size = jpegSize(await readFile(file))
          check([...size].sort().join('x') === [...FULL_SIZE].sort().join('x'), `the JPEG is ${size.join('x')}, not the full-size framing`)
          await page.getByText(`JPEG pronto: ${download.suggestedFilename()}`).waitFor({ state: 'visible', timeout: 60_000 })
          await closeMoviola()

          // The chip's button takes the stock off: the look alone, Intensità again.
          await page.getByRole('button', { name: 'Togli la pellicola sopra', exact: true }).click()
          await chip.waitFor({ state: 'detached' })
          check(!!(await page.getByRole('slider', { name: 'Intensità', exact: true }).count()), 'the slider is not "Intensità" after the stock came off')
          check(!(await page.getByRole('slider', { name: 'Intensità pellicola' }).count()), 'the slider is still "Intensità pellicola"')
          check(await photoIs(alone, true), 'the photo is not the look alone after the stock came off')
        } finally {
          await removeLooksById(page, 'e2e-stack-').catch(() => {})
        }
      })

      await step('reel-switch', async () => {
        // A second reel: copies of the first stored look under made-up names, written straight into the app's storage.
        const added = await page.evaluate(
          async ({ group, count }) => {
            const database = await new Promise((resolve, reject) => {
              const request = indexedDB.open('rawcinema')
              request.onsuccess = () => resolve(request.result)
              request.onerror = () => reject(request.error)
            })
            const store = (mode) => database.transaction('looks', mode).objectStore('looks')
            const looks = await new Promise((resolve) => (store('readonly').getAll().onsuccess = (e) => resolve(e.target.result)))
            const model = looks.find((l) => l.profileUuid)
            const tx = database.transaction('looks', 'readwrite')
            for (let i = 0; i < count; i++) {
              tx.objectStore('looks').put({ ...model, id: 'e2e-reel-' + i, title: 'Prova ' + (i + 1), year: 1901 + i, group })
            }
            await new Promise((resolve, reject) => {
              tx.oncomplete = resolve
              tx.onerror = () => reject(tx.error)
            })
            database.close()
            return looks.length
          },
          { group: TEST_REEL, count: TEST_REEL_LOOKS },
        )
        check(added > REST_FRAME, `only ${added} looks stored: the first reel is too short to rest on frame ${REST_FRAME}`)
        await page.reload()
        await page.getByLabel('Foto da aprire').setInputFiles(real.sample)
        const strip = page.getByRole('listbox', { name: 'Pellicola dei look' })
        await strip.waitFor({ state: 'visible', timeout: 60_000 })
        await page.locator('[role="img"][aria-busy="false"]').waitFor({ state: 'attached' })
        // Moves the strip a frame at a time, as a finger does: a position over frames that are not mounted would snap.
        const rested = await page.evaluate(async (to) => {
          const list = document.querySelector('[role="listbox"]')
          const pitch = parseFloat(list.style.getPropertyValue('--sala-strip-pitch'))
          for (let i = 1; i <= to; i++) {
            list.scrollLeft = i * pitch
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
          }
          return Math.round(list.scrollLeft / pitch)
        }, REST_FRAME)
        check(rested === REST_FRAME, `the strip rests on frame ${rested}, not ${REST_FRAME}`)
        await page.locator('[role="img"][aria-busy="false"]').waitFor({ state: 'attached' })
        const cardTitle = page.getByRole('region', { name: 'Scheda del look' }).getByRole('heading', { level: 2 })
        check((await cardTitle.textContent()) !== 'Originale', 'the card shows "Originale" on a look frame')

        await page.locator('footer button[aria-haspopup="dialog"]').click()
        const sheet = page.getByRole('dialog', { name: 'Bobine' })
        await sheet.getByRole('button', { name: new RegExp('^' + TEST_REEL) }).click()
        await sheet.waitFor({ state: 'detached' })
        // Lets the browser report the jump and the layout settle, then the strip rest.
        await page.waitForTimeout(REST_MS + 500)
        await page.locator('[role="img"][aria-busy="false"]').waitFor({ state: 'attached' })
        const after = await page.evaluate(() => {
          const list = document.querySelector('[role="listbox"]')
          return {
            selected: list.querySelector('[aria-selected="true"]')?.getAttribute('aria-label'),
            scrollLeft: list.scrollLeft,
            card: document.querySelector('section[aria-label="Scheda del look"] h2')?.textContent,
          }
        })
        check(
          after.selected === 'Originale' && after.scrollLeft < 1 && after.card === 'Originale',
          `after the reel switch the strip is at ${after.scrollLeft} px on ${after.selected === 'Originale' ? 'Originale' : 'a look'}, the card on ${after.card === 'Originale' ? 'Originale' : 'a look'}`,
        )
      })
    }
    await context.close()
  } catch (e) {
    // A failing step has recorded itself; anything else failed while setting up.
    if (!results.some((r) => !r.ok)) results.push({ name: 'setup', ok: false, error: e.message.split('\n')[0] })
  } finally {
    await browser?.close().catch(() => {})
    preview?.kill()
  }

  const report = { app: APP_URL, realFiles: real ? 'imported from tools/local.json' : 'skipped (no tools/local.json)', steps: results, otherHosts: [...foreign].sort(), pageErrors, shots }
  await writeFile(join(SHOTS, 'report.json'), JSON.stringify(report, null, 2))
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name} (${r.ms ?? 0} ms)${r.ok ? '' : `: ${r.error}`}`)
  if (!real) console.log('SKIP  real files: tools/local.json or one of its folders is missing')
  else if (!phone) console.log('SKIP  phone-files: phoneJpegPath and phoneDngPath in tools/local.json do not both name a file')
  if (foreign.size) console.log(`FAIL  requests to other hosts: ${[...foreign].join(', ')}`)
  if (pageErrors.length) console.log(`FAIL  uncaught errors in the page: ${pageErrors.join('; ')}`)
  console.log(`screenshots and download: ${SHOTS}`)
  const ok = results.length === expected && results.every((r) => r.ok) && pageErrors.length === 0 && foreign.size === 0
  console.log(ok ? 'e2e: all steps passed' : 'e2e: FAILED')
  process.exitCode = ok ? 0 : 1
}

await main()
