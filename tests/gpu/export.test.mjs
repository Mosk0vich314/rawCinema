// Full-resolution export in a real browser: the RAW file is decoded at full size and rendered tile by tile into a
// JPEG, which must match the half-size preview of the same photo once both are brought to the same size.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { samplePath, withHarness } from './serve.mjs'
import { syntheticDng } from './syntheticDng.mjs'

const ARW = 'DSC02047.ARW'
const MAX_MEAN_DELTA_E = 1.5
/**
 * Long edge the real photo is compared at, as tools/compare/run.mjs compares renders with Lightroom. At the preview's
 * own size (2752) a full-size AHD decode and LibRaw's half-size decode differ in fine detail and noise by a mean
 * CIEDE2000 of about 1.4 before any JPEG encoding (1.8 after it, quality 0.95); at 1376 the JPEG differs by about 1.
 */
const REAL_LONG_EDGE = 1376

const exportCompare = (page, source, options) => page.evaluate(([s, o]) => window.__harness.exportCompare(s, o), [source, options])

test('a synthetic raw file larger than one tile exports at full size and matches its preview', { timeout: 300000 }, async () => {
  // 2600 x 1800 sensor sites (two columns of tiles): a smooth diagonal ramp with a darker disc, RGGB.
  const [width, height, black, white] = [2600, 1800, 512, 16383]
  const dng = syntheticDng({
    width,
    height,
    black,
    white,
    value: (row, col) => {
      const ramp = 0.05 + 0.6 * ((row / height + col / width) / 2)
      const disc = Math.hypot(col - 1700, row - 900) < 400 ? 0.4 : 1
      const channel = row % 2 === 0 && col % 2 === 0 ? 0.8 : row % 2 === 1 && col % 2 === 1 ? 0.6 : 1
      return Math.round(black + (white - black) * ramp * disc * channel)
    },
  })
  await withHarness(async (page) => {
    const result = await exportCompare(page, { base64: dng.toString('base64') }, { camera: 'identity' })
    assert.deepEqual([result.width, result.height], [width, height], 'the JPEG has the full frame size')
    assert.ok(result.mean <= MAX_MEAN_DELTA_E, `mean CIEDE2000 against the preview ${result.mean} (p95 ${result.p95})`)
    assert.deepEqual(result.again, [width, height], 'a second export in the same page succeeds')
  })
})

test('a look with local controls, vignette and a colour table exports in tiles exactly as in one piece and matches its preview', { timeout: 300000 }, async () => {
  // 2600 x 1800 (long edge above FINE_MAP_LONG_EDGE, so the export builds reduced luminance maps while the half-size
  // preview builds them at its own size): a ramp with discs, a stripe texture and hard-edged squares. The stripes are
  // about 34 pixels apart: at 8 pixels apart the half-size and full-size decodes alone differ by a mean CIEDE2000 of
  // 1.84 at this scale, with no look, and the comparison would measure the decoder instead of the look.
  const [width, height, black, white] = [2600, 1800, 512, 16383]
  const dng = syntheticDng({
    width,
    height,
    black,
    white,
    value: (row, col) => {
      const ramp = 0.02 + 0.45 * ((row / height + col / width) / 2)
      const disc = Math.hypot(col - 1900, row - 700) < 350 ? 0.3 : Math.hypot(col - 600, row - 1300) < 250 ? 1.6 : 1
      const squares = Math.floor(col / 160) % 3 === 0 && Math.floor(row / 160) % 3 === 0 ? 1.4 : 1
      const stripes = 1 + 0.15 * Math.sin((col + 2 * row) / 12)
      const channel = row % 2 === 0 && col % 2 === 0 ? 0.8 : row % 2 === 1 && col % 2 === 1 ? 0.6 : 1
      return Math.round(black + Math.min(1, ramp * disc * squares * stripes * channel) * (white - black))
    },
  })
  // A warm, slightly desaturating 8-division colour table (sRGB primaries and gamma).
  const N = 8
  const samples = []
  for (let r = 0; r < N; r++)
    for (let g = 0; g < N; g++)
      for (let b = 0; b < N; b++) {
        const c = [r, g, b].map((i) => i / (N - 1))
        const mean = (c[0] + c[1] + c[2]) / 3
        const out = [mean + 0.8 * (c[0] - mean) + 0.04, mean + 0.8 * (c[1] - mean), mean + 0.8 * (c[2] - mean) - 0.04]
        samples.push(...out.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 65535)))
      }
  const look = {
    layers: [{ settings: { values: { Shadows2012: 80, Highlights2012: -60, Clarity2012: 100, Texture: 100, PostCropVignetteAmount: -40 } } }],
    table: { table: { divisions: N, samples, primaries: 0, gamma: 1, gamut: 0, minAmount: 0, maxAmount: 2 }, amount: 1 },
  }
  await withHarness(async (page) => {
    // The same scale as the real photo's check: a quarter of the full size, half of the preview's.
    const longEdge = Math.max(width, height) / 4
    const result = await exportCompare(page, { base64: dng.toString('base64') }, { camera: 'identity', look, longEdge, single: true })
    console.log(`look export: tiled vs one piece ${JSON.stringify(result.single)}; vs preview at long edge ${longEdge} mean ${result.mean.toFixed(3)}, p95 ${result.p95.toFixed(3)}; the look moves the preview by ${result.lookEffect.toFixed(2)}`)
    assert.deepEqual([result.width, result.height], [width, height])
    assert.ok(result.single.identical, `tiled and one-piece JPEGs differ: ${JSON.stringify(result.single)}`)
    assert.ok(result.mean <= MAX_MEAN_DELTA_E, `mean CIEDE2000 against the preview ${result.mean} (p95 ${result.p95})`)
    assert.ok(result.lookEffect > 4 * MAX_MEAN_DELTA_E, `the look barely changes the image (${result.lookEffect}): the check would be weak`)
  })
})

