import { describe, expect, it } from 'vitest'
import {
  captionText,
  FRAME_FORMATS,
  frameSuffix,
  isNeutralFrame,
  layoutFrame,
  reducedImageOf,
  NEUTRAL_FRAME,
  type FrameChoice,
  type FrameFormat,
} from './frame'

// An invented framing of 4:3 inside a 3:2 image.
const IMAGE = { width: 6240, height: 4168, crop: { left: 368, top: 20, width: 5504, height: 4128 } }
const WHOLE = { left: 0, top: 0, width: 6240, height: 4168 }

const choice = (over: Partial<FrameChoice>): FrameChoice => ({ ...NEUTRAL_FRAME, ...over })

describe('the neutral choice', () => {
  it('gives the framing itself, a canvas of its size and no caption', () => {
    const layout = layoutFrame(IMAGE, NEUTRAL_FRAME, true)
    expect(layout.source).toEqual(IMAGE.crop)
    expect(layout.canvas).toEqual({ width: 5504, height: 4128 })
    expect(layout.picture).toEqual({ x: 0, y: 0, width: 5504, height: 4128 })
    expect(layout.caption).toBeNull()
  })

  it('is recognised, and any other field makes it not neutral', () => {
    expect(isNeutralFrame(NEUTRAL_FRAME)).toBe(true)
    expect(isNeutralFrame(choice({ format: '16:9' }))).toBe(false)
    expect(isNeutralFrame(choice({ bars: true }))).toBe(false)
    expect(isNeutralFrame(choice({ caption: true }))).toBe(false)
    expect(isNeutralFrame(choice({ fullSensor: true }))).toBe(false)
    expect(isNeutralFrame(choice({ offset: 0.5 }))).toBe(false)
    expect(isNeutralFrame(choice({ size: 2048 }))).toBe(false)
  })

  it('lists the formats in order', () => {
    expect(FRAME_FORMATS).toEqual(['original', '16:9', '1.85:1', '2.39:1', '4:5', '1:1'])
  })
})

describe('the source', () => {
  it('cuts 2.39:1 out of the middle of the framing', () => {
    const layout = layoutFrame(IMAGE, choice({ format: '2.39:1' }), false)
    expect(layout.source).toEqual({ left: 368, top: 20 + Math.round((4128 - 2303) / 2), width: 5504, height: 2303 })
    expect(layout.canvas).toEqual({ width: 5504, height: 2303 })
    expect(layout.picture).toEqual({ x: 0, y: 0, width: 5504, height: 2303 })
  })

  it('places the cut by the offset and clamps it', () => {
    const at = (offset: number) => layoutFrame(IMAGE, choice({ format: '2.39:1', offset }), false).source
    expect(at(-1).top).toBe(20)
    expect(at(1).top + at(1).height).toBe(20 + 4128)
    expect(at(5)).toEqual(at(1))
    expect(at(-5)).toEqual(at(-1))
    expect(at(NaN)).toEqual(at(0))
  })

  it('uses the whole image with fullSensor', () => {
    const layout = layoutFrame(IMAGE, choice({ fullSensor: true }), false)
    expect(layout.source).toEqual(WHOLE)
    expect(layout.canvas).toEqual({ width: 6240, height: 4168 })
  })

  it('cuts the width for 4:5 on a landscape framing', () => {
    const width = Math.round(4128 * 0.8)
    const left = layoutFrame(IMAGE, choice({ format: '4:5', offset: -1 }), false).source
    expect(left).toEqual({ left: 368, top: 20, width, height: 4128 })
    const right = layoutFrame(IMAGE, choice({ format: '4:5', offset: 1 }), false).source
    expect(right.left + right.width).toBe(368 + 5504)
  })

  it('cuts the height of a portrait framing for a wide format', () => {
    const portrait = { width: 4168, height: 6240, crop: { left: 0, top: 0, width: 4168, height: 6240 } }
    const layout = layoutFrame(portrait, choice({ format: '2.39:1' }), false)
    expect(layout.source.width).toBe(4168)
    expect(layout.source.height).toBe(Math.round(4168 / 2.39))
  })
})

