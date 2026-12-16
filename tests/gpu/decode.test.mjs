// RAW decoding in a real browser: libraw-wasm's worker and WebAssembly must load through Vite.
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { test } from 'node:test'
import { local, samplePath, withHarness } from './serve.mjs'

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
