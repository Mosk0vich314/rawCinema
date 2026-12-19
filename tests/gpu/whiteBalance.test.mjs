// The white-balance gains in a real browser: a synthetic camera profile (src/domain/dcp/dcp.testutil.ts) and an
// invented as-shot neutral, rendered through the base pass as shot and at 3000 K and 12000 K. A pixel the sensor
// clipped must come out neutral, and a mid-grey that is neutral under the chosen light must come out as a neutral
// mid-grey does as shot (the gains keep the exposure of the mid-tones).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withHarness } from './serve.mjs'

/** An invented camera neutral (green 1), not taken from any photo. */
const AS_SHOT = [0.5, 1, 0.6]
const CLIPPED = [1, 1, 1]
const GREY = 0.18

const spread = (rgb) => Math.max(...rgb) - Math.min(...rgb)

const cameras = (page, temperature) =>
  page.evaluate(([s]) => window.__harness.whiteBalanceCameras(s), [{ asShot: AS_SHOT, temperature, tint: 0 }])
const renderPatch = (page, spec) => page.evaluate(([s]) => window.__harness.renderPatch(s), [spec])

test('keeps a clipped pixel neutral and the exposure of a mid-grey under white-balance gains', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    for (const temperature of [3000, 12000]) {
      const { asShot, chosen, neutral } = await cameras(page, temperature)
      // The gains must be at work: the matrix differs from the as-shot one.
      assert.ok(chosen.cameraToProPhoto.some((v, i) => Math.abs(v - asShot.cameraToProPhoto[i]) > 0.01), `${temperature} K: the matrix did not change`)

      // Decoded camera RGB of a mid-grey lit by the chosen light: raw GREY * neutral, divided by the as-shot neutral.
      const litGrey = neutral.map((v, i) => (GREY * v) / AS_SHOT[i])
      const [clipped, grey, plainGrey] = await renderPatch(page, { camera: chosen, pixels: [CLIPPED, litGrey, [GREY, GREY, GREY]] })
      const [shotClipped, shotGrey] = await renderPatch(page, { camera: asShot, pixels: [CLIPPED, [GREY, GREY, GREY]] })

      assert.ok(spread(shotClipped) <= 1, `as shot: the clipped pixel is ${shotClipped}`)
      assert.ok(spread(clipped) <= 2, `${temperature} K: the clipped pixel took a cast: ${clipped}`)
      assert.ok(clipped[1] > 200, `${temperature} K: the clipped pixel is no longer near white: ${clipped}`)
      assert.ok(
        grey.every((v, c) => Math.abs(v - shotGrey[c]) <= 3),
        `${temperature} K: the mid-grey lit by that light is ${grey}, as shot a neutral mid-grey is ${shotGrey}`,
      )
      // The as-shot grey takes the colour the new white balance gives it: warmer at a higher temperature.
      if (temperature > 6000) assert.ok(plainGrey[0] > plainGrey[2] + 5, `${temperature} K: the as-shot grey is not warmer: ${plainGrey}`)
      else assert.ok(plainGrey[2] > plainGrey[0] + 5, `${temperature} K: the as-shot grey is not cooler: ${plainGrey}`)
    }
  })
})
