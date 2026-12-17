// The comparison tool's measurement in a real browser, on a synthetic pair with a known difference: the reference
// goes through PNG encoding and the same image reader as a reference JPEG, then the same downscale and CIEDE2000.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withHarness } from './serve.mjs'

/** RGBA of the given size whose pixel (x, y) has grey value v(x, y), base64. */
function greyImage(width, height, v) {
  const out = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out.set([v(x, y), v(x, y), v(x, y), 255], (y * width + x) * 4)
  return Buffer.from(out).toString('base64')
}

// Independent of src/domain/compare: L* of an sRGB grey, and CIEDE2000 between two greys (a* = b* = 0, so only the
// lightness term remains, divided by S_L).
const lightness = (v) => {
  const c = v / 255
  const y = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  return y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (24389 / 27) * y
}
const greyDeltaE = (v1, v2) => {
  const [l1, l2] = [lightness(v1), lightness(v2)]
  const m = (l1 + l2) / 2 - 50
  return Math.abs(l2 - l1) / (1 + (0.015 * m * m) / Math.sqrt(20 + m * m))
}

test('measures a synthetic render against a synthetic reference with a known difference', { timeout: 120000 }, async () => {
  // Render 32x24 at twice the output size: a pixel checker of 100 and 156, every 2x2 block averaging 128.
  // Reference 64x48 at four times the output size: 128 on the left half, 110 on the right half (a difference below the map's white). Output 16x12.
  const spec = {
    render: greyImage(32, 24, (x, y) => ((x + y) % 2 ? 156 : 100)),
    renderWidth: 32,
    renderHeight: 24,
    reference: greyImage(64, 48, (x) => (x < 32 ? 128 : 110)),
    referenceWidth: 64,
    referenceHeight: 48,
    longEdge: 16,
  }
  await withHarness(async (page) => {
    const r = await page.evaluate(([s]) => window.__harness.measureSynthetic(s), [spec])
    const d = greyDeltaE(128, 110)
    assert.deepEqual([r.width, r.height], [16, 12])
    assert.ok(Math.abs(r.mean - d / 2) < 1e-3, `mean ${r.mean}, expected ${d / 2}`)
    assert.ok(Math.abs(r.p95 - d) < 1e-3, `p95 ${r.p95}, expected ${d}`)
    assert.ok(Math.abs(r.meanLightness.render - lightness(128)) < 1e-3, `render L* ${r.meanLightness.render}`)
    const referenceL = (lightness(128) + lightness(110)) / 2
    assert.ok(Math.abs(r.meanLightness.reference - referenceL) < 1e-3, `reference L* ${r.meanLightness.reference}`)

    // Both reference greys are midtones (L* 46 and 54); the centre and the corners straddle the two halves equally.
    const { bands, regions } = r.breakdown
    assert.equal(bands.midtones.fraction, 1)
    assert.deepEqual([bands.shadows.fraction, bands.highlights.fraction], [0, 0])
    assert.ok(Math.abs(bands.midtones.mean - d / 2) < 1e-3, `midtones mean ${bands.midtones.mean}`)
    assert.ok(Math.abs(bands.midtones.lightnessDifference - (lightness(128) - referenceL)) < 1e-3)
    assert.ok(Math.abs(regions.centre.mean - d / 2) < 1e-3, `centre mean ${regions.centre.mean}`)
    assert.ok(Math.abs(regions.corners.mean - d / 2) < 1e-3, `corners mean ${regions.corners.mean}`)

    // Side by side: render (128), reference (128 | 110), map (0 | the difference scaled so that 20 is white).
    const side = new Uint8Array(Buffer.from(r.side, 'base64'))
    const at = (x, y) => [...side.subarray((y * 48 + x) * 4, (y * 48 + x) * 4 + 4)]
    const map = Math.round((d / 20) * 255)
    assert.ok(map > 0 && map < 255, `map value ${map} lies inside the scale`)
    for (const y of [0, 11]) {
      for (const x of [0, 15]) assert.deepEqual(at(x, y), [128, 128, 128, 255], `render at ${x},${y}`)
      assert.deepEqual(at(16, y), [128, 128, 128, 255])
      assert.deepEqual(at(31, y), [110, 110, 110, 255])
      assert.deepEqual(at(32, y), [0, 0, 0, 255])
      assert.deepEqual(at(47, y), [map, map, map, 255])
    }
    assert.equal(r.sidePng, r.side, 'the side-by-side PNG holds exactly the measured images')
  })
})