describe('bars', () => {
  it('keeps the framing size and centres a 2.39:1 picture, with the caption in the lower bar', () => {
    const layout = layoutFrame(IMAGE, choice({ format: '2.39:1', bars: true, caption: true }), true)
    expect(layout.canvas).toEqual({ width: 5504, height: 4128 })
    expect(layout.picture.x).toBe(0)
    expect(layout.picture.width).toBe(5504)
    expect(layout.picture.height).toBe(2303)
    expect([912, 913]).toContain(layout.picture.y)
    const above = layout.picture.y
    const below = 4128 - above - 2303
    expect(Math.abs(above - below)).toBeLessThanOrEqual(1)
    const caption = layout.caption!
    expect(caption.centreX).toBe(2752)
    expect(caption.centreY).toBeCloseTo(above + 2303 + below / 2, 5)
    expect(caption.textHeight).toBe(121)
    expect(Math.abs(caption.maxWidth - 4954)).toBeLessThanOrEqual(1)
  })

  it('puts the caption of a 16:9 picture in the 516 pixel bar', () => {
    const layout = layoutFrame(IMAGE, choice({ format: '16:9', bars: true, caption: true }), true)
    expect(layout.canvas).toEqual({ width: 5504, height: 4128 })
    expect(layout.picture.height).toBe(3096)
    expect(layout.picture.y).toBe(516)
    expect(layout.caption!.centreY).toBe(516 + 3096 + 258)
  })

  it('has no bars when the format has the framing ratio', () => {
    const same = { width: 1600, height: 900, crop: { left: 0, top: 0, width: 1600, height: 900 } }
    const flat = layoutFrame(same, choice({ format: '16:9', bars: true }), false)
    expect(flat.picture).toEqual({ x: 0, y: 0, width: 1600, height: 900 })
    expect(flat.canvas).toEqual({ width: 1600, height: 900 })
  })

  it('pads the sides for 4:5 on a landscape framing', () => {
    const layout = layoutFrame(IMAGE, choice({ format: '4:5', bars: true }), false)
    expect(layout.canvas).toEqual({ width: 5504, height: 4128 })
    expect(layout.picture.height).toBe(4128)
    expect(layout.picture.y).toBe(0)
    // The picture starts on an even column (1102, not 1101): the bars are 1102 and 1100 pixels wide.
    expect(layout.picture.x).toBe(1102)
    expect(Math.abs(layout.picture.x + layout.picture.width / 2 - 5504 / 2)).toBeLessThanOrEqual(1)
  })

  it('starts the picture on an even row, the bars within 2 pixels of each other', () => {
    // 1.85:1 on 1800x1000: 27 rows of bars, 13.5 each; the picture starts at row 14, not 13.
    const thin = { width: 1800, height: 1000, crop: { left: 0, top: 0, width: 1800, height: 1000 } }
    expect(layoutFrame(thin, choice({ format: '1.85:1', bars: true }), false).picture.y).toBe(14)
  })
})

describe('a format within 0.5 % of the framing ratio', () => {
  it.each([
    [4000, 2252],
    [9248, 5204],
  ])('is the framing itself for %ix%i at 16:9, with or without bars', (width, height) => {
    const image = { width, height, crop: { left: 0, top: 0, width, height } }
    for (const bars of [false, true]) {
      const layout = layoutFrame(image, choice({ format: '16:9', bars }), false)
      expect(layout.source).toEqual(image.crop)
      expect(layout.canvas).toEqual({ width, height })
      expect(layout.picture).toEqual({ x: 0, y: 0, width, height })
    }
  })

  it('is the framing for every format just inside the tolerance, and cuts just outside it', () => {
    const crop = { left: 10, top: 20, width: 3000, height: 0 }
    for (const [format, ratio] of [['16:9', 16 / 9], ['1.85:1', 1.85], ['2.39:1', 2.39], ['4:5', 0.8], ['1:1', 1]] as const) {
      for (const [factor, same] of [[1.004, true], [0.996, true], [1.006, false], [0.994, false]] as const) {
        const height = Math.round(3000 / (ratio * factor))
        const image = { width: 3100, height: height + 40, crop: { ...crop, height } }
        const { source } = layoutFrame(image, choice({ format }), false)
        const where = JSON.stringify({ format, factor })
        if (same) expect(source, where).toEqual(image.crop)
        else expect(source, where).not.toEqual(image.crop)
      }
    }
  })
})

