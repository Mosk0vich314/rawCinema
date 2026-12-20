// Developed pictures in a real browser: synthetic JPEGs built by the harness (a uniform colour or four coloured
// quadrants, with an EXIF Orientation or a Display P3 profile spliced in) and a synthetic DNG shell holding one as its
// preview go through decodePhoto, and the uniform ones through the renderer with no look. No real photo is involved.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withHarness } from './serve.mjs'

const makeJpeg = (page, spec) => page.evaluate(([s]) => window.__harness.makeJpeg(s), [spec])
const summary = (page, base64, opts) => page.evaluate(([b, o]) => window.__harness.decodePhotoSummary({ base64: b }, o), [base64, opts])
const renderDeveloped = (page, base64) => page.evaluate(([b]) => window.__harness.renderDeveloped({ base64: b }), [base64])

const near = (actual, expected, tolerance) => actual.every((v, i) => Math.abs(v - expected[i]) <= tolerance)

/** The quadrant colour a linear pixel shows: white when every channel is high, otherwise its strongest channel. */
const colourOf = ([r, g, b]) => (Math.min(r, g, b) > 0.5 ? 'white' : ['red', 'green', 'blue'][[r, g, b].indexOf(Math.max(r, g, b))])

/**
 * Upright corners (top left, top right, bottom right, bottom left) of the quadrants picture, stored as red, green,
 * blue, white clockwise from the top left, where a viewer applying the EXIF Orientation shows them.
 */
const UPRIGHT_CORNERS = {
  1: ['red', 'green', 'blue', 'white'],
  // 6: turned clockwise for display, the stored left edge (red over white) becomes the top (white, red).
  6: ['white', 'red', 'green', 'blue'],
  // 8: turned counter-clockwise, the stored left edge becomes the bottom (red at the left, white at the right).
  8: ['green', 'blue', 'white', 'red'],
}

/**
 * A minimal little-endian DNG shell: IFD0 a 16-bit LinearRaw image compressed with JPEG XL (52546) whose data is
 * junk, with Orientation 6; its one SubIFD the given JPEG as a full-size preview in one strip (NewSubfileType 1).
 */
function dngShell(jpeg, width, height) {
  const ifd0 = [
    [254, 4, 0], // NewSubfileType: main image
    [256, 4, width],
    [257, 4, height],
    [258, 3, 16],
    [259, 3, 52546], // Compression: JPEG XL
    [262, 3, 34892], // LinearRaw
    [273, 4, 'raw'], // StripOffsets
    [274, 3, 6], // Orientation
    [277, 3, 3],
    [279, 4, 64], // StripByteCounts
    [330, 4, 'sub'], // SubIFDs
    [50706, 1, [1, 7, 0, 0]], // DNGVersion
  ]
  const sub = [
    [254, 4, 1], // NewSubfileType: reduced-resolution image (the preview)
    [256, 4, width],
    [257, 4, height],
    [259, 3, 7], // JPEG
    [262, 3, 6], // YCbCr
    [273, 4, 'jpeg'],
    [277, 3, 3],
    [279, 4, jpeg.length],
  ]
  const ifdSize = (entries) => 2 + entries.length * 12 + 4
  const at = { ifd0: 8 }
  at.sub = at.ifd0 + ifdSize(ifd0)
  at.raw = at.sub + ifdSize(sub)
  at.jpeg = at.raw + 64
  const out = Buffer.alloc(at.jpeg + jpeg.length, 0x5a) // the junk raw data
  out.write('II', 0, 'latin1')
  out.writeUInt16LE(42, 2)
  out.writeUInt32LE(at.ifd0, 4)
  const writeIfd = (offset, entries) => {
    out.writeUInt16LE(entries.length, offset)
    entries.forEach(([tag, type, value], i) => {
      const p = offset + 2 + i * 12
      out.writeUInt16LE(tag, p)
      out.writeUInt16LE(type, p + 2)
      out.fill(0, p + 8, p + 12)
      if (Array.isArray(value)) {
        out.writeUInt32LE(value.length, p + 4)
        value.forEach((v, j) => out.writeUInt8(v, p + 8 + j))
        return
      }
      out.writeUInt32LE(1, p + 4)
      const v = typeof value === 'string' ? at[value] : value
      if (type === 3) out.writeUInt16LE(v, p + 8)
      else out.writeUInt32LE(v, p + 8)
    })
    out.writeUInt32LE(0, offset + 2 + entries.length * 12)
  }
  writeIfd(at.ifd0, ifd0)
  writeIfd(at.sub, sub)
  jpeg.copy(out, at.jpeg)
  return out
}

test('a developed JPEG rendered with no look gives back its own colours', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    for (const rgb of [
      [128, 128, 128],
      [200, 60, 40],
      [30, 90, 160],
    ]) {
      const jpeg = await makeJpeg(page, { width: 64, height: 48, rgb })
      const { width, height, centre } = await renderDeveloped(page, jpeg)
      assert.deepEqual([width, height], [64, 48])
      assert.ok(near(centre, rgb, 3), `${rgb} came out as ${centre}`)
    }
  })
})

test('the colours are converted once into Display P3: a P3 red stays P3 red, an sRGB red lands inside P3', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const p3 = await makeJpeg(page, { width: 64, height: 48, rgb: [255, 0, 0], p3: true })
    const plain = await makeJpeg(page, { width: 64, height: 48, rgb: [255, 0, 0] })
    for (const half of [false, true]) {
      const tagged = await summary(page, p3, { half })
      assert.equal(tagged.space, 'display-p3', `half ${half}: the page reports a canvas in ${tagged.space}, not display-p3`)
      assert.ok(near(tagged.centre, [1, 0, 0], 0.03), `half ${half}: the P3 red decoded to ${tagged.centre}`)
      const untagged = await summary(page, plain, { half })
      assert.equal(untagged.space, 'display-p3', `half ${half}: the page reports a canvas in ${untagged.space}, not display-p3`)
      // sRGB red in linear Display P3.
      assert.ok(near(untagged.centre, [0.8225, 0.0332, 0.0171], 0.03), `half ${half}: the sRGB red decoded to ${untagged.centre}`)
    }
  })
})

