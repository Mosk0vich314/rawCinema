// Serves gpu-harness.html with Vite and drives it in headless Chromium. /samples/<name> is served from the
// samplesDir of tools/local.json and /camera-profile.dcp is the file at its dcpPath (read in place, never copied). With HARNESS_BUILD=1 the harness is built (npm run build:harness) and served by
// `vite preview`, which checks the production bundle instead of the dev server.
import { createReadStream, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, createServer, preview } from 'vite'
import { chromium } from 'playwright'

export const root = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const localJson = join(root, 'tools', 'local.json')

/** tools/local.json, or null on a clean clone. */
export const local = existsSync(localJson) ? JSON.parse(readFileSync(localJson, 'utf8')) : null

/** Path of a sample file, or null when tools/local.json or the file is missing. */
export function samplePath(name) {
  if (!local?.samplesDir) return null
  const path = join(local.samplesDir, name)
  return existsSync(path) ? path : null
}

/** Path of the camera profile (.dcp), or null when tools/local.json or the file is missing. */
export function cameraProfilePath() {
  return local?.dcpPath && existsSync(local.dcpPath) ? local.dcpPath : null
}

function samplesMiddleware(req, res, next) {
  const url = new URL(req.url ?? '/', 'http://localhost')
  let path
  if (url.pathname === '/camera-profile.dcp') path = cameraProfilePath()
  else if (url.pathname.startsWith('/samples/')) path = samplePath(decodeURIComponent(url.pathname.slice('/samples/'.length)))
  else return next()
  if (!path) {
    res.statusCode = 404
    return res.end()
  }
  res.setHeader('Content-Type', 'application/octet-stream')
  createReadStream(path).pipe(res)
}

const samplesPlugin = {
  name: 'harness-samples',
  configureServer: (server) => void server.middlewares.use(samplesMiddleware),
  configurePreviewServer: (server) => void server.middlewares.use(samplesMiddleware),
}

async function startServer(plugins) {
  const inline = { root, mode: 'harness', logLevel: 'warn', plugins: [samplesPlugin, ...plugins] }
  if (process.env.HARNESS_BUILD === '1') {
    await build({ root, mode: 'harness', logLevel: 'warn', plugins })
    return preview({ ...inline, preview: { host: '127.0.0.1', port: 0 } })
  }
  const server = await createServer({ ...inline, server: { host: '127.0.0.1' } })
  await server.listen()
  return server
}

/**
 * Starts the server and a browser, opens the harness page, waits for window.__harness and calls fn(page).
 * Everything is shut down afterwards, also when fn throws. options.plugins: more Vite plugins (the comparison tool
 * uses one to override tuning constants). options.launch: options for chromium.launch; by default headless Chromium
 * renders WebGL with SwiftShader, on the CPU (observed on this PC), and tools/stage2/thumbnails.mjs passes ANGLE
 * arguments to use the real GPU.
 */
export async function withHarness(fn, { plugins = [], launch = {} } = {}) {
  const server = await startServer(plugins)
  let browser
  try {
    browser = await chromium.launch(launch)
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e))
    await page.goto(new URL('gpu-harness.html', server.resolvedUrls.local[0]).href)
    await page.waitForFunction(() => window.__harness !== undefined, null, { timeout: 30000 })
    const result = await fn(page)
    if (errors.length > 0) throw new Error(`uncaught errors in the harness page: ${errors.map((e) => e.message).join('; ')}`)
    return result
  } finally {
    await browser?.close()
    await server.close()
  }
}
