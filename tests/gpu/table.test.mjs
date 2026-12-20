// The RGB table pass (a film profile's colour table) in a real browser, on one-row synthetic images.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encodeSrgb, rgbTable } from './dngReference.mjs'
import { withHarness } from './serve.mjs'

const N = 32
const clamp01 = (v) => Math.min(1, Math.max(0, v))
const decode = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
const apply = (m, v) => [0, 1, 2].map((r) => m[r * 3] * v[0] + m[r * 3 + 1] * v[1] + m[r * 3 + 2] * v[2])
function invert(m) {
  const [a, b, c, d, e, f, g, h, k] = m
  const det = a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g)
  return [e * k - f * h, c * h - b * k, b * f - c * e, f * g - d * k, a * k - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map((v) => v / det)
}
const maxDiff = (a, b) => Math.max(...a.flatMap((rgb, i) => rgb.map((v, c) => Math.abs(v - b[i][c]))))
const spread = (rgb) => Math.max(...rgb) - Math.min(...rgb)
const identityNode = (i) => Math.round((i * 65535) / (N - 1))

/**
 * A 32-division table as plain JSON: fn maps a node's identity colour (0..1, in the table's encoding) to its output.
 * Codes default to the most common RNI ones: sRGB primaries, sRGB gamma, gamut clipped.
 */
function table(fn, codes = {}) {
  const samples = []
  for (let r = 0; r < N; r++)
    for (let g = 0; g < N; g++)
      for (let b = 0; b < N; b++) {
        const out = fn([identityNode(r), identityNode(g), identityNode(b)].map((v) => v / 65535), [r, g, b])
        samples.push(...out.map((v) => Math.round(clamp01(v) * 65535)))
      }
  return { divisions: N, samples, primaries: 0, gamma: 1, gamut: 0, minAmount: 0, maxAmount: 2, ...codes }
}
const IDENTITY = (c) => c
const INVERT_RED = (c) => [1 - c[0], c[1], c[2]]
/** Pulls every colour 70% of the way towards its channel mean. */
const DESATURATE = (c) => {
  const mean = (c[0] + c[1] + c[2]) / 3
  return c.map((v) => mean + 0.3 * (v - mean))
}

/** Renders linear ProPhoto pixels (identity camera, no base curve). */
const render = (page, pixels, extra = {}) =>
  page.evaluate(([s]) => window.__harness.renderPatch(s), [{ camera: 'identity', baseCurve: false, pixels, ...extra }])

/** sRGB 0..255 colours as linear ProPhoto pixels. */
async function fromSrgb(page, colours) {
  const { proPhotoToSrgb } = await page.evaluate(() => window.__harness.constants())
  const toProPhoto = invert(proPhotoToSrgb)
  return { pixels: colours.map((c) => apply(toProPhoto, c.map(decode))), proPhotoToSrgb }
}

const COLOURS = [[64, 64, 64], [128, 128, 128], [230, 230, 230], [255, 0, 0], [200, 60, 30], [40, 160, 90], [30, 70, 200], [240, 200, 60]]
/** Linear ProPhoto colours, the first three outside the sRGB and Adobe RGB gamuts. */
const WIDE = [[0.05, 0.6, 0.05], [0.05, 0.05, 0.4], [0.02, 0.15, 0.2], [0.3, 0.05, 0.02], [0.1, 0.4, 0.3], [0.18, 0.18, 0.18], [0.6, 0.5, 0.45]]

test('an identity table changes no pixel at any amount', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const { pixels } = await fromSrgb(page, COLOURS)
    const all = [...pixels, ...WIDE]
    const plain = await render(page, all)
    for (const amount of [0, 0.5, 1, 2]) {
      const out = await render(page, all, { table: { table: table(IDENTITY), amount } })
      assert.ok(maxDiff(out, plain) <= 1, `amount ${amount}: ${JSON.stringify(out)} against ${JSON.stringify(plain)}`)
    }
  })
})

