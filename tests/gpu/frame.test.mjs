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

/** The recipe of the tests that look for seams and shifts: a vignette, one local-contrast control, no grain. */
const LOOK = { layers: [{ clarity: 0.5, vignette: { amount: -0.8 } }] }

/** sRGB encoding (0 to 255) to linear light and back. */
const toLinear = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const toEncoded = (l) => 255 * (l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055)

/** For each of m outputs over n inputs: the inputs it covers and their weights, summing to 1 (an area average). */
function areaWeights(n, m) {
  const scale = n / m
  return Array.from({ length: m }, (_, i) => {
    const from = i * scale
    const to = (i + 1) * scale
    const list = []
    for (let s = Math.floor(from); s < Math.min(n, Math.ceil(to)); s++) list.push([s, (Math.min(to, s + 1) - Math.max(from, s)) / scale])
    return list
  })
}

/** The whole image area-averaged in linear light to w x h, as an image of the same shape as decodePng's. */
function areaAverage(img, w, h) {
  const wx = areaWeights(img.width, w)
  const wy = areaWeights(img.height, h)
  const linear = Float64Array.from(img.rgba, (v, i) => (i % 4 === 3 ? 0 : toLinear(v)))
  const rows = new Float64Array(img.height * w * 3)
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < w; x++)
      for (const [s, k] of wx[x]) for (let c = 0; c < 3; c++) rows[(y * w + x) * 3 + c] += k * linear[(y * img.width + s) * 4 + c]
  const rgba = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      for (let c = 0; c < 3; c++) {
        let sum = 0
        for (const [s, k] of wy[y]) sum += k * rows[(s * w + x) * 3 + c]
        rgba[(y * w + x) * 4 + c] = Math.round(toEncoded(sum))
      }
      rgba[(y * w + x) * 4 + 3] = 255
    }
  return { width: w, height: h, rgba }
}

/** Mean of channel 1 over each row. */
function rowMeans(img) {
  return Array.from({ length: img.height }, (_, y) => {
    let sum = 0
    for (let x = 0; x < img.width; x++) sum += at(img, x, y, 1)
    return sum / img.width
  })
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
// this picture) and the picture row next to the bar a tint of black. Starting the picture on an even row (272 is) does
// not prevent it: the blend crosses the edge of the colour samples too. Those two rows on each edge (EDGE) are left out.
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
      console.log(`caption of ${caption.length} characters: ${text.count} bright pixels from x ${text.minX} to ${text.maxX}, centre ${(text.minX + text.maxX) / 2} of ${W / 2}`)
      assert.ok(text.count > 0, `no caption in the lower bar for ${caption.length} characters`)
      assert.ok(text.minX >= 0.05 * W && text.maxX < 0.95 * W, `${caption.length} characters: caption spans x ${text.minX} to ${text.maxX}`)
      // The ink is centred: the space the browser adds after the last letter must not push the text to the left.
      const centre = (text.minX + text.maxX) / 2
      assert.ok(Math.abs(centre - W / 2) <= 0.01 * W, `${caption.length} characters: the ink's centre is at x ${centre}, not ${W / 2}`)
      assert.ok(brightIn(img, 0, PIC_TOP - EDGE, 2).max <= 2, 'the upper bar is not black')
    }
    const none = await exportShaped(page, { width: W, height: H, frame, caption: null })
    assert.deepEqual([none.width, none.height], [W, H])
    const bar = brightIn(none, PIC_BOTTOM + EDGE, H, 2)
    assert.ok(bar.max <= 2, `the lower bar without a caption holds a value of ${bar.max}`)
  })
})

