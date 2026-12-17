// Portrait and rotated photos: synthetic raw files carrying a TIFF Orientation (1, 3, 6, 8) and a camera default crop
// go through LibRaw, the renderer and the tiled export. Every file holds the same upright scene, stored turned as
// its orientation says: a horizontal ramp, a bright square marker near the top-left corner of the upright crop and a
// dark disc near its bottom-right corner. Upright, the preview and the export must show the marker top-left, be of the
// crop's size and agree with each other and with a file that stores the scene upright.
//
// Not covered: the synthetic crop is a DNG DefaultCrop, which LibRaw places in raw_inset_crops as Sony's own crop
// would be, but a real a6700 portrait ARW (Sony's crop tags, flip 6 from its IFD0 Orientation) has not been decoded.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withHarness } from './serve.mjs'
import { syntheticDng } from './syntheticDng.mjs'

const [black, white] = [512, 16383]
/** Stored (sensor) size of every file: wider than one export tile, so the export renders several tiles. */
const [WS, HS] = [2400, 1600]
/** LibRaw's flip code for each TIFF Orientation (dcraw's table "50132467"). */
const FLIP = { 1: 0, 3: 3, 6: 6, 8: 5 }
/** Long edge the images are compared at: the crop's long edge divided by 8 (preview by 4). */
const FACTOR = 8
const MARKER = { x: 20, y: 20, size: 200 }

const turned = (orientation) => orientation === 6 || orientation === 8
/** Upright size of the scene for an orientation. */
const uprightSize = (orientation) => (turned(orientation) ? [HS, WS] : [WS, HS])
/** The camera crop in upright pixels: asymmetric, so that a crop placed on the wrong side shows. */
const uprightCrop = ([w, h]) => ({ left: 64, top: 32, width: w - 192, height: h - 96 })

/** Upright pixel (x, y) of the stored site (row, col), as the TIFF Orientation defines it. */
function toUpright(orientation, row, col) {
  switch (orientation) {
    case 1:
      return [col, row]
    case 3:
      return [WS - 1 - col, HS - 1 - row]
    case 6: // stored row 0 is the right-hand column, stored column 0 the top row
      return [HS - 1 - row, col]
    case 8: // stored row 0 is the left-hand column, stored column 0 the bottom row
      return [row, WS - 1 - col]
  }
}

/** The upright crop expressed on the stored mosaic (the DNG DefaultCrop is given before orientation). */
function storedCrop(orientation, c) {
  switch (orientation) {
    case 1:
      return { ...c }
    case 3:
      return { left: WS - c.left - c.width, top: HS - c.top - c.height, width: c.width, height: c.height }
    case 6:
      return { left: c.top, top: HS - c.left - c.width, width: c.height, height: c.width }
    case 8:
      return { left: WS - c.top - c.height, top: c.left, width: c.height, height: c.width }
  }
}

/** Grey level (0 to 1 of the raw range) of the upright scene at (x, y), for an upright size and crop. */
function scene(x, y, [w, h], crop) {
  const cx = x - crop.left
  const cy = y - crop.top
  if (cx >= MARKER.x && cx < MARKER.x + MARKER.size && cy >= MARKER.y && cy < MARKER.y + MARKER.size) return 0.8
  if (Math.hypot(cx - (crop.width - 160), cy - (crop.height - 160)) < 100) return 0.01
  return 0.04 + 0.3 * (x / w) + 0.04 * (y / h)
}

/** A file holding the upright scene of an orientation, stored as orientation (1 for the upright reference). */
function fileFor(sceneOrientation, storedOrientation) {
  const size = uprightSize(sceneOrientation)
  const crop = uprightCrop(size)
  const [width, height] = storedOrientation === 1 ? size : [WS, HS]
  const dng = syntheticDng({
    width,
    height,
    black,
    white,
    orientation: storedOrientation,
    defaultCrop: storedOrientation === 1 ? crop : storedCrop(storedOrientation, crop),
    value: (row, col) => {
      const [x, y] = storedOrientation === 1 ? [col, row] : toUpright(storedOrientation, row, col)
      return Math.round(black + (white - black) * scene(x, y, size, crop))
    },
  })
  return { base64: dng.toString('base64'), size, crop }
}

/** Mean green (0 to 255) of a block of a downscaled RGBA image, in downscaled pixels. */
function blockMean(base64, width, x, y, w, h) {
  const rgba = Buffer.from(base64, 'base64')
  let sum = 0
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) sum += rgba[(j * width + i) * 4 + 1]
  return sum / (w * h)
}