test('a JPEG with EXIF orientation 1, 6 or 8 comes out upright at full and at half size', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    for (const orientation of [1, 6, 8]) {
      const jpeg = await makeJpeg(page, { width: 80, height: 40, rgb: 'quadrants', orientation })
      const upright = orientation === 1 ? [80, 40] : [40, 80]
      for (const half of [false, true]) {
        const s = await summary(page, jpeg, { half })
        const label = `orientation ${orientation}, half ${half}`
        assert.deepEqual([s.width, s.height], half ? upright.map((v) => v / 2) : upright, `${label}: size`)
        assert.deepEqual(s.full, { width: upright[0], height: upright[1] }, `${label}: full size`)
        assert.equal(s.source, 'developed', label)
        assert.equal(s.reducedBy, 1, label)
        assert.deepEqual(s.corners.map(colourOf), UPRIGHT_CORNERS[orientation], `${label}: corners ${JSON.stringify(s.corners)}`)
      }
    }
  })
})

test("a DNG whose raw data is JPEG XL opens through its preview, turned once by the DNG's or the preview's orientation", { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    // The preview without EXIF takes the DNG's Orientation 6; one carrying its own Orientation 6 takes only its own.
    for (const own of [undefined, 6]) {
      const jpeg = Buffer.from(await makeJpeg(page, { width: 80, height: 40, rgb: 'quadrants', orientation: own }), 'base64')
      const dng = dngShell(jpeg, 80, 40).toString('base64')
      for (const half of [false, true]) {
        const s = await summary(page, dng, { half })
        const label = `preview orientation ${own ?? 'none'}, half ${half}`
        assert.equal(s.source, 'preview', label)
        assert.deepEqual([s.width, s.height], half ? [20, 40] : [40, 80], `${label}: size`)
        assert.deepEqual(s.full, { width: 40, height: 80 }, `${label}: full size`)
        assert.deepEqual(s.corners.map(colourOf), UPRIGHT_CORNERS[6], `${label}: corners ${JSON.stringify(s.corners)}`)
      }
    }
    const jpeg = Buffer.from(await makeJpeg(page, { width: 80, height: 40, rgb: 'quadrants' }), 'base64')
    const dng = dngShell(jpeg, 80, 40).toString('base64')
    const raw = await page.evaluate(async (b) => {
      try {
        await window.__harness.decodePhotoSummary({ base64: b }, { half: true, source: 'raw' })
        return 'resolved'
      } catch (e) {
        return `rejected: ${e.name}`
      }
    }, dng)
    assert.equal(raw, 'rejected: DecodeError', 'with source raw the shell must fail in LibRaw, without the preview')
  })
})

test('a preview taller than one band is turned band by band', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    // 1200 upright rows: three bands of at most 512 at full size, two at half size; the corners and the centre lie in
    // different bands.
    const jpeg = Buffer.from(await makeJpeg(page, { width: 1200, height: 600, rgb: 'quadrants' }), 'base64')
    const dng = dngShell(jpeg, 1200, 600).toString('base64')
    for (const half of [false, true]) {
      const s = await summary(page, dng, { half })
      assert.deepEqual([s.width, s.height], half ? [300, 600] : [600, 1200], `half ${half}: size`)
      assert.deepEqual(s.corners.map(colourOf), UPRIGHT_CORNERS[6], `half ${half}: corners ${JSON.stringify(s.corners)}`)
      // The centre lies on the corner of four quadrants; it must have been drawn (not left white by a missed band).
      assert.ok(Math.min(...s.centre) < 0.5, `half ${half}: centre ${s.centre}`)
    }
  })
})

test('transparent pixels are flattened onto white', { timeout: 120000 }, async () => {
  await withHarness(async (page) => {
    const clear = await page.evaluate(([s]) => window.__harness.makePng(s), [{ width: 32, height: 24, rgba: [0, 0, 0, 0] }])
    const s = await summary(page, clear, { half: false })
    assert.equal(s.source, 'developed')
    assert.ok(near(s.centre, [1, 1, 1], 0.01), `a transparent PNG decoded to ${s.centre}`)
    // Black at alpha 128 over white: about 127 of 255, sRGB-encoded, which is about 0.21 linear.
    const half = await page.evaluate(([x]) => window.__harness.makePng(x), [{ width: 32, height: 24, rgba: [0, 0, 0, 128] }])
    const h = await summary(page, half, { half: false })
    assert.ok(near(h.centre, [0.212, 0.212, 0.212], 0.02), `a half-transparent black PNG decoded to ${h.centre}`)
  })
})

test('a JPEG just above 60 megapixels is reduced by 2 before it enters the engine', { timeout: 300000 }, async () => {
  await withHarness(async (page) => {
    const jpeg = await makeJpeg(page, { width: 10001, height: 6000, rgb: [128, 128, 128] })
    const s = await summary(page, jpeg, { half: true })
    assert.equal(s.reducedBy, 2)
    assert.deepEqual(s.full, { width: 5001, height: 3000 })
    assert.deepEqual([s.width, s.height], [2501, 1500])
    // sRGB 128 is 0.2158 linear, a grey in Display P3 too.
    assert.ok(near(s.centre, [0.2158, 0.2158, 0.2158], 0.01), `centre ${s.centre}`)
  })
})