test('tiles of a shaped export meet without a seam or a shift: a 1:1 cut matches the plain export pixel for pixel', { timeout: 600000 }, async () => {
  // 5000 x 2600 of sharp diagonal stripes through clarity (no vignette: the plain export's is centred on the whole
  // picture, the cut's on the cut; see the next test). The 1:1 cut is 2600 x 2600 from column 1200, so its tile border
  // at its own x = 2048 (column 3248 of the picture) lies inside a tile of the plain export, and the plain export's
  // border at column 2048 inside a tile of the cut: a seam or a tile drawn one pixel off on either side shows. 1200 is
  // a multiple of 16, so both JPEGs hold the same blocks and only the encoder's rounding can differ.
  const [w, h, left] = [5000, 2600, 1200]
  const recipe = { layers: [{ clarity: 0.7 }] }
  await withHarness(async (page) => {
    const plain = await exportShaped(page, { width: w, height: h, pattern: 'stripes', recipe })
    const cut = await exportShaped(page, { width: w, height: h, pattern: 'stripes', recipe, frame: { ...NEUTRAL, format: '1:1' } })
    assert.deepEqual([cut.width, cut.height], [h, h])
    let worst = { d: 0 }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < h; x++)
        for (let c = 0; c < 3; c++) {
          const d = Math.abs(at(cut, x, y, c) - at(plain, left + x, y, c))
          if (d > worst.d) worst = { d, x, y, c }
        }
    console.log(`1:1 cut of stripes: largest difference from the plain export ${worst.d}`)
    assert.ok(worst.d <= 2, `the cut differs from the plain export: ${JSON.stringify(worst)}`)
  })
})

test('the vignette is centred on the kept picture, not on the framing', { timeout: 600000 }, async () => {
  // A flat grey 2600 x 1800 cut to 2.39:1 at the bottom of the framing (offset 1): the picture is the image's rows
  // 712 to 1800. Centred on the framing, the vignette's brightest rows would sit at the picture's row 188.
  await withHarness(async (page) => {
    for (const size of ['full', 2048]) {
      const recipe = { layers: [{ clarity: 0.5, vignette: { amount: -1 } }] }
      const frame = { ...NEUTRAL, format: '2.39:1', offset: 1, size }
      const img = await exportShaped(page, { width: 2600, height: 1800, pattern: 'grey', recipe, frame })
      const rows = rowMeans(img)
      const max = Math.max(...rows)
      const first = rows.findIndex((v) => v >= max - 0.5)
      const last = rows.findLastIndex((v) => v >= max - 0.5)
      const middle = (first + last) / 2
      let asymmetry = 0
      for (let y = 0; y < img.height; y++) asymmetry = Math.max(asymmetry, Math.abs(rows[y] - rows[img.height - 1 - y]))
      console.log(`vignette at size ${size}: ${img.width} x ${img.height}, brightest rows ${first} to ${last}, edge row ${rows[0].toFixed(1)}, asymmetry ${asymmetry.toFixed(2)}`)
      assert.ok(rows[0] < max - 20, `the vignette darkens the top row too little: ${rows[0]} against ${max}`)
      assert.ok(Math.abs(middle - (img.height - 1) / 2) <= 0.01 * img.height, `brightest rows ${first} to ${last} of ${img.height}`)
      assert.ok(asymmetry <= 2, `the rows are not symmetric about the middle: ${asymmetry}`)
    }
  })
})

