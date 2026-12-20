// The fotogramma's export in a real browser: a synthetic picture exported in a cinema shape (bars, a reduced size, a
// caption) through the same tiled export as the camera's framing, compared with its plain export.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inflateSync } from 'node:zlib'
import { withHarness } from './serve.mjs'

const NEUTRAL = { format: 'original', bars: false, caption: false, fullSensor: false, offset: 0, size: 'full' }
const BARS = { ...NEUTRAL, format: '2.39:1', bars: true }

/** An 8-bit, non-interlaced RGB or RGBA PNG (base64) as { width, height, rgba }. */
function decodePng(base64) {
  const buf = Buffer.from(base64, 'base64')
  let pos = 8
  let header = null
  const idat = []
  while (pos < buf.length) {
    const length = buf.readUInt32BE(pos)
    const type = buf.toString('latin1', pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + length)
    if (type === 'IHDR') {
      header = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8], colour: data[9], interlace: data[12] }
    } else if (type === 'IDAT') idat.push(data)
    else if (type === 'IEND') break
    pos += 12 + length
  }
  const { width, height, depth, colour, interlace } = header
  if (depth !== 8 || interlace !== 0 || (colour !== 2 && colour !== 6)) throw new Error(`unsupported PNG ${JSON.stringify(header)}`)
  const bpp = colour === 6 ? 4 : 3
  const stride = width * bpp
  const raw = inflateSync(Buffer.concat(idat))
  const rgba = new Uint8Array(width * height * 4)
  let prev = new Uint8Array(stride)
  let line = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const at = y * (stride + 1)
    const filter = raw[at]
    for (let i = 0; i < stride; i++) {
      const x = raw[at + 1 + i]
      const a = i >= bpp ? line[i - bpp] : 0
      const b = prev[i]
      const c = i >= bpp ? prev[i - bpp] : 0
      let v
      if (filter === 0) v = x
      else if (filter === 1) v = x + a
      else if (filter === 2) v = x + b
      else if (filter === 3) v = x + ((a + b) >> 1)
      else {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)
      }
      line[i] = v & 255
    }
    for (let px = 0; px < width; px++) {
      const o = (y * width + px) * 4
      rgba[o] = line[px * bpp]
      rgba[o + 1] = line[px * bpp + 1]
      rgba[o + 2] = line[px * bpp + 2]
      rgba[o + 3] = bpp === 4 ? line[px * bpp + 3] : 255
    }
    ;[prev, line] = [line, prev]
  }
  return { width, height, rgba }
}

const exportShaped = async (page, spec) => {
  const result = await page.evaluate((s) => window.__harness.exportShaped(s), spec)
  const image = decodePng(result.png)
  assert.deepEqual([image.width, image.height], [result.width, result.height])
  return image
}

/** Channel c (0 red, 1 green, 2 blue) of the pixel at x, y. */
const at = (img, x, y, c) => img.rgba[(y * img.width + x) * 4 + c]

/** Mean colour of the rectangle [x0, x1) x [y0, y1). */
function meanOf(img, x0, y0, x1, y1) {
  const sum = [0, 0, 0]
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let c = 0; c < 3; c++) sum[c] += at(img, x, y, c)
  const n = (x1 - x0) * (y1 - y0)
  return sum.map((s) => s / n)
}

/** Largest channel over rows [y0, y1): the brightest pixel's value and the columns of pixels above threshold. */
function brightIn(img, y0, y1, threshold) {
  let max = 0
  let minX = Infinity
  let maxX = -Infinity
  let count = 0
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < img.width; x++) {
      const v = Math.max(at(img, x, y, 0), at(img, x, y, 1), at(img, x, y, 2))
      max = Math.max(max, v)
      if (v > threshold) {
        count++
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
      }
    }
  }
  return { max, count, minX, maxX }
}

test('the neutral frame exports pixel for pixel what the export without a frame gives', { timeout: 300000 }, async () => {
  // 2600 x 1800: two columns of tiles.
  await withHarness(async (page) => {
    const plain = await exportShaped(page, { width: 2600, height: 1800 })
    const neutral = await exportShaped(page, { width: 2600, height: 1800, frame: NEUTRAL, caption: 'PROVA · 1962' })
    assert.deepEqual([plain.width, plain.height], [2600, 1800])
    assert.deepEqual([neutral.width, neutral.height], [2600, 1800])
    assert.ok(Buffer.from(neutral.rgba).equals(Buffer.from(plain.rgba)), 'the neutral export differs from the plain one')
  })
})

// 1568 x 1200 at 2.39:1 with bars: a picture 1568 x 656 (round(1568 / 2.39)) from row 272 to row 928, cut from the
// same rows of the picture. 272 and 928 are multiples of 16, so the JPEG's blocks hold either bar or picture and lie
// where the plain export's blocks lie: the comparison measures the export, not the encoder. One encoder effect
// remains: the JPEG keeps colour at half resolution and the browser's decoder blends each row's colour with the
// neighbouring row's, so the bar row next to the picture takes a tint of the picture's colour (up to 18 levels with
// this picture) and the picture row next to the bar a tint of black. Those two rows on each edge (EDGE) are left out.
const [W, H, PIC_TOP, PIC_BOTTOM] = [1568, 1200, 272, 928]
const EDGE = 1