test('a WebGL context lost during the export makes the export fail instead of delivering black tiles', { timeout: 300000 }, async () => {
  // 2600 x 1800: two tiles. A loss inside the first read-back is followed by a render of the second tile; a loss inside
  // the last read-back is followed by nothing but the JPEG encoding.
  const [width, height, black, white] = [2600, 1800, 512, 16383]
  const dng = syntheticDng({ width, height, black, white, value: (row, col) => Math.round(black + (white - black) * (0.3 + 0.2 * ((row + col) % 2))) })
  await withHarness(async (page) => {
    for (const loseAt of [2, 1]) {
      const result = await page.evaluate(([b64, n]) => window.__harness.exportWithContextLoss({ base64: b64 }, n), [dng.toString('base64'), loseAt])
      assert.ok(result.lost, `the context was lost at read-back ${loseAt}`)
      assert.ok(result.rejected, `loss at read-back ${loseAt}: the export resolved; mean of its last tile ${result.lastTileMean}`)
      assert.equal(result.name, 'ContextLost', `loss at read-back ${loseAt}: ${result.name}: ${result.message}`)
    }
  })
})

test('an image set without its pixels kept cannot come back after a context loss, and destroy releases the context', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const result = await page.evaluate((s) => window.__harness.releasedImage(s), { camera: 'identity', baseCurve: false, pixels: [[0.2, 0.2, 0.2], [0.5, 0.4, 0.3]] })
    assert.equal(result.before.length, 2)
    assert.ok(result.before[1][0] > result.before[0][0], 'the first render shows the image')
    assert.equal(result.afterRestore, 'ContextLost')
    assert.ok(result.destroyLost, 'destroy() left the WebGL context alive')
  })
})

test('DSC02047 exports at 5504x4128 and matches its half-size preview', { skip: samplePath(ARW) ? false : `needs tools/local.json with ${ARW}`, timeout: 600000 }, async () => {
  await withHarness(async (page) => {
    const result = await exportCompare(page, ARW, { longEdge: REAL_LONG_EDGE })
    assert.deepEqual([result.width, result.height], [5504, 4128], 'the JPEG has the camera framing at full size')
    assert.ok(result.mean <= MAX_MEAN_DELTA_E, `mean CIEDE2000 against the preview ${result.mean} (p95 ${result.p95})`)
    assert.deepEqual(result.again, [5504, 4128], 'a second export in the same page succeeds')
    console.log(`${ARW}: at long edge ${REAL_LONG_EDGE} mean CIEDE2000 ${result.mean.toFixed(3)}, p95 ${result.p95.toFixed(3)}, JPEG ${(result.bytes / 1e6).toFixed(1)} MB, export ${Math.round(result.ms)} ms`)
  })
})