describe('the caption', () => {
  it('adds a band when the format is the original, and none without a caption text', () => {
    const layout = layoutFrame(IMAGE, choice({ caption: true }), true)
    const band = Math.round(0.07 * 4128)
    expect(band).toBe(289)
    expect(layout.canvas).toEqual({ width: 5504, height: 4128 + band })
    expect(layout.picture).toEqual({ x: 0, y: 0, width: 5504, height: 4128 })
    expect(layout.caption!.centreY).toBeCloseTo(4128 + band / 2, 5)
    expect(layout.caption!.textHeight).toBe(121)
    const without = layoutFrame(IMAGE, choice({ caption: true }), false)
    expect(without.caption).toBeNull()
    expect(without.canvas).toEqual({ width: 5504, height: 4128 })
  })

  it('adds a band when the bar below is too thin', () => {
    // 1.85:1 on an 1800x1000 framing: a picture 973 high, bars of 13 and 14 pixels, below 4 % of the height (40).
    const thin = { width: 1800, height: 1000, crop: { left: 0, top: 0, width: 1800, height: 1000 } }
    const layout = layoutFrame(thin, choice({ format: '1.85:1', bars: true, caption: true }), true)
    expect(layout.picture).toEqual({ x: 0, y: 14, width: 1800, height: 973 })
    expect(1000 - 14 - 973).toBe(13)
    const band = Math.round(0.07 * 973)
    expect(band).toBe(68)
    expect(layout.canvas).toEqual({ width: 1800, height: 1000 + band })
    expect(layout.caption!.centreY).toBeCloseTo(1000 + band / 2, 5)
    expect(layout.caption!.textHeight).toBe(Math.round(0.022 * 1800))
  })

  it('adds a band when a side bar is the only one', () => {
    const side = layoutFrame(IMAGE, choice({ format: '4:5', bars: true, caption: true }), true)
    expect(side.canvas.height).toBe(4128 + 289)
  })

  it('keeps the text within 60 % of a lower bar just above 4 % of the height of a large file', () => {
    // 16:9 on a 6000x3700 framing: a picture 3375 high, a lower bar of 163 pixels (4.4 % of the height). The text
    // would be round(0.022 * 6000) = 132 pixels high; 60 % of the bar is 97.8.
    const wide = { width: 6000, height: 3700, crop: { left: 0, top: 0, width: 6000, height: 3700 } }
    const layout = layoutFrame(wide, choice({ format: '16:9', bars: true, caption: true }), true)
    expect(layout.picture).toEqual({ x: 0, y: 162, width: 6000, height: 3375 })
    expect(layout.canvas).toEqual({ width: 6000, height: 3700 })
    const bar = 3700 - 162 - 3375
    expect(bar).toBeGreaterThanOrEqual(0.04 * 3700)
    expect(layout.caption!.textHeight).toBeCloseTo(0.6 * bar, 5)
    expect(layout.caption!.textHeight).toBeLessThan(Math.round(0.022 * 6000))
    expect(layout.caption!.centreY).toBeCloseTo(162 + 3375 + bar / 2, 5)
  })

  it('makes the text at least 12 pixels high, in a band of at least 24 pixels', () => {
    const tiny = { width: 100, height: 100, crop: { left: 0, top: 0, width: 100, height: 100 } }
    const layout = layoutFrame(tiny, choice({ caption: true }), true)
    expect(layout.canvas.height).toBe(124)
    expect(layout.caption!.textHeight).toBe(12)
    expect(layout.caption!.centreY).toBe(112)
  })
})

describe('the size', () => {
  it('scales the layout to the long edge and leaves the source alone', () => {
    const layout = layoutFrame(IMAGE, choice({ format: '2.39:1', bars: true, caption: true, size: 3840 }), true)
    expect(layout.canvas).toEqual({ width: 3840, height: 2880 })
    expect(layout.source.height).toBe(2303)
    expect(layout.picture.width).toBe(3840)
    expect(layout.picture.height).toBe(Math.round(2303 * 3840 / 5504))
    expect(layout.caption!.maxWidth).toBeCloseTo(0.9 * 3840, 3)
  })

  it('never enlarges', () => {
    const small = { width: 1000, height: 800, crop: { left: 0, top: 0, width: 1000, height: 800 } }
    const layout = layoutFrame(small, choice({ size: 2048 }), false)
    expect(layout.canvas).toEqual({ width: 1000, height: 800 })
    expect(layout.picture).toEqual({ x: 0, y: 0, width: 1000, height: 800 })
  })
})

