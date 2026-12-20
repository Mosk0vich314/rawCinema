// The base pass of the WebGL2 renderer in a real browser: camera profile, exposure, base tone curve, sRGB output.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { encodeSrgb, referencePatch, rgbTone, rgbToHsv } from './dngReference.mjs'
import { cameraProfilePath, root, samplePath, withHarness } from './serve.mjs'

const near = (actual, expected, tolerance, what) =>
  assert.ok(
    actual.length === expected.length && actual.every((v, i) => Math.abs(v - expected[i]) <= tolerance),
    `${what}: got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)} ±${tolerance}`,
  )

const spread = (rgb) => Math.max(...rgb) - Math.min(...rgb)

const renderPatch = (page, spec) => page.evaluate(([s]) => window.__harness.renderPatch(s), [spec])
const constants = (page) => page.evaluate(() => window.__harness.constants())

/** A synthetic profile: a matrix whose transpose gives different colours (rows sum to 1, columns do not), a 2.5D
 *  hue/sat map and a 3D look table whose entries all differ, so swapped axes or indices change the result. */
function syntheticCamera() {
  const hueSatDims = [6, 3, 1]
  const hueSat = []
  for (let h = 0; h < 6; h++) for (let s = 0; s < 3; s++) hueSat.push(5 * h - 3 * s + 2, 0.8 + 0.1 * h + 0.05 * s, 1 + 0.02 * h - 0.03 * s)
  const lookTableDims = [4, 2, 3]
  const lookTable = []
  for (let v = 0; v < 3; v++)
    for (let h = 0; h < 4; h++) for (let s = 0; s < 2; s++) lookTable.push(-4 * h + 6 * s + 2 * v, 1.1 - 0.1 * s + 0.05 * v, 0.9 + 0.1 * v - 0.05 * h)
  return {
    cameraToProPhoto: [0.9, 0.15, -0.05, 0.05, 0.8, 0.15, 0.1, -0.2, 1.1],
    hueSatDims,
    hueSat,
    lookTableDims,
    lookTable,
    baselineExposureOffset: 0.25,
  }
}

// Moderate colours around the hue circle, mostly inside sRGB so that clipping does not hide differences. No exact grey:
// its hue is undefined, and float rounding in the matrix picks an arbitrary one on CPU and GPU alike.
const COLOURS = [[0.3, 0.2, 0.12], [0.12, 0.25, 0.15], [0.15, 0.18, 0.35], [0.3, 0.15, 0.25], [0.35, 0.3, 0.12], [0.12, 0.22, 0.28], [0.05, 0.02, 0.03], [0.4, 0.35, 0.3]]

test("renders with LibRaw's matrix alone when there is no camera profile", { timeout: 120000 }, async () => {
  // An invented camera-to-sRGB matrix whose rows sum to 1, as LibRaw's rgb_cam does; without the base curve the
  // output is the sRGB encoding of rgbCam times the camera colour, with no hue/sat map in between.
  const rgbCam = [1.7, -0.6, -0.1, -0.2, 1.5, -0.3, 0.05, -0.45, 1.4]
  const pixels = [[0.3, 0.25, 0.2], [0.2, 0.3, 0.25], [0.2, 0.22, 0.35], [0.5, 0.5, 0.5]]
  await withHarness(async (page) => {
    const out = await renderPatch(page, { camera: { rgbCam }, baseCurve: false, pixels })
    pixels.forEach((p, i) => {
      const linear = [0, 1, 2].map((r) => rgbCam[r * 3] * p[0] + rgbCam[r * 3 + 1] * p[1] + rgbCam[r * 3 + 2] * p[2])
      near(out[i], linear.map((v) => encodeSrgb(v) * 255), 1, `pixel ${i}`)
    })
  })
})

test('renders synthetic patches through the base pass', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const identity = { camera: 'identity', baseCurve: false }
    const { exposureStopsPerUnit } = await constants(page)

    const greys = await renderPatch(page, { ...identity, pixels: [[0, 0, 0], [0.18, 0.18, 0.18], [1, 1, 1]] })
    near(greys[0], [0, 0, 0], 1, 'black')
    near(greys[1], [118, 118, 118], 1, 'linear 0.18')
    near(greys[2], [255, 255, 255], 1, 'white')

    // One stop of gain whatever the tuning constant.
    const brighter = await renderPatch(page, { ...identity, exposure: 1 / exposureStopsPerUnit, pixels: [[0.18, 0.18, 0.18]] })
    near(brighter[0], [162, 162, 162], 1, 'linear 0.18 one stop brighter')

    // ProPhoto primaries and a saturated green lie outside sRGB: negative channels clip to 0, overflows to 255.
    const saturated = await renderPatch(page, { ...identity, pixels: [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.05, 0.5, 0.05]] })
    near(saturated[0], [255, 0, 0], 1, 'ProPhoto red')
    near(saturated[1], [0, 255, 0], 1, 'ProPhoto green')
    near(saturated[2], [0, 0, 255], 1, 'ProPhoto blue')
    near([saturated[3][0], saturated[3][2]], [0, 0], 1, 'red and blue of a saturated ProPhoto green')
    assert.ok(saturated[3][1] > 150 && saturated[3][1] < 255, `green of a saturated ProPhoto green: ${saturated[3]}`)
  })
})

