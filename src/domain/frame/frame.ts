// The geometry of the fotogramma: from the image, the camera's framing and a choice of shape, which area of the image
// is rendered, how big the file is, where the picture sits in it and where the caption goes. Pure: no pixels.

import type { Crop } from '../../engine/decode/orient'

export type FrameFormat = 'original' | '16:9' | '1.85:1' | '2.39:1' | '4:5' | '1:1'

export const FRAME_FORMATS: FrameFormat[] = ['original', '16:9', '1.85:1', '2.39:1', '4:5', '1:1']

export interface FrameChoice {
  format: FrameFormat
  /** false: the file has the picture's shape; true: the file keeps the framing's shape and black bars fill the rest. */
  bars: boolean
  caption: boolean
  /** The whole image instead of the camera's framing. */
  fullSensor: boolean
  /** -1..1, clamped (NaN counts as 0): where the cut sits along the axis that is cut; 0 is the centre. */
  offset: number
  /** Long edge of the file; never enlarges. */
  size: 'full' | 3840 | 2048
}

export const NEUTRAL_FRAME: FrameChoice = {
  format: 'original',
  bars: false,
  caption: false,
  fullSensor: false,
  offset: 0,
  size: 'full',
}

export function isNeutralFrame(choice: FrameChoice): boolean {
  return (
    choice.format === NEUTRAL_FRAME.format &&
    choice.bars === NEUTRAL_FRAME.bars &&
    choice.caption === NEUTRAL_FRAME.caption &&
    choice.fullSensor === NEUTRAL_FRAME.fullSensor &&
    clampOffset(choice.offset) === NEUTRAL_FRAME.offset &&
    choice.size === NEUTRAL_FRAME.size
  )
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface FrameLayout {
  /** Area of the image to render, in whole image pixels. */
  source: Crop
  /** The file. */
  canvas: { width: number; height: number }
  /** Where the source lands in the file. */
  picture: Rect
  caption: { centreX: number; centreY: number; textHeight: number; maxWidth: number } | null
}

const RATIOS: Record<FrameFormat, number | null> = {
  original: null,
  '16:9': 16 / 9,
  '1.85:1': 1.85,
  '2.39:1': 2.39,
  '4:5': 0.8,
  '1:1': 1,
}

/** A lower bar thinner than this share of the file's height cannot hold the caption: a band is added instead. */
const MIN_BAR = 0.04
/** The added band, as a share of the picture's height, and its smallest height in pixels. */
const BAND = 0.07
const MIN_BAND = 24
/** The text's height as a share of the file's long edge, its smallest height, and its largest share of its bar. */
const TEXT = 0.022
const MIN_TEXT = 12
const MAX_TEXT_IN_BAR = 0.6
/** The text's widest extent as a share of the file's width. */
const TEXT_WIDTH = 0.9

function clampOffset(offset: number): number {
  return Number.isNaN(offset) ? 0 : Math.min(1, Math.max(-1, offset))
}

/** The largest rectangle of the ratio inside the framing, in whole pixels, placed along the cut axis by the offset. */
function sourceOf(framing: Crop, ratio: number | null, offset: number): Crop {
  if (ratio === null) return { ...framing }
  const { left, top, width, height } = framing
  const at = (offset + 1) / 2
  if (width / height > ratio) {
    const w = Math.min(width, Math.max(1, Math.round(height * ratio)))
    return { left: left + Math.round((width - w) * at), top, width: w, height }
  }
  const h = Math.min(height, Math.max(1, Math.round(width / ratio)))
  return { left, top: top + Math.round((height - h) * at), width, height: h }
}

export function layoutFrame(
  image: { width: number; height: number; crop: Crop },
  choice: FrameChoice,
  hasCaption: boolean,
): FrameLayout {
  const framing: Crop = choice.fullSensor ? { left: 0, top: 0, width: image.width, height: image.height } : image.crop
  const source = sourceOf(framing, RATIOS[choice.format], clampOffset(choice.offset))

  // The unscaled file and the picture in it.
  let canvasW = source.width
  let canvasH = source.height
  let pic: Rect = { x: 0, y: 0, width: source.width, height: source.height }
  if (choice.bars) {
    canvasW = framing.width
    canvasH = framing.height
    if (framing.width - source.width <= 1 && framing.height - source.height <= 1) {
      // The format's ratio is the framing's within a pixel: no bars, the picture takes the whole file.
      pic = { x: 0, y: 0, width: canvasW, height: canvasH }
    } else {
      pic = {
        x: Math.floor((canvasW - source.width) / 2),
        y: Math.floor((canvasH - source.height) / 2),
        width: source.width,
        height: source.height,
      }
    }
  }

  // The caption sits in the bar below the picture when it is thick enough, otherwise in a band added below everything.
  let place: { top: number; height: number } | null = null
  if (choice.caption && hasCaption) {
    const bar = canvasH - (pic.y + pic.height)
    if (bar >= MIN_BAR * canvasH) {
      place = { top: pic.y + pic.height, height: bar }
    } else {
      const band = Math.max(MIN_BAND, Math.round(BAND * pic.height))
      place = { top: canvasH, height: band }
      canvasH += band
    }
  }
  const caption = place && {
    centreX: canvasW / 2,
    centreY: place.top + place.height / 2,
    textHeight: Math.min(
      Math.max(MIN_TEXT, Math.round(TEXT * Math.max(canvasW, canvasH))),
      MAX_TEXT_IN_BAR * place.height,
    ),
    maxWidth: TEXT_WIDTH * canvasW,
  }

  const scale = choice.size === 'full' ? 1 : Math.min(1, choice.size / Math.max(canvasW, canvasH))
  if (scale === 1) {
    return { source, canvas: { width: canvasW, height: canvasH }, picture: pic, caption }
  }
  const width = Math.max(1, Math.round(canvasW * scale))
  const height = Math.max(1, Math.round(canvasH * scale))
  const edges = (from: number, length: number, limit: number): [number, number] => {
    const a = Math.min(limit - 1, Math.round(from * scale))
    const b = Math.min(limit, Math.max(a + 1, Math.round((from + length) * scale)))
    return [a, b - a]
  }
  const [x, w] = edges(pic.x, pic.width, width)
  const [y, h] = edges(pic.y, pic.height, height)
  return {
    source,
    canvas: { width, height },
    picture: { x, y, width: w, height: h },
    caption: caption && {
      centreX: caption.centreX * scale,
      centreY: caption.centreY * scale,
      textHeight: caption.textHeight * scale,
      maxWidth: caption.maxWidth * scale,
    },
  }
}

/**
 * "TITLE · YEAR" upper-cased; the title alone without a year (or with one that is not a finite number); null without a
 * title.
 */
export function captionText(title: string | null, year: number | null): string | null {
  const text = title?.trim().toUpperCase()
  if (!text) return null
  return year === null || !Number.isFinite(year) ? text : `${text} · ${year}`
}

/** '' for 'original', otherwise ' 16x9', ' 1.85', ' 2.39', ' 4x5', ' 1x1': the suffix of the export's file name. */
export function frameSuffix(format: FrameFormat): string {
  switch (format) {
    case 'original':
      return ''
    case '16:9':
      return ' 16x9'
    case '1.85:1':
      return ' 1.85'
    case '2.39:1':
      return ' 2.39'
    case '4:5':
      return ' 4x5'
    case '1:1':
      return ' 1x1'
  }
}