describe('the reduced image', () => {
  it('is the whole image at the layout scale, with the source at the picture size inside it', () => {
    const layout = layoutFrame(IMAGE, choice({ format: '2.39:1', size: 2048 }), false)
    expect(layout.scale).toBeCloseTo(2048 / 5504, 12)
    const reduced = reducedImageOf(IMAGE, layout)
    expect(reduced.width).toBe(Math.round(6240 * layout.scale))
    expect(reduced.height).toBe(Math.round(4168 * layout.scale))
    expect(reduced.crop.width).toBe(layout.picture.width)
    expect(reduced.crop.height).toBe(layout.picture.height)
    expect(reduced.crop.left).toBe(Math.round((368 * reduced.width) / 6240))
    expect(reduced.crop.top).toBe(Math.round((layout.source.top * reduced.height) / 4168))
  })

  it('stays inside the reduced image for every combination', () => {
    const failures: string[] = []
    for (const [width, height] of [[6240, 4168], [4168, 6240], [9000, 3000], [4127, 1], [2049, 2049], [3841, 7]])
      for (const crop of [{ left: 0, top: 0, width, height }, { left: Math.floor(width / 7), top: 0, width: Math.ceil(width / 2), height }])
        for (const format of FRAME_FORMATS) for (const bars of [false, true]) for (const caption of [false, true])
          for (const offset of [-1, 0.3, 1]) for (const size of [3840, 2048] as const) {
            const image = { width, height, crop }
            const layout = layoutFrame(image, { format, bars, caption, fullSensor: false, offset, size }, true)
            if (layout.scale === 1) continue
            const r = reducedImageOf(image, layout)
            const ok = r.crop.left >= 0 && r.crop.top >= 0 && r.crop.left + r.crop.width <= r.width &&
              r.crop.top + r.crop.height <= r.height && r.crop.width === layout.picture.width &&
              r.crop.height === layout.picture.height && [r.width, r.height, r.crop.left, r.crop.top].every(Number.isInteger)
            if (!ok && failures.length < 10) failures.push(JSON.stringify({ image, format, bars, offset, size, r }))
          }
    expect(failures).toEqual([])
  })
})

