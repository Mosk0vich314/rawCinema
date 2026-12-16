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

test('DSC02047 exports at 5504x4128 and matches its half-size preview', { skip: samplePath(ARW) ? false : `needs tools/local.json with ${ARW}`, timeout: 600000 }, async () => {
  await withHarness(async (page) => {
    const result = await exportCompare(page, ARW, { longEdge: REAL_LONG_EDGE })
    assert.deepEqual([result.width, result.height], [5504, 4128], 'the JPEG has the camera framing at full size')
    assert.ok(result.mean <= MAX_MEAN_DELTA_E, `mean CIEDE2000 against the preview ${result.mean} (p95 ${result.p95})`)
    assert.deepEqual(result.again, [5504, 4128], 'a second export in the same page succeeds')
    console.log(`${ARW}: at long edge ${REAL_LONG_EDGE} mean CIEDE2000 ${result.mean.toFixed(3)}, p95 ${result.p95.toFixed(3)}, JPEG ${(result.bytes / 1e6).toFixed(1)} MB, export ${Math.round(result.ms)} ms`)
  })
})
