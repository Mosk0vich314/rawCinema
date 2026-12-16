// Local-contrast controls (highlights, shadows, clarity, texture, dehaze), grain and vignette in a real browser, on a
// synthetic 512x384 image: dark grey on the left, light grey on the right, a soft band between them, a fine checker in
// the bottom-left corner and a tinted patch in the bottom-right corner.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withHarness } from './serve.mjs'

const W = 512
const H = 384
const DARK = 0.25 // encoded values: for a grey, encoded ProPhoto equals encoded sRGB
const LIGHT = 0.75
const BAND = [200, 312]
const CHECKER = { x: 16, y: 272, width: 96, height: 96, cell: 4, low: 0.2, high: 0.3 }
const PATCH = { x: 400, y: 272, width: 80, height: 80, linear: [0.35, 0.22, 0.12] }

const decode = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const inside = (r, x, y) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height

/** Encoded grey value of the synthetic image at a pixel. */
function grey(x, y) {
  if (inside(CHECKER, x, y)) return (Math.floor((x - CHECKER.x) / CHECKER.cell) + Math.floor((y - CHECKER.y) / CHECKER.cell)) % 2 ? CHECKER.high : CHECKER.low
  if (x < BAND[0]) return DARK
  if (x >= BAND[1]) return LIGHT
  const t = (x + 0.5 - BAND[0]) / (BAND[1] - BAND[0])
  return DARK + (LIGHT - DARK) * t * t * (3 - 2 * t)
}

/** Linear RGB (identity camera: linear ProPhoto), little-endian uint16, base64. */
function encodeImage(pixel, width = W, height = H) {
  const data = new Uint16Array(width * height * 3)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) pixel(x, y).forEach((v, c) => (data[(y * width + x) * 3 + c] = Math.round(Math.min(1, Math.max(0, v)) * 65535)))
  return Buffer.from(data.buffer).toString('base64')
}

const synthetic = (x, y) => (inside(PATCH, x, y) ? PATCH.linear : [0, 0, 0].map(() => decode(grey(x, y))))
const SYNTHETIC = encodeImage(synthetic)
const FLAT = encodeImage(() => [0, 0, 0].map(() => decode(LIGHT)))
/** The synthetic image at twice the size, so that the coarse map (long edge 512) is smaller than the image. */
const SYNTHETIC_2X = encodeImage((x, y) => synthetic(x >> 1, y >> 1), 2 * W, 2 * H)

/** An RGBA result with its size. */
class Picture {
  constructor(base64, width, height) {
    this.rgba = new Uint8Array(Buffer.from(base64, 'base64'))
    this.width = width
    this.height = height
  }
  at(x, y, c = 1) {
    return this.rgba[(y * this.width + x) * 4 + c]
  }
  /** Mean of channel c over a rectangle. */
  mean(r, c = 1) {
    let sum = 0
    for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) sum += this.at(x, y, c)
    return sum / (r.width * r.height)
  }
  /** Largest absolute difference from another picture over a rectangle, all three channels. */
  maxDiff(other, r = { x: 0, y: 0, width: this.width, height: this.height }) {
    let max = 0
    for (let y = r.y; y < r.y + r.height; y++)
      for (let x = r.x; x < r.x + r.width; x++) for (let c = 0; c < 3; c++) max = Math.max(max, Math.abs(this.at(x, y, c) - other.at(x, y, c)))
    return max
  }
}

const DARK_FLAT = { x: 30, y: 40, width: 100, height: 160 }
const LIGHT_FLAT = { x: 380, y: 40, width: 110, height: 160 }
const CHECKER_INSIDE = { x: CHECKER.x + 8, y: CHECKER.y + 8, width: CHECKER.width - 16, height: CHECKER.height - 16 }

/** Renders spec.data (default the synthetic image) through the layers; one picture per view (default the whole image). */
function renderer(page) {
  return async (layers, extra = {}) => {
    const spec = { width: W, height: H, data: SYNTHETIC, camera: 'identity', baseCurve: false, layers, ...extra }
    const views = spec.views ?? [{ x: 0, y: 0, width: W, height: H }]
    const out = await page.evaluate(([s]) => window.__harness.renderImage(s), [{ ...spec, views }])
    return out.map((b64, i) => new Picture(b64, views[i].width, views[i].height))
  }
}