test('a reduced size is the full-size export of the same shape averaged down, also on fine detail', { timeout: 600000 }, async () => {
  // 4800 x 2400 of a grey gradient with a one-pixel checker, cut to 2.39:1 (4800 x 2008) through a vignette and
  // clarity, exported at 2048 (2048 x 857, a reduction of 2.34) and at full size. The reference is the full-size
  // export area-averaged to 2048 x 857 in linear light, as the export averages the decoded image before rendering.
  // What may differ, and the tolerance it needs: the JPEG encoding of both files (about 1 level on a smooth picture);
  // the render's tone and clarity are applied before the average in the reference and after it in the export, which
  // on a checker of plus and minus 16 levels moves the result by about 1 level; the reduced cut may sit up to half a
  // reduced pixel off the reference's (the source is placed in whole pixels of the reduced image), a fraction of a
  // level on this gradient and vignette. Hence a mean of at most 1.5 and no pixel beyond 6. Sampling without a filter
  // leaves a moire of the checker of up to 16 levels.
  await withHarness(async (page) => {
    const frame = { ...NEUTRAL, format: '2.39:1' }
    const spec = { width: 4800, height: 2400, pattern: 'checker', recipe: LOOK }
    const reduced = await exportShaped(page, { ...spec, frame: { ...frame, size: 2048 } })
    assert.deepEqual([reduced.width, reduced.height], [2048, 857])
    const full = await exportShaped(page, { ...spec, frame })
    assert.deepEqual([full.width, full.height], [4800, 2008])
    const reference = areaAverage(full, reduced.width, reduced.height)
    const diffs = []
    let worst = { d: -1 }
    for (let y = 0; y < reduced.height; y++)
      for (let x = 0; x < reduced.width; x++)
        for (let c = 0; c < 3; c++) {
          const d = Math.abs(at(reduced, x, y, c) - at(reference, x, y, c))
          diffs.push(d)
          if (d > worst.d) worst = { d, x, y, c }
        }
    diffs.sort((a, b) => a - b)
    const mean = diffs.reduce((s, d) => s + d, 0) / diffs.length
    const p99 = diffs[Math.floor(0.99 * diffs.length)]
    console.log(`reduced 2.39:1 against the averaged full-size export: mean ${mean.toFixed(2)}, 99th percentile ${p99}, largest ${JSON.stringify(worst)}`)
    assert.ok(mean <= 1.5, `mean difference ${mean}`)
    assert.ok(worst.d <= 6, `largest difference ${JSON.stringify(worst)}`)
  })
})

test('reducing a 26-megapixel image lets the page repaint while it runs', { timeout: 300000 }, async () => {
  // 6240 x 4168 (an a6700 RAW) reduced as for a 2048 and a 3840 file of its 5504 x 4128 framing.
  await withHarness(async (page) => {
    for (const long of [2048, 3840]) {
      const scale = long / 5504
      const spec = { width: 6240, height: 4168, w: Math.round(6240 * scale), h: Math.round(4168 * scale) }
      const t = await page.evaluate((s) => window.__harness.timeReduce(s), spec)
      console.log(`reduce 6240 x 4168 to ${spec.w} x ${spec.h}: ${t.ms.toFixed(0)} ms, ${t.pauses} pauses, longest stretch ${t.longestMs.toFixed(1)} ms`)
      assert.ok(t.pauses > 0, 'the reduction never paused')
      assert.ok(t.longestMs <= 150, `the reduction ran ${t.longestMs} ms without a pause`)
    }
  })
})

test('an area framed after the upload renders as if it had been the crop of the image, also after a context loss', { timeout: 120000 }, async () => {
  // 96 x 64 of a diagonal gradient under a one-pixel checker (detail for clarity), the area off-centre, so that a
  // vignette centred on the whole image and one centred on the area differ.
  const [w, h] = [96, 64]
  const data = new Uint16Array(w * h * 3)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 3; c++) data[(y * w + x) * 3 + c] = Math.round(65535 * (0.1 + (0.5 * (x + y + 10 * c)) / (w + h + 20) + ((x + y) % 2 ? 0.05 : 0)))
  const spec = {
    width: w,
    height: h,
    data: Buffer.from(data.buffer).toString('base64'),
    camera: 'identity',
    layers: [{ clarity: 0.8, vignette: { amount: -1 } }],
    area: { left: 40, top: 12, width: 48, height: 40 },
  }
  await withHarness(async (page) => {
    const result = await page.evaluate((s) => window.__harness.renderWithCrop(s), spec)
    const [before, moved, reference, afterRestore] = [result.before, result.moved, result.reference, result.afterRestore].map((b) => Buffer.from(b, 'base64'))
    let shift = 0
    for (let i = 0; i < before.length; i++) shift = Math.max(shift, Math.abs(before[i] - reference[i]))
    console.log(`area framed after the upload: the vignette centred on the whole image differs by up to ${shift}`)
    assert.ok(shift > 10, 'the vignette does not depend on the crop in this test')
    assert.ok(moved.equals(reference), 'setCrop renders the area unlike a crop given to setImage')
    assert.equal(result.restored, true, 'the context was not restored')
    assert.ok(afterRestore.equals(reference), 'the restored renderer lost the crop')
  })
})