test('2.39:1 with bars: black bars above and below, and the picture rows of the plain export', { timeout: 300000 }, async () => {
  await withHarness(async (page) => {
    const plain = await exportShaped(page, { width: W, height: H })
    const shaped = await exportShaped(page, { width: W, height: H, frame: BARS })
    assert.deepEqual([shaped.width, shaped.height], [W, H])
    const above = brightIn(shaped, 0, PIC_TOP - EDGE, 2)
    const below = brightIn(shaped, PIC_BOTTOM + EDGE, H, 2)
    assert.ok(above.max <= 2 && below.max <= 2, `bars not black: above ${above.max}, below ${below.max}`)
    assert.ok(brightIn(shaped, PIC_TOP, PIC_TOP + 1, 30).count === W, 'the picture starts at its row')
    let worst = { d: 0 }
    for (let y = PIC_TOP + EDGE; y < PIC_BOTTOM - EDGE; y++)
      for (let x = 0; x < W; x++)
        for (let c = 0; c < 3; c++) {
          const d = Math.abs(at(shaped, x, y, c) - at(plain, x, y, c))
          if (d > worst.d) worst = { d, x, y, c }
        }
    console.log(`2.39:1 with bars: largest difference from the plain export ${worst.d}, bar row next to the picture ${brightIn(shaped, PIC_TOP - EDGE, PIC_TOP, 2).max}`)
    assert.ok(worst.d <= 2, `picture differs from the plain export: ${JSON.stringify(worst)}`)
  })
})

test('a reduced 2.39:1 file joins its tiles without a seam and keeps the colours of the plain export', { timeout: 600000 }, async () => {
  // 8000 x 3000 at 2.39:1, long edge 3840: the source is 7170 x 3000 from column 415, the file 3840 x 1607, in two
  // tiles that meet at x = 2048. (The plan's 9000 x 3000 is wider than the 8192 pixels a GPU may limit textures to.)
  const [sw, sl] = [Math.round(3000 * 2.39), Math.round((8000 - Math.round(3000 * 2.39)) / 2)]
  await withHarness(async (page) => {
    const shaped = await exportShaped(page, { width: 8000, height: 3000, frame: { ...NEUTRAL, format: '2.39:1', size: 3840 } })
    assert.deepEqual([shaped.width, shaped.height], [3840, Math.round((3000 * 3840) / sw)])
    let worst = { excess: -Infinity }
    for (let y = 0; y < shaped.height; y++)
      for (let c = 0; c < 3; c++) {
        let step = 0
        for (let x = 2040; x < 2056; x++) if (x !== 2047) step = Math.max(step, Math.abs(at(shaped, x + 1, y, c) - at(shaped, x, y, c)))
        const excess = Math.abs(at(shaped, 2048, y, c) - at(shaped, 2047, y, c)) - step
        if (excess > worst.excess) worst = { excess, y, c, step }
      }
    console.log(`reduced 2.39:1: at x = 2048 the jump exceeds the neighbouring steps by at most ${worst.excess}`)
    assert.ok(worst.excess <= 3, `a seam at x = 2048: ${JSON.stringify(worst)}`)

    const plain = await exportShaped(page, { width: 8000, height: 3000 })
    assert.deepEqual([plain.width, plain.height], [8000, 3000])
    const [hw, hh] = [shaped.width / 2, shaped.height / 2]
    for (const qx of [0, 1])
      for (const qy of [0, 1]) {
        const a = meanOf(shaped, qx * hw, Math.round(qy * hh), (qx + 1) * hw, Math.round((qy + 1) * hh))
        const b = meanOf(plain, sl + (qx * sw) / 2, qy * 1500, sl + ((qx + 1) * sw) / 2, (qy + 1) * 1500)
        const d = Math.max(...a.map((v, c) => Math.abs(v - b[c])))
        console.log(`reduced 2.39:1: quarter ${qx},${qy} differs from the plain export's by at most ${d.toFixed(2)}`)
        assert.ok(d <= 2, `quarter ${qx},${qy}: ${a.map((v) => v.toFixed(2))} against ${b.map((v) => v.toFixed(2))}`)
      }
  })
})

test('the caption is drawn in the lower bar, inside the central 90 %, and not at all without a text', { timeout: 300000 }, async () => {
  const frame = { ...BARS, caption: true }
  const long = 'PROVA · 1962 · '.repeat(14).slice(0, 200)
  assert.equal(long.length, 200)
  await withHarness(async (page) => {
    for (const caption of ['PROVA · 1962', long]) {
      const img = await exportShaped(page, { width: W, height: H, frame, caption })
      assert.deepEqual([img.width, img.height], [W, H])
      const text = brightIn(img, PIC_BOTTOM + EDGE, H, 100)
      console.log(`caption of ${caption.length} characters: ${text.count} bright pixels from x ${text.minX} to ${text.maxX}`)
      assert.ok(text.count > 0, `no caption in the lower bar for ${caption.length} characters`)
      assert.ok(text.minX >= 0.05 * W && text.maxX < 0.95 * W, `${caption.length} characters: caption spans x ${text.minX} to ${text.maxX}`)
      assert.ok(brightIn(img, 0, PIC_TOP - EDGE, 2).max <= 2, 'the upper bar is not black')
    }
    const none = await exportShaped(page, { width: W, height: H, frame, caption: null })
    assert.deepEqual([none.width, none.height], [W, H])
    const bar = brightIn(none, PIC_BOTTOM + EDGE, H, 2)
    assert.ok(bar.max <= 2, `the lower bar without a caption holds a value of ${bar.max}`)
  })
})
