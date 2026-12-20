import { describe, expect, it } from 'vitest'
import {
  captionText,
  FRAME_FORMATS,
  frameSuffix,
  isNeutralFrame,
  layoutFrame,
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
    expect(layout.picture.x + layout.picture.width / 2).toBeCloseTo(5504 / 2, 0)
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
    expect(layout.picture).toEqual({ x: 0, y: 13, width: 1800, height: 973 })
    expect(1000 - 13 - 973).toBe(14)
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

describe('every combination', () => {
  const sides = [1, 2, 3, 7, 100, 101, 4127, 4128]
  const offsets = [-1, 0, 0.37, 1]
  it('stays inside the image and the canvas with whole pixels', () => {
    for (const width of sides) for (const height of sides)
      for (const format of FRAME_FORMATS) for (const bars of [false, true]) for (const caption of [false, true])
        for (const offset of offsets) for (const size of ['full', 2048] as const) {
          const image = { width, height, crop: { left: 0, top: 0, width, height } }
          const ch: FrameChoice = { format, bars, caption, fullSensor: false, offset, size }
          const where = JSON.stringify({ width, height, ch })
          const { source, canvas, picture, caption: cap } = layoutFrame(image, ch, true)
          for (const v of [source.left, source.top, source.width, source.height, canvas.width, canvas.height,
            picture.x, picture.y, picture.width, picture.height]) {
            expect(Number.isInteger(v), where).toBe(true)
          }
          expect(source.width, where).toBeGreaterThanOrEqual(1)
          expect(source.height, where).toBeGreaterThanOrEqual(1)
          expect(source.left, where).toBeGreaterThanOrEqual(0)
          expect(source.top, where).toBeGreaterThanOrEqual(0)
          expect(source.left + source.width, where).toBeLessThanOrEqual(width)
          expect(source.top + source.height, where).toBeLessThanOrEqual(height)
          expect(canvas.width, where).toBeGreaterThanOrEqual(1)
          expect(canvas.height, where).toBeGreaterThanOrEqual(1)
          expect(picture.width, where).toBeGreaterThanOrEqual(1)
          expect(picture.height, where).toBeGreaterThanOrEqual(1)
          expect(picture.x, where).toBeGreaterThanOrEqual(0)
          expect(picture.y, where).toBeGreaterThanOrEqual(0)
          expect(picture.x + picture.width, where).toBeLessThanOrEqual(canvas.width)
          expect(picture.y + picture.height, where).toBeLessThanOrEqual(canvas.height)
          if (cap) {
            for (const v of [cap.centreX, cap.centreY, cap.textHeight, cap.maxWidth]) {
              expect(Number.isFinite(v), where).toBe(true)
            }
            expect(cap.centreY, where).toBeLessThanOrEqual(canvas.height)
          }
          if (size === 'full' && bars) {
            // The picture spans the file across the axis that is not padded (the height only without a band).
            if (source.height < height) expect(picture.width, where).toBe(canvas.width)
            if (source.width < width && !caption) expect(picture.height, where).toBe(canvas.height)
            if (!caption) expect(canvas, where).toEqual({ width, height })
          }
        }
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
