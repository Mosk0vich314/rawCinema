// The adjust pass (settings layers, global controls) in a real browser, on a one-row synthetic image of 16 patches.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encodeSrgb } from './dngReference.mjs'
import { withHarness } from './serve.mjs'

const GREYS = [64, 128, 192, 224]
const HUES = ['red', 'yellow', 'green', 'aqua', 'blue', 'magenta']
const PRIMARY = { red: [1, 0, 0], yellow: [1, 1, 0], green: [0, 1, 0], aqua: [0, 1, 1], blue: [0, 0, 1], magenta: [1, 0, 1] }
/** sRGB-encoded patches: four greys, the primaries and secondaries saturated and dark, then light and pale. */
const PATCHES = [
  ...GREYS.map((v) => ({ name: `grey ${v}`, srgb: [v, v, v] })),
  ...HUES.map((h) => ({ name: h, srgb: PRIMARY[h].map((on) => (on ? 180 : 40)) })),
  ...HUES.map((h) => ({ name: `pale ${h}`, srgb: PRIMARY[h].map((on) => (on ? 220 : 170)) })),
]
const index = (name) => PATCHES.findIndex((p) => p.name === name)
const SATURATED = HUES.map(index)
const PALE = HUES.map((h) => index(`pale ${h}`))
const ALL = PATCHES.map((_, i) => i)

const decode = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
const apply = (m, v) => [0, 1, 2].map((r) => m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2])
function invert(m) {
  const [a, b, c, d, e, f, g, h, k] = m
  const det = a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g)
  return [e * k - f * h, c * h - b * k, b * f - c * e, f * g - d * k, a * k - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map((v) => v / det)
}

const spread = (rgb) => Math.max(...rgb) - Math.min(...rgb)
/** CIELAB chroma C*ab of an sRGB 0..255 colour (D65). */
function chroma(rgb) {
  const [r, g, b] = rgb.map(decode)
  const xyz = [0.4124 * r + 0.3576 * g + 0.1805 * b, 0.2126 * r + 0.7152 * g + 0.0722 * b, 0.0193 * r + 0.1192 * g + 0.9505 * b]
  const f = (t) => (t > (6 / 29) ** 3 ? Math.cbrt(t) : t / (3 * (6 / 29) ** 2) + 4 / 29)
  const [fx, fy, fz] = [xyz[0] / 0.95047, xyz[1], xyz[2] / 1.08883].map(f)
  return Math.hypot(500 * (fx - fy), 200 * (fy - fz))
}
const maxDiff = (a, b) => Math.max(...a.flatMap((rgb, i) => rgb.map((v, c) => Math.abs(v - b[i][c]))))

/** Renders the patches (identity camera, no base curve) through the given layers. */
async function setup(page) {
  const { proPhotoToSrgb } = await page.evaluate(() => window.__harness.constants())
  const toProPhoto = invert(proPhotoToSrgb)
  const pixels = PATCHES.map((p) => apply(toProPhoto, p.srgb.map(decode)))
  return (layers, extra = {}) =>
    page.evaluate(([s]) => window.__harness.renderPatch(s), [{ camera: 'identity', baseCurve: false, pixels, layers, ...extra }])
}

const hslWith = (band, channel, value) => {
  const hsl = new Array(24).fill(0)
  hsl[band * 3 + channel] = value
  return hsl
}

test('a neutral layer is an identity and the patches survive the round trip', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const render = await setup(page)
    const plain = await render([])
    plain.forEach((rgb, i) => assert.ok(maxDiff([rgb], [PATCHES[i].srgb]) <= 1, `${PATCHES[i].name}: ${rgb}`))
    const one = await render([{}])
    assert.ok(maxDiff(one, plain) <= 1, `one neutral layer: ${JSON.stringify(one)}`)
    const two = await render([{}, {}])
    assert.ok(maxDiff(two, plain) <= 1, `two neutral layers: ${JSON.stringify(two)}`)
  })
})

test('tone controls: contrast, whites, blacks and the master curve', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const render = await setup(page)
    const plain = await render([])
    const g = (out, v) => out[index(`grey ${v}`)][1]

    const contrast = await render([{ contrast: 0.5 }])
    assert.ok(g(contrast, 64) < g(plain, 64) - 3, `contrast darkens 64: ${g(contrast, 64)}`)
    assert.ok(g(contrast, 192) > g(plain, 192) + 3, `contrast brightens 192: ${g(contrast, 192)}`)
    assert.ok(Math.abs(g(contrast, 128) - g(plain, 128)) <= 3, `contrast keeps 128: ${g(contrast, 128)}`)
    GREYS.forEach((v) => assert.ok(spread(contrast[index(`grey ${v}`)]) <= 1, 'contrast keeps greys neutral'))

    const whites = await render([{ whites: 0.5 }])
    const whitesLight = g(whites, 224) - g(plain, 224)
    const whitesMid = g(whites, 128) - g(plain, 128)
    assert.ok(whitesLight > whitesMid && whitesMid >= 0, `whites: lightest +${whitesLight}, mid +${whitesMid}`)

    const blacks = await render([{ blacks: -0.5 }])
    const blacksDark = g(plain, 64) - g(blacks, 64)
    const blacksMid = g(plain, 128) - g(blacks, 128)
    assert.ok(blacksDark > blacksMid && blacksMid >= 0, `blacks: darkest -${blacksDark}, mid -${blacksMid}`)

    const curve = await render([{ settings: { curves: { master: [[0, 0], [128, 160], [255, 255]] } } }])
    const grey128 = curve[index('grey 128')]
    assert.ok(grey128.every((v) => Math.abs(v - 160) <= 2), `master curve at 128: ${grey128}`)
  })
})

