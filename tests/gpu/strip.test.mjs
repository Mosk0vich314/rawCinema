// The strip renderer in a real browser: a synthetic raw file rendered as film-strip frames through three recipes.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withHarness } from './serve.mjs'
import { syntheticDng } from './syntheticDng.mjs'

const CSS_HEIGHT = 84
const DPR = 2
/** 1200 x 900 sensor sites (600 x 450 at half size): a diagonal ramp, RGGB with unequal channels. */
const [width, height, black, white] = [1200, 900, 512, 16383]
const dng = syntheticDng({
  width,
  height,
  black,
  white,
  value: (row, col) => {
    const ramp = 0.05 + 0.4 * ((row / height + col / width) / 2)
    const channel = row % 2 === 0 && col % 2 === 0 ? 0.8 : row % 2 === 1 && col % 2 === 1 ? 0.6 : 1
    return Math.round(black + (white - black) * ramp * channel)
  },
}).toString('base64')

const grayscale = (amount) => ({ layers: [{ grayscale: true, grain: { amount } }] })

/** The frame size rule of src/engine/thumb/reduce.ts (frameSize). */
function frameSize(crop, cssHeight, dpr) {
  const h = Math.max(1, Math.min(360, Math.round(cssHeight * dpr)))
  return [Math.max(1, Math.round((crop.width / crop.height) * h)), h]
}

const rgbaOf = (frame) => Buffer.from(frame.rgba, 'base64')

function meanOf(rgba) {
  let sum = 0
  for (let i = 0; i < rgba.length; i += 4) sum += rgba[i] + rgba[i + 1] + rgba[i + 2]
  return sum / ((rgba.length / 4) * 3)
}

const stripFrames = (page, recipes) =>
  page.evaluate(([s]) => window.__harness.stripFrames(s), [{ dng, recipes, cssHeight: CSS_HEIGHT, dpr: DPR }])

test('renders one frame per recipe at the frame size, grain off', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const first = await stripFrames(page, [{}, { exposure: 1 }, grayscale(0.5)])
    const [w, h] = frameSize(first.crop, CSS_HEIGHT, DPR)
    assert.equal(first.frames.length, 3)
    for (const [i, frame] of first.frames.entries()) {
      assert.deepEqual([frame.width, frame.height], [w, h], `frame ${i} size`)
      assert.equal(rgbaOf(frame).length, w * h * 4, `frame ${i} bytes`)
    }

    const [neutral, brighter, gray] = first.frames.map(rgbaOf)
    assert.ok(meanOf(brighter) > meanOf(neutral) + 5, `exposure +1: mean ${meanOf(brighter)} against ${meanOf(neutral)}`)
    for (let i = 0; i < gray.length; i += 4) {
      if (gray[i] !== gray[i + 1] || gray[i] !== gray[i + 2]) assert.fail(`grayscale frame, pixel ${i / 4}: ${gray[i]} ${gray[i + 1]} ${gray[i + 2]}`)
    }

    // The same grayscale recipe without grain gives the very same bytes, so the strip removed the grain.
    const second = await stripFrames(page, [{}, { exposure: 1 }, grayscale(0)])
    assert.ok(rgbaOf(second.frames[2]).equals(gray), 'grayscale frame with grain 0.5 and with grain 0')
    assert.ok(rgbaOf(second.frames[0]).equals(neutral), 'neutral frame of two runs')
    // Grain at 0.5 is visible when the renderer is given it directly, so the comparison above means something.
    const patch = (amount) =>
      page.evaluate(([s]) => window.__harness.renderPatch(s), [{ camera: 'identity', pixels: Array(256).fill([0.18, 0.18, 0.18]), ...grayscale(amount) }])
    assert.notDeepEqual(await patch(0.5), await patch(0), 'grain 0.5 changes a direct render')

    assert.equal(first.timings.frames, 3)
    assert.equal(typeof first.timings.reelMs, 'number')
    assert.equal(typeof first.timings.firstFrameMs, 'number')
    assert.deepEqual([first.timings.frameWidth, first.timings.frameHeight], [w, h])
    assert.equal(first.timings.contextLosses, 0)
  })
})