/** Mean absolute difference per channel (0 to 255) of two downscaled RGBA images. */
function meanAbsDiff(a, b) {
  const x = Buffer.from(a, 'base64')
  const y = Buffer.from(b, 'base64')
  assert.equal(x.length, y.length, 'images of different sizes')
  let sum = 0
  for (let i = 0; i < x.length; i++) if (i % 4 !== 3) sum += Math.abs(x[i] - y[i])
  return sum / ((x.length / 4) * 3)
}

/**
 * Asserts that a downscaled upright image shows the marker top-left (brighter than the ramp beside and below it), the
 * disc bottom-right (darker than the ramp to its left) and the ramp rising from left to right. A mirrored, turned or
 * misplaced image fails at least one of these.
 */
function assertUpright(label, base64, [w, h]) {
  const block = (x, y) => blockMean(base64, w, x, y, 8, 8)
  const m = Math.round((MARKER.x + MARKER.size / 2) / FACTOR) - 4
  const marker = block(m, m)
  const besideMarker = block(m + 30, m)
  const belowMarker = block(m, m + 30)
  const d = Math.round(160 / FACTOR) + 4
  const disc = block(w - d, h - d)
  const besideDisc = block(w - d - 30, h - d)
  const left = blockMean(base64, w, 2, Math.round(h / 2), 6, 10)
  const right = blockMean(base64, w, w - 8, Math.round(h / 2), 6, 10)
  const info = `${label}: marker ${marker} (beside ${besideMarker}, below ${belowMarker}), disc ${disc} (beside ${besideDisc}), ramp ${left} to ${right}`
  assert.ok(marker > besideMarker + 60 && marker > belowMarker + 60, `marker not top-left. ${info}`)
  assert.ok(disc < besideDisc - 20, `disc not bottom-right. ${info}`)
  assert.ok(right > left + 30, `ramp does not rise from left to right. ${info}`)
}

test('LibRaw reports the flip code of each TIFF Orientation and the turned size; the decoder places the camera crop upright', { timeout: 300000 }, async () => {
  await withHarness(async (page) => {
    for (const orientation of [1, 3, 6, 8]) {
      const file = fileFor(orientation, orientation)
      const info = await page.evaluate((b) => window.__harness.rawInfo({ base64: b }), file.base64)
      const [w, h] = file.size
      assert.equal(info.flip, FLIP[orientation], `orientation ${orientation}: flip ${info.flip}`)
      // libraw-wasm 1.6.0 reports the size after the rotation; the crop stays on the stored mosaic.
      assert.deepEqual([info.width, info.height], [w, h], `orientation ${orientation}: reported size`)
      const stored = storedCrop(orientation, file.crop)
      assert.deepEqual(info.rawInsetCrops[0], { cleft: stored.left, ctop: stored.top, cwidth: stored.width, cheight: stored.height })
      assert.deepEqual(info.full, { width: w, height: h, crop: file.crop }, `orientation ${orientation}: full-size decode`)
      const halfCrop = { left: file.crop.left / 2, top: file.crop.top / 2, width: file.crop.width / 2, height: file.crop.height / 2 }
      assert.deepEqual(info.half, { width: w / 2, height: h / 2, crop: halfCrop }, `orientation ${orientation}: half-size decode`)
    }
  })
})

test('the preview and the tiled export of a turned or rotated file are upright, of the crop size, and match the upright file', { timeout: 600000 }, async () => {
  await withHarness(async (page) => {
    const run = (file) => page.evaluate(([b, e]) => window.__harness.previewAndExport({ base64: b }, e), [file.base64, Math.max(file.crop.width, file.crop.height) / FACTOR])
    const references = {}
    for (const orientation of [1, 3, 6, 8]) {
      const file = fileFor(orientation, orientation)
      const result = await run(file)
      const { width, height } = file.crop
      assert.deepEqual(result.exportSize, [width, height], `orientation ${orientation}: export size`)
      assert.deepEqual([result.half.crop.width, result.half.crop.height], [width / 2, height / 2], `orientation ${orientation}: preview size`)
      assert.ok(result.mean <= 1.5, `orientation ${orientation}: preview and export differ by a mean CIEDE2000 of ${result.mean} (p95 ${result.p95})`)
      assertUpright(`orientation ${orientation} export`, result.exported, result.smallSize)
      assertUpright(`orientation ${orientation} preview`, result.preview, result.smallSize)

      const key = turned(orientation) ? 'portrait' : 'landscape'
      references[key] ??= await run(fileFor(orientation, 1))
      const diff = meanAbsDiff(result.exported, references[key].exported)
      console.log(`orientation ${orientation}: export ${width}x${height}, preview vs export mean CIEDE2000 ${result.mean.toFixed(3)}, export vs upright file mean abs difference ${diff.toFixed(3)} of 255`)
      assert.ok(diff <= 1, `orientation ${orientation}: the export differs from the upright file's by ${diff} of 255 on average`)
    }
  })
})