test('colour controls: saturation, vibrance, HSL, colour grading and grayscale', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const render = await setup(page)
    const plain = await render([])

    const grey = await render([{ saturation: -1 }])
    ALL.forEach((i) => assert.ok(spread(grey[i]) <= 2, `saturation -1, ${PATCHES[i].name}: ${grey[i]}`))

    const vibrance = await render([{ vibrance: 0.5 }])
    const gain = (i) => chroma(vibrance[i]) / chroma(plain[i])
    const paleGain = Math.min(...PALE.map(gain))
    const saturatedGain = Math.max(...SATURATED.map(gain))
    assert.ok(paleGain > 1 && paleGain > saturatedGain, `vibrance chroma gain: pale ${PALE.map(gain)}, saturated ${SATURATED.map(gain)}`)

    const redOut = await render([{ hsl: hslWith(0, 1, -1) }])
    assert.ok(spread(redOut[index('red')]) <= 2, `red band saturation -1, red: ${redOut[index('red')]}`)
    assert.ok(maxDiff([redOut[index('blue')]], [plain[index('blue')]]) <= 2, `red band saturation -1, blue: ${redOut[index('blue')]}`)

    const greenToAqua = await render([{ hsl: hslWith(3, 0, 1) }])
    const green = index('green')
    assert.ok(greenToAqua[green][2] > plain[green][2] + 10, `green band hue +1: ${plain[green]} to ${greenToAqua[green]}`)
    assert.ok(maxDiff([greenToAqua[index('red')]], [plain[index('red')]]) <= 2, 'green band hue leaves red')

    const graded = await render([{ grade: { shadows: [240, 0.5, 0] } }])
    const blueMinusRed = (out, name) => out[index(name)][2] - out[index(name)][0]
    const dark = blueMinusRed(graded, 'grey 64') - blueMinusRed(plain, 'grey 64')
    const light = blueMinusRed(graded, 'grey 192') - blueMinusRed(plain, 'grey 192')
    assert.ok(dark > 6, `shadow grade on the dark grey: blue - red rose by ${dark}`)
    assert.ok(Math.abs(light) < dark / 3, `shadow grade on the light grey: ${light} against ${dark} in the dark grey`)

    const mono = await render([{ grayscale: true }])
    ALL.forEach((i) => assert.ok(spread(mono[i]) <= 1, `grayscale, ${PATCHES[i].name}: ${mono[i]}`))
  })
})

test('keeps the layers after the WebGL context is lost and restored', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const pixels = [[0.05, 0.05, 0.05], [0.2, 0.2, 0.2], [0.3, 0.2, 0.12], [0.12, 0.25, 0.15]]
    const layers = [{ contrast: 0.4, settings: { curves: { master: [[0, 0], [128, 150], [255, 255]], red: [[0, 20], [255, 255]] } } }, { hsl: hslWith(3, 0, 0.5) }]
    const spec = { camera: 'identity', baseCurve: false, pixels }
    const plain = await page.evaluate(([s]) => window.__harness.renderPatch(s), [spec])
    const { before, restored, after } = await page.evaluate(([s]) => window.__harness.contextRoundTrip(s), [{ ...spec, layers }])
    assert.ok(maxDiff(before, plain) > 10, 'the layers change the patches')
    assert.equal(restored, true)
    assert.deepEqual(after, before)
  })
})

test('layer exposure is applied in the base pass and summed over the layers', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const { proPhotoToSrgb, exposureStopsPerUnit } = await page.evaluate(() => window.__harness.constants())
    const pixels = [[0.18, 0.18, 0.18], [0.3, 0.2, 0.12], [0.12, 0.25, 0.15], [0.05, 0.02, 0.03], [0.6, 0.55, 0.5]]
    const clamp01 = (v) => Math.min(1, Math.max(0, v))
    // The base pass with one stop of exposure: linear gain, clip, then the output pass.
    const expected = pixels.map((p) => apply(proPhotoToSrgb, p.map((v) => clamp01(v * 2 ** exposureStopsPerUnit))).map((v) => Math.round(encodeSrgb(clamp01(v)) * 255)))
    const render = (layers) => page.evaluate(([s]) => window.__harness.renderPatch(s), [{ camera: 'identity', baseCurve: false, pixels, layers }])
    const single = await render([{ exposure: 1 }])
    assert.ok(maxDiff(single, expected) <= 1, `exposure 1 in a layer: ${JSON.stringify(single)}, base pass: ${JSON.stringify(expected)}`)
    const split = await render([{ exposure: 0.25 }, { exposure: 0.75 }])
    assert.ok(maxDiff(split, expected) <= 1, `exposure split over two layers: ${JSON.stringify(split)}`)
  })
})