/** Mean absolute deviation of channel 1 from its mean over a rectangle: the checker's contrast. */
function contrast(p, r) {
  const m = p.mean(r)
  let sum = 0
  for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) sum += Math.abs(p.at(x, y) - m)
  return sum / (r.width * r.height)
}

const spread = (p, x, y) => Math.max(p.at(x, y, 0), p.at(x, y, 1), p.at(x, y, 2)) - Math.min(p.at(x, y, 0), p.at(x, y, 1), p.at(x, y, 2))

test('highlights, shadows, clarity, texture and dehaze act locally and are neutral at zero', { timeout: 180000 }, async () => {
  await withHarness(async (page) => {
    const render = renderer(page)
    const [plain] = await render([])
    assert.ok(Math.abs(plain.mean(DARK_FLAT) - 64) <= 1 && Math.abs(plain.mean(LIGHT_FLAT) - 191) <= 1, 'the synthetic greys survive the round trip')
    const [neutral] = await render([{}, {}])
    assert.equal(neutral.maxDiff(plain), 0, 'neutral layers change nothing')

    const [highlights] = await render([{ highlights: -1 }])
    const lightDrop = plain.mean(LIGHT_FLAT) - highlights.mean(LIGHT_FLAT)
    const darkDrop = Math.abs(plain.mean(DARK_FLAT) - highlights.mean(DARK_FLAT))
    assert.ok(lightDrop >= 10, `highlights -1 darkens the light half by ${lightDrop}`)
    assert.ok(darkDrop <= 3, `highlights -1 changes the dark half by ${darkDrop}`)

    const [shadows] = await render([{ shadows: 1 }])
    const darkRise = shadows.mean(DARK_FLAT) - plain.mean(DARK_FLAT)
    const lightRise = Math.abs(shadows.mean(LIGHT_FLAT) - plain.mean(LIGHT_FLAT))
    assert.ok(darkRise >= 10, `shadows +1 brightens the dark half by ${darkRise}`)
    assert.ok(lightRise <= 3, `shadows +1 changes the light half by ${lightRise}`)

    const [clarity] = await render([{ clarity: 1 }])
    // Strips 2 to 6 pixels outside the band on either side.
    const nearBand = (p) => p.mean({ x: BAND[1] + 2, y: 40, width: 4, height: 160 }) - p.mean({ x: BAND[0] - 6, y: 40, width: 4, height: 160 })
    assert.ok(nearBand(clarity) > nearBand(plain) + 4, `clarity +1 across the band edge: ${nearBand(plain)} to ${nearBand(clarity)}`)
    for (const half of [{ x: 0, y: 0, width: W / 2, height: H }, { x: W / 2, y: 0, width: W / 2, height: H }]) {
      const shift = Math.abs(clarity.mean(half) - plain.mean(half))
      assert.ok(shift <= 4, `clarity +1 moves the mean of the half at x = ${half.x} by ${shift}`)
    }

    const [texture] = await render([{ texture: 1 }])
    assert.ok(contrast(texture, CHECKER_INSIDE) > contrast(plain, CHECKER_INSIDE) + 2, `texture +1, checker contrast ${contrast(plain, CHECKER_INSIDE)} to ${contrast(texture, CHECKER_INSIDE)}`)
    for (const flat of [DARK_FLAT, LIGHT_FLAT]) assert.ok(texture.maxDiff(plain, flat) <= 1, `texture +1 changes a flat area by ${texture.maxDiff(plain, flat)}`)

    const [dehaze] = await render([{ dehaze: 1 }])
    let darkestPlain = 255
    let darkestDehaze = 255
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        darkestPlain = Math.min(darkestPlain, plain.at(x, y))
        darkestDehaze = Math.min(darkestDehaze, dehaze.at(x, y))
      }
    assert.ok(darkestDehaze < darkestPlain - 3, `dehaze +1, darkest value ${darkestPlain} to ${darkestDehaze}`)
    const [px, py] = [PATCH.x + PATCH.width / 2, PATCH.y + PATCH.height / 2]
    assert.ok(spread(dehaze, px, py) > spread(plain, px, py) + 3, `dehaze +1, tinted patch spread ${spread(plain, px, py)} to ${spread(dehaze, px, py)}`)
  })
})