test('applies the camera matrix, hue/sat map, exposure and look table like the DNG SDK', { timeout: 60000 }, async () => {
  await withHarness(async (page) => {
    const k = await constants(page)
    const camera = syntheticCamera()
    for (const exposure of [0, 0.5]) {
      const out = await renderPatch(page, { camera, exposure, baseCurve: false, pixels: COLOURS })
      out.forEach((rgb, i) => near(rgb, referencePatch(COLOURS[i], camera, exposure, k), 1, `patch ${COLOURS[i]} at exposure ${exposure}`))
    }
    // The tables must matter for this test to mean anything: without them the same patches come out differently.
    const plain = { ...camera, hueSat: camera.hueSat.map((v, i) => [0, 1, 1][i % 3]), lookTable: undefined, lookTableDims: undefined }
    const withoutTables = await renderPatch(page, { camera: plain, baseCurve: false, pixels: COLOURS })
    const withTables = await renderPatch(page, { camera, baseCurve: false, pixels: COLOURS })
    assert.ok(withTables.some((rgb, i) => rgb.some((v, c) => Math.abs(v - withoutTables[i][c]) > 5)), 'the synthetic tables change the colours')
  })
})

test('applies the base curve to grey as the CPU curve does and preserves hue', { timeout: 60000 }, async () => {
  await withHarness(async (page) => {
    const colour = [0.3, 0.18, 0.1] // stays inside sRGB after the curve, so the output can be inverted
    const inputs = [0.18, ...colour]
    const curved = await page.evaluate(([xs]) => xs.map((x) => window.__harness.baseCurve(x)), [inputs])
    const curve = (x) => curved[inputs.indexOf(x)]
    const { proPhotoToSrgb: m } = await constants(page)

    const grey = await renderPatch(page, { camera: 'identity', baseCurve: true, pixels: [[0.18, 0.18, 0.18]] })
    const expected = Math.round(encodeSrgb(curve(0.18)) * 255)
    near(grey[0], [expected, expected, expected], 1, 'base-curved 0.18 grey')

    const [out] = await renderPatch(page, { camera: 'identity', baseCurve: true, pixels: [colour] })
    const decode = (v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
    const det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6])
    const inv = [
      m[4] * m[8] - m[5] * m[7], m[2] * m[7] - m[1] * m[8], m[1] * m[5] - m[2] * m[4],
      m[5] * m[6] - m[3] * m[8], m[0] * m[8] - m[2] * m[6], m[2] * m[3] - m[0] * m[5],
      m[3] * m[7] - m[4] * m[6], m[1] * m[6] - m[0] * m[7], m[0] * m[4] - m[1] * m[3],
    ].map((v) => v / det)
    const linear = out.map(decode)
    const proPhoto = [0, 1, 2].map((r) => inv[r * 3] * linear[0] + inv[r * 3 + 1] * linear[1] + inv[r * 3 + 2] * linear[2])

    const hueIn = rgbToHsv(colour)[0]
    const hueGpu = rgbToHsv(proPhoto)[0]
    const hueReference = rgbToHsv(rgbTone(colour, curve))[0]
    const huePerChannel = rgbToHsv(colour.map(curve))[0]
    assert.ok(Math.abs(hueReference - hueIn) < 1e-9, 'the SDK method preserves hue')
    assert.ok(Math.abs(huePerChannel - hueIn) > 0.05, `a per-channel curve shifts the hue: ${huePerChannel} vs ${hueIn}`)
    assert.ok(Math.abs(hueGpu - hueIn) < 0.02, `hue before ${hueIn}, after the curve ${hueGpu} (per channel would give ${huePerChannel})`)
  })
})

test('applies no base curve to a developed camera', { timeout: 60000 }, async () => {
  await withHarness(async (page) => {
    const camera = { cameraToProPhoto: [1, 0, 0, 0, 1, 0, 0, 0, 1], hueSatDims: [1, 1, 1], hueSat: [], baselineExposureOffset: 0 }
    const pixels = [[0.18, 0.18, 0.18], [0.3, 0.18, 0.1]]
    const developedCurveOn = await renderPatch(page, { camera: { ...camera, developed: true }, baseCurve: true, pixels })
    const developedCurveOff = await renderPatch(page, { camera: { ...camera, developed: true }, baseCurve: false, pixels })
    const plainCurveOff = await renderPatch(page, { camera, baseCurve: false, pixels })
    const plainCurveOn = await renderPatch(page, { camera, baseCurve: true, pixels })
    pixels.forEach((_, i) => {
      near(developedCurveOn[i], developedCurveOff[i], 1, `developed camera, curve enabled or not, pixel ${i}`)
      near(developedCurveOn[i], plainCurveOff[i], 1, `developed camera against no curve, pixel ${i}`)
      assert.ok(
        plainCurveOn[i].some((v, c) => Math.abs(v - developedCurveOn[i][c]) > 5),
        `a camera that is not developed gets the curve: ${plainCurveOn[i]} against ${developedCurveOn[i]}`,
      )
    })
  })
})

test('throws RendererUnavailable without WebGL2', { timeout: 60000 }, async () => {
  await withHarness(async (page) => {
    assert.equal(await page.evaluate(() => window.__harness.rendererUnavailable()), 'RendererUnavailable')
  })
})

test('rebuilds everything after the context is lost and restored', { timeout: 60000 }, async () => {
  await withHarness(async (page) => {
    for (const camera of ['identity', syntheticCamera()]) {
      const spec = { camera, exposure: 0.5, baseCurve: true, pixels: COLOURS }
      const { before, restored, after } = await page.evaluate(([s]) => window.__harness.contextRoundTrip(s), [spec])
      assert.equal(restored, true)
      assert.deepEqual(after, before)
    }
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
