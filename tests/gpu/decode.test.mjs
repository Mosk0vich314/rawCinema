// RAW decoding in a real browser: libraw-wasm's worker and WebAssembly must load through Vite.
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { test } from 'node:test'
import { local, samplePath, withHarness } from './serve.mjs'
import { syntheticDng } from './syntheticDng.mjs'

const ARW = 'DSC01985.ARW'
const jpeg = local?.samplesDir ? readdirSync(local.samplesDir).find((f) => /\.jpe?g$/i.test(f)) : undefined
const skip = !samplePath(ARW) || !jpeg ? 'needs tools/local.json with DSC01985.ARW and a JPEG in samplesDir' : false

test('decodes a Sony ARW at half size, rejects a JPEG and recovers', { skip, timeout: 300000 }, async () => {
  await withHarness(async (page) => {
    const decode = (name) => page.evaluate(([n]) => window.__harness.decodeSample(n, true), [name])

    const image = await decode(ARW)
    assert.equal(image.width, 3120)
    assert.equal(image.height, 2084)
    assert.deepEqual(image.crop, { left: 185, top: 10, width: 2752, height: 2064 })
    assert.match(image.model, /ILCE-6700/)
    ;[0.5438, 1, 0.3716].forEach((v, i) => assert.ok(Math.abs(image.neutral[i] - v) < 1e-3, `neutral ${image.neutral}`))
    assert.ok(image.mean.every((v) => v > 0 && v < 1), `mean ${image.mean}`)
    // LibRaw knows a matrix for the camera (the fallback without a camera profile): not the identity, rows summing to 1.
    assert.ok(image.rgbCam, 'LibRaw gives no camera matrix for the a6700')
    for (let r = 0; r < 3; r++) assert.ok(Math.abs(image.rgbCam[r * 3] + image.rgbCam[r * 3 + 1] + image.rgbCam[r * 3 + 2] - 1) < 1e-3, `rgbCam ${image.rgbCam}`)

    const failure = await page.evaluate(async ([n]) => {
      try {
        await window.__harness.decodeSample(n, true)
        return 'resolved'
      } catch (e) {
        return e.name
      }
    }, [jpeg])
    assert.equal(failure, 'DecodeError')

    const again = await decode(ARW)
    assert.deepEqual([again.width, again.height], [3120, 2084])
  })
})

test("hands on LibRaw's camera-to-sRGB matrix built from the file's colour matrix", { timeout: 120000 }, async () => {
  // An invented XYZ-to-camera matrix. LibRaw (dcraw's cam_xyz_coeff) multiplies it by sRGB-to-XYZ (D65), scales each
  // row to sum to 1 and inverts the result.
  const colorMatrix = [0.9, -0.2, -0.1, -0.3, 1.1, 0.2, 0, 0.1, 0.6]
  const xyzRgb = [0.412453, 0.35758, 0.180423, 0.212671, 0.71516, 0.072169, 0.019334, 0.119193, 0.950227]
  const camRgb = [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => colorMatrix[r * 3] * xyzRgb[c] + colorMatrix[r * 3 + 1] * xyzRgb[3 + c] + colorMatrix[r * 3 + 2] * xyzRgb[6 + c]))
  const scaled = camRgb.map((v, i) => v / (camRgb[Math.floor(i / 3) * 3] + camRgb[Math.floor(i / 3) * 3 + 1] + camRgb[Math.floor(i / 3) * 3 + 2]))
  const expected = invert3(scaled)
  const dng = syntheticDng({ width: 64, height: 64, black: 512, white: 16383, value: () => 4000, colorMatrix })
  await withHarness(async (page) => {
    const image = await page.evaluate(([b]) => window.__harness.decodeSample({ base64: b }, true), [dng.toString('base64')])
    assert.ok(image.rgbCam, 'no matrix')
    image.rgbCam.forEach((v, i) => assert.ok(Math.abs(v - expected[i]) < 1e-3, `rgbCam ${image.rgbCam}, expected ${expected}`))
  })
})

function invert3([a, b, c, d, e, f, g, h, k]) {
  const det = a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g)
  return [e * k - f * h, c * h - b * k, b * f - c * e, f * g - d * k, a * k - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map((v) => v / det)
}

test('the decoded data is linear in the sensor values (no gamma curve from LibRaw)', { skip, timeout: 300000 }, async () => {
  await withHarness(async (page) => {
    // Shadows and midtones of the raw scale. With LibRaw's default BT.709 curve the median ratios were 4.49, 4.17 and 2.95.
    const bands = [[0.005, 0.02], [0.02, 0.08], [0.08, 0.5]]
    const result = await page.evaluate(([n, b]) => window.__harness.decodeLinearity(n, b), [ARW, bands])
    for (const band of result) {
      assert.ok(band.pixels > 1000, `band ${band.low}-${band.high} holds ${band.pixels} pixels`)
      assert.ok(Math.abs(band.ratio - 1) < 0.02, `decoded green / sensor green, median per band: ${JSON.stringify(result)}`)
    }
  })
})

test('a frame whose brightest value lies below the white level keeps its level (no maximum adjustment)', { timeout: 120000 }, async () => {
  // LibRaw by default lowers the white level to the frame's brightest value when that exceeds 75 % of it
  // (adjust_maximum_thr), which would brighten this ramp, topping out at 85 % of the range, by 1 / 0.85.
  const black = 512
  const white = 16383
  const top = 0.85
  const width = 256
  const dng = syntheticDng({ width, height: 128, black, white, value: (_row, col) => Math.round(black + (white - black) * top * (0.01 + (0.99 * (col >> 1)) / (width / 2 - 1))) })
  await withHarness(async (page) => {
    const bands = [[0.005, 0.3], [0.3, 0.9]]
    const result = await page.evaluate(([b64, b]) => window.__harness.decodeLinearity({ base64: b64 }, b), [dng.toString('base64'), bands])
    for (const band of result) {
      assert.ok(band.pixels > 100, `band ${band.low}-${band.high} holds ${band.pixels} pixels`)
      assert.ok(Math.abs(band.ratio - 1) < 0.01, `decoded green / sensor green, median per band: ${JSON.stringify(result)}`)
    }
  })
})