test('the vignette darkens the corners of the crop, centred on the crop', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const render = renderer(page)
    const crop = { left: 96, top: 48, width: 384, height: 288 }
    const view = { x: crop.left, y: crop.top, width: crop.width, height: crop.height }
    const extra = { data: FLAT, crop, views: [view] }
    const [plain] = await render([], extra)
    const [vignette] = await render([{ vignette: { amount: -1 } }], extra)
    const block = (x, y) => ({ x, y, width: 8, height: 8 })
    const corners = [block(0, 0), block(crop.width - 8, 0), block(0, crop.height - 8), block(crop.width - 8, crop.height - 8)]
    const drops = corners.map((r) => plain.mean(r) - vignette.mean(r))
    drops.forEach((d) => assert.ok(d >= 40, `vignette -1 darkens the crop's corners by ${drops}`))
    assert.ok(Math.max(...drops) - Math.min(...drops) <= 2, `the crop's corners darken alike (centred on the crop): ${drops}`)
    const centre = block(crop.width / 2 - 4, crop.height / 2 - 4)
    const centreDrop = Math.abs(plain.mean(centre) - vignette.mean(centre))
    assert.ok(centreDrop <= 2, `vignette -1 changes the crop's centre by ${centreDrop}`)

    // Several layers: the last layer with a non-zero amount decides.
    const [last] = await render([{ vignette: { amount: -1 } }, { vignette: { amount: 0.5 } }, {}], extra)
    assert.ok(last.mean(corners[0]) > plain.mean(corners[0]) + 10, `a later layer's vignette +0.5 brightens the corner: ${last.mean(corners[0])}`)
  })
})

test('grain is seeded: the same seed repeats, another seed differs', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const render = renderer(page)
    const [plain] = await render([])
    const grain = [{ grain: { amount: 0.5 } }]
    const [first] = await render(grain, { seed: 1 })
    const [again] = await render(grain, { seed: 1 })
    const [other] = await render(grain, { seed: 2 })
    assert.ok(first.maxDiff(plain, LIGHT_FLAT) > 3, 'grain changes the image')
    assert.equal(first.maxDiff(again), 0, 'the same seed gives the same grain')
    assert.ok(first.maxDiff(other) > 3, 'another seed gives other grain')
  })
})

test('four tiles rendered through view stitch into the single render', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const render = renderer(page)
    const layers = [
      { highlights: -0.6, shadows: 0.5, clarity: 0.7, dehaze: 0.4 },
      { texture: 0.8, grain: { amount: 0.5, size: 0.5, roughness: 0.7 }, vignette: { amount: -0.8, roundness: 0.3 } },
    ]
    for (const [scale, data] of [[1, SYNTHETIC], [2, SYNTHETIC_2X]]) {
      const [width, height] = [scale * W, scale * H]
      const crop = { left: 40 * scale, top: 20 * scale, width: 440 * scale, height: 330 * scale }
      const extra = { width, height, data, crop }
      const [whole] = await render(layers, { ...extra, views: [{ x: 0, y: 0, width, height }] })
      const tiles = [[0, 0], [width / 2, 0], [0, height / 2], [width / 2, height / 2]].map(([x, y]) => ({ x, y, width: width / 2, height: height / 2 }))
      const parts = await render(layers, { ...extra, views: tiles })
      let max = 0
      parts.forEach((part, i) => {
        for (let y = 0; y < part.height; y++)
          for (let x = 0; x < part.width; x++)
            for (let c = 0; c < 3; c++) max = Math.max(max, Math.abs(part.at(x, y, c) - whole.at(tiles[i].x + x, tiles[i].y + y, c)))
      })
      assert.ok(max <= 1, `${width}x${height}: tiles differ from the single render by up to ${max}`)
    }
  })
})