test('amount 0, 0.5 and 1 of a table that inverts red', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const { pixels } = await fromSrgb(page, [[255, 0, 0]])
    const at = async (amount) => (await render(page, pixels, { table: { table: table(INVERT_RED), amount } }))[0]
    const near = (rgb, expected, what) => assert.ok(maxDiff([rgb], [expected]) <= 2, `${what}: ${rgb}, expected ${expected} ±2`)
    near(await at(1), [0, 0, 0], 'amount 1')
    near(await at(0), [255, 0, 0], 'amount 0')
    near(await at(0.5), [127.5, 0, 0], 'amount 0.5')
  })
})

test('an sRGB-coded table is indexed by sRGB-encoded sRGB values', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const { proPhotoToSrgb } = await page.evaluate(() => window.__harness.constants())
    const toProPhoto = invert(proPhotoToSrgb)
    const node = 16 / 31
    // A grey on node 16 once encoded with the sRGB curve, and a grey whose linear value is that of node 16.
    const encodedOnNode = apply(toProPhoto, [node, node, node].map((v) => decode(v * 255)))
    const linearOnNode = apply(toProPhoto, [node, node, node])
    const onlyNode16 = (c, [r, g, b]) => (r === 16 && g === 16 && b === 16 ? [c[0] - 0.2, c[1], c[2] + 0.2] : c)
    const plain = await render(page, [encodedOnNode, linearOnNode])
    const out = await render(page, [encodedOnNode, linearOnNode], { table: { table: table(onlyNode16), amount: 1 } })
    assert.ok(out[0][2] - out[0][0] > 60, `grey encoded on the node: ${plain[0]} to ${out[0]}`)
    assert.ok(maxDiff([out[1]], [plain[1]]) <= 1, `grey linear on the node: ${plain[1]} to ${out[1]}`)
  })
})

test('an Adobe RGB, gamma 2.2 table with gamut extension matches the DNG SDK reference', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const { pixels, proPhotoToSrgb } = await fromSrgb(page, COLOURS)
    const all = [...pixels, ...WIDE]
    const expected = (t, amount) => all.map((p) => apply(proPhotoToSrgb, rgbTable(p, t, amount)).map((v) => Math.round(encodeSrgb(clamp01(v)) * 255)))
    for (const [name, fn] of [['inverted red', INVERT_RED], ['desaturated', DESATURATE]]) {
      for (const gamut of [1, 0]) {
        const t = table(fn, { primaries: 1, gamma: 3, gamut })
        for (const amount of [1, 0.6]) {
          const out = await render(page, all, { table: { table: t, amount } })
          const ref = expected(t, amount)
          assert.ok(maxDiff(out, ref) <= 2, `${name}, gamut ${gamut}, amount ${amount}: ${JSON.stringify(out)}, reference ${JSON.stringify(ref)}`)
        }
      }
    }
    // The codes matter: the same nodes read as sRGB, or with the gamut clipped, give other colours.
    const adobe = await render(page, all, { table: { table: table(INVERT_RED, { primaries: 1, gamma: 3, gamut: 1 }), amount: 1 } })
    const srgb = await render(page, all, { table: { table: table(INVERT_RED), amount: 1 } })
    assert.ok(adobe[3][0] > srgb[3][0] + 20, `red patch: Adobe RGB table ${adobe[3]}, sRGB table ${srgb[3]}`)
    const extended = await render(page, all, { table: { table: table(DESATURATE, { primaries: 1, gamma: 3, gamut: 1 }), amount: 1 } })
    const clipped = await render(page, all, { table: { table: table(DESATURATE, { primaries: 1, gamma: 3, gamut: 0 }), amount: 1 } })
    assert.ok(maxDiff(extended.slice(COLOURS.length, COLOURS.length + 3), clipped.slice(COLOURS.length, COLOURS.length + 3)) > 10, 'gamut extension changes the wide colours')
  })
})

test('the table goes after the first layer or after all layers', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const { pixels } = await fromSrgb(page, COLOURS)
    const tint = (c) => [c[0], c[1], c[2] + 0.15]
    const layers = [{}, { saturation: -1 }]
    const between = await render(page, pixels, { layers, table: { table: table(tint), amount: 1 }, tablePosition: 'betweenLayers' })
    between.forEach((rgb, i) => assert.ok(spread(rgb) <= 2, `betweenLayers, colour ${COLOURS[i]}: ${rgb}`))
    const after = await render(page, pixels, { layers, table: { table: table(tint), amount: 1 }, tablePosition: 'afterLayers' })
    after.forEach((rgb, i) => assert.ok(rgb[2] - rgb[0] > 10, `afterLayers, colour ${COLOURS[i]}: ${rgb}`))
  })
})

