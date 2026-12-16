// The base pass of the WebGL2 renderer in a real browser: camera profile, exposure, base tone curve, sRGB output.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { cameraProfilePath, root, samplePath, withHarness } from './serve.mjs'

const near = (actual, expected, tolerance, what) =>
  assert.ok(
    actual.length === expected.length && actual.every((v, i) => Math.abs(v - expected[i]) <= tolerance),
    `${what}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)} ±${tolerance}`,
  )

const spread = (rgb) => Math.max(...rgb) - Math.min(...rgb)

const renderPatch = (page, spec) => page.evaluate(([s]) => window.__harness.renderPatch(s), [spec])

test('renders synthetic patches through the base pass', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const identity = { camera: 'identity', baseCurve: false }

    const greys = await renderPatch(page, { ...identity, pixels: [[0, 0, 0], [0.18, 0.18, 0.18], [1, 1, 1]] })
    near(greys[0], [0, 0, 0], 1, 'black')
    near(greys[1], [118, 118, 118], 1, 'linear 0.18')
    near(greys[2], [255, 255, 255], 1, 'white')

    const brighter = await renderPatch(page, { ...identity, exposure: 1, pixels: [[0.18, 0.18, 0.18]] })
    near(brighter[0], [162, 162, 162], 1, 'linear 0.18 at exposure +1')

    // ProPhoto primaries and a saturated green lie outside sRGB: negative channels clip to 0, overflows to 255.
    const saturated = await renderPatch(page, { ...identity, pixels: [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.05, 0.5, 0.05]] })
    near(saturated[0], [255, 0, 0], 1, 'ProPhoto red')
    near(saturated[1], [0, 255, 0], 1, 'ProPhoto green')
    near(saturated[2], [0, 0, 255], 1, 'ProPhoto blue')
    near([saturated[3][0], saturated[3][2]], [0, 0], 1, 'red and blue of a saturated ProPhoto green')
    assert.ok(saturated[3][1] > 150 && saturated[3][1] < 255, `green of a saturated ProPhoto green: ${saturated[3]}`)

    const curved = await renderPatch(page, { camera: 'identity', baseCurve: true, pixels: [[0.18, 0.18, 0.18]] })
    assert.ok(curved[0][0] > greys[1][0] + 5, `the base curve brightens middle grey: ${curved[0]}`)
  })
})

test('throws RendererUnavailable without WebGL2', { timeout: 60000 }, async () => {
  await withHarness(async (page) => {
    assert.equal(await page.evaluate(() => window.__harness.rendererUnavailable()), 'RendererUnavailable')
  })
})

test('rebuilds everything after the context is lost and restored', { timeout: 60000 }, async () => {
  await withHarness(async (page) => {
    const spec = { camera: 'identity', exposure: 0.5, baseCurve: true, pixels: [[0.02, 0.1, 0.3], [0.18, 0.18, 0.18], [0.6, 0.4, 0.2]] }
    const { before, restored, after } = await page.evaluate(([s]) => window.__harness.contextRoundTrip(s), [spec])
    assert.equal(restored, true)
    assert.deepEqual(after, before)
  })
})

const dcpSkip = cameraProfilePath() ? false : 'needs tools/local.json with dcpPath'

test('keeps neutral patches neutral with the real camera profile', { skip: dcpSkip, timeout: 60000 }, async () => {
  await withHarness(async (page) => {
    const pixels = [[0.02, 0.02, 0.02], [0.18, 0.18, 0.18], [0.5, 0.5, 0.5], [0.9, 0.9, 0.9]]
    for (const baseCurve of [false, true]) {
      const out = await renderPatch(page, { baseCurve, pixels })
      out.forEach((rgb, i) => assert.ok(spread(rgb) <= 1, `patch ${pixels[i]} (base curve ${baseCurve}): ${rgb}`))
    }
  })
})

const SAMPLE = 'DSC02047.ARW'
const sampleSkip = samplePath(SAMPLE) && cameraProfilePath() ? false : `needs tools/local.json with dcpPath and ${SAMPLE}`

test('renders a real photo with the camera profile and base curve', { skip: sampleSkip, timeout: 300000 }, async () => {
  await withHarness(async (page) => {
    const result = await page.evaluate(([n]) => window.__harness.renderSample(n, {}), [SAMPLE])
    // The camera's 4:3 framing of the half-size decode.
    assert.deepEqual([result.width, result.height], [2752, 2064])
    const dir = join(root, 'samples', 'compare')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'base-DSC02047.png'), Buffer.from(result.png, 'base64'))
    assert.ok(result.mean.every((v) => v > 20 && v < 235), `channel means ${result.mean}`)
  })
})