describe('every combination', () => {
  const sides = [1, 2, 3, 7, 100, 101, 4127, 4128]
  const offsets = [-1, 0, 0.37, 1]
  // The camera's framing: the whole image, or one with a non-zero origin when the image is large enough.
  const framings = (width: number, height: number) => [
    { left: 0, top: 0, width, height },
    ...(width > 10 && height > 10 ? [{ left: 3, top: 7, width: width - 5, height: height - 9 }] : []),
  ]
  it('stays inside the image and the canvas with whole pixels, the picture of the source size and shape', () => {
    // Plain checks gathered into one list: an expect per value would make this loop of 46 080 layouts slow.
    const failures: string[] = []
    let where = ''
    let count = 0
    const check = (ok: boolean, what: string) => {
      if (!ok && failures.length < 20) failures.push(`${what}: ${where}`)
    }
    for (const width of sides) for (const height of sides) for (const crop of framings(width, height))
      for (const format of FRAME_FORMATS) for (const bars of [false, true]) for (const caption of [false, true])
        for (const fullSensor of [false, true]) for (const offset of offsets) for (const size of ['full', 3840, 2048] as const) {
          const image = { width, height, crop }
          const ch: FrameChoice = { format, bars, caption, fullSensor, offset, size }
          const framing = fullSensor ? { left: 0, top: 0, width, height } : crop
          const layout = layoutFrame(image, ch, true)
          count++
          const { source, canvas, picture, caption: cap, scale } = layout
          where = JSON.stringify({ width, height, crop, ch, layout })
          check([source.left, source.top, source.width, source.height, canvas.width, canvas.height,
            picture.x, picture.y, picture.width, picture.height].every(Number.isInteger), 'whole pixels')
          check(source.width >= 1 && source.height >= 1, 'source at least 1 pixel')
          check(source.left >= framing.left && source.top >= framing.top, 'source inside the framing (origin)')
          check(source.left + source.width <= framing.left + framing.width, 'source inside the framing (right)')
          check(source.top + source.height <= framing.top + framing.height, 'source inside the framing (bottom)')
          check(canvas.width >= 1 && canvas.height >= 1, 'canvas at least 1 pixel')
          check(picture.width >= 1 && picture.height >= 1, 'picture at least 1 pixel')
          check(picture.x >= 0 && picture.y >= 0, 'picture inside the canvas (origin)')
          check(picture.x + picture.width <= canvas.width, 'picture inside the canvas (right)')
          check(picture.y + picture.height <= canvas.height, 'picture inside the canvas (bottom)')
          check(scale > 0 && scale <= 1, 'scale in (0, 1]')
          check(size === 'full' || Math.max(canvas.width, canvas.height) <= size, 'long edge at most the size')
          if (scale === 1) {
            // At full resolution the picture is the source, pixel for pixel.
            check(picture.width === source.width && picture.height === source.height, 'picture of the source size')
          } else {
            // Reduced: the picture keeps the source's shape, its short side within 1.5 pixels of the long side divided
            // by the source's ratio (each side is rounded on its own).
            const long = Math.max(source.width, source.height)
            const short = Math.min(source.width, source.height)
            const landscape = source.width >= source.height
            const [picLong, picShort] = landscape ? [picture.width, picture.height] : [picture.height, picture.width]
            check(Math.abs(picShort - (picLong * short) / long) <= 1.5, 'picture of the source shape')
          }
          // The picture starts on an even pixel, so the bars on either side differ by at most 2 pixels (the lower bar
          // is measured only without a caption, which may add a band below it).
          check(picture.x % 2 === 0 && picture.y % 2 === 0, 'picture on even pixels')
          check(Math.abs(picture.x - (canvas.width - picture.x - picture.width)) <= 2, 'side bars symmetric')
          check(caption || Math.abs(picture.y - (canvas.height - picture.y - picture.height)) <= 2, 'bars symmetric')
          if (cap) {
            check([cap.centreX, cap.centreY, cap.textHeight, cap.maxWidth].every(Number.isFinite), 'caption finite')
            check(cap.centreY <= canvas.height, 'caption inside the canvas')
          }
          if (size === 'full' && bars) {
            // The picture spans the file across the axis that is not padded (the height only without a band).
            check(source.height === framing.height || picture.width === canvas.width, 'picture spans the width')
            check(source.width === framing.width || caption || picture.height === canvas.height, 'picture spans the height')
            check(caption || (canvas.width === framing.width && canvas.height === framing.height), 'canvas is the framing')
          }
        }
    expect(failures).toEqual([])
    expect(count).toBe(46080)
  })
})

describe('captionText and frameSuffix', () => {
  it('builds the text from the title and the year', () => {
    expect(captionText('La notte chiara', 1962)).toBe('LA NOTTE CHIARA · 1962')
    expect(captionText('La notte chiara', null)).toBe('LA NOTTE CHIARA')
    expect(captionText(null, 1962)).toBeNull()
    expect(captionText('', 1962)).toBeNull()
  })

  it('gives the title alone when the year is not a finite number', () => {
    expect(captionText('La notte chiara', NaN)).toBe('LA NOTTE CHIARA')
    expect(captionText('La notte chiara', Infinity)).toBe('LA NOTTE CHIARA')
    expect(captionText('La notte chiara', -Infinity)).toBe('LA NOTTE CHIARA')
  })

  it('gives the file name suffix of each format', () => {
    const suffixes: Record<FrameFormat, string> = {
      original: '', '16:9': ' 16x9', '1.85:1': ' 1.85', '2.39:1': ' 2.39', '4:5': ' 4x5', '1:1': ' 1x1',
    }
    for (const f of FRAME_FORMATS) expect(frameSuffix(f)).toBe(suffixes[f])
  })
})