test('two tables are drawn one after the other, in the order of the list', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const { pixels, proPhotoToSrgb } = await fromSrgb(page, COLOURS)
    const invert = table(INVERT_RED)
    const desaturate = table(DESATURATE)
    // The reference of the single-table tests, the second table applied to the output of the first.
    const expected = (first, second) =>
      pixels.map((p) => apply(proPhotoToSrgb, rgbTable(rgbTable(p, first, 1), second, 1)).map((v) => Math.round(encodeSrgb(clamp01(v)) * 255)))
    const invertFirst = await render(page, pixels, { tables: [{ table: invert, amount: 1 }, { table: desaturate, amount: 1 }] })
    const desaturateFirst = await render(page, pixels, { tables: [{ table: desaturate, amount: 1 }, { table: invert, amount: 1 }] })
    assert.ok(maxDiff(invertFirst, desaturateFirst) > 8, `the order matters: ${JSON.stringify(invertFirst)} against ${JSON.stringify(desaturateFirst)}`)
    for (const [name, out, ref] of [
      ['inverted red, then desaturated', invertFirst, expected(invert, desaturate)],
      ['desaturated, then inverted red', desaturateFirst, expected(desaturate, invert)],
    ]) {
      assert.ok(maxDiff(out, ref) <= 2, `${name}: ${JSON.stringify(out)}, reference ${JSON.stringify(ref)}`)
    }

    // A second table at amount 0 leaves the first alone.
    const alone = await render(page, pixels, { table: { table: invert, amount: 1 } })
    const withIdle = await render(page, pixels, { tables: [{ table: invert, amount: 1 }, { table: desaturate, amount: 0 }] })
    assert.deepEqual(withIdle, alone)

    // after counts the layers drawn before the table, as tablePosition does for the shorthand.
    const layers = [{ exposure: 0.5 }, { saturation: -0.6 }]
    const tint = table((c) => [c[0], c[1], c[2] + 0.15])
    const listed = await render(page, pixels, { layers, tables: [{ table: tint, amount: 1, after: 1 }] })
    const shorthand = await render(page, pixels, { layers, table: { table: tint, amount: 1 }, tablePosition: 'betweenLayers' })
    const atEnd = await render(page, pixels, { layers, table: { table: tint, amount: 1 } })
    assert.deepEqual(listed, shorthand)
    assert.ok(maxDiff(listed, atEnd) > 2, 'the layers do not commute with the table')
  })
})

test('keeps the table after the WebGL context is lost and restored', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const { pixels } = await fromSrgb(page, COLOURS)
    const spec = { camera: 'identity', baseCurve: false, pixels }
    const plain = await page.evaluate(([s]) => window.__harness.renderPatch(s), [spec])
    const withTable = { ...spec, table: { table: table(INVERT_RED, { primaries: 1, gamma: 3, gamut: 1 }), amount: 1 } }
    const { before, restored, after } = await page.evaluate(([s]) => window.__harness.contextRoundTrip(s), [withTable])
    assert.ok(maxDiff(before, plain) > 10, 'the table changes the patches')
    assert.equal(restored, true)
    assert.deepEqual(after, before)
  })
})

test('keeps two tables, in their order, after the WebGL context is lost and restored', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const { pixels } = await fromSrgb(page, COLOURS)
    const spec = { camera: 'identity', baseCurve: false, pixels }
    const oneTable = await page.evaluate(([s]) => window.__harness.renderPatch(s), [{ ...spec, table: { table: table(INVERT_RED), amount: 1 } }])
    // The same made-up tables as the two-table test above.
    const withTables = { ...spec, tables: [{ table: table(INVERT_RED), amount: 1 }, { table: table(DESATURATE), amount: 1 }] }
    const { before, restored, after } = await page.evaluate(([s]) => window.__harness.contextRoundTrip(s), [withTables])
    assert.ok(maxDiff(before, oneTable) > 8, 'the second table changes the patches')
    assert.equal(restored, true)
    assert.deepEqual(after, before)
  })
})
