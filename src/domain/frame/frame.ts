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
  /** Where the source lands in the file; at scale 1 it has the source's size. */
  picture: Rect
  caption: { centreX: number; centreY: number; textHeight: number; maxWidth: number } | null
  /** The file's size over its size at full resolution: 1, or below 1 for a reduced size. */
  scale: number
}

const RATIOS: Record<FrameFormat, number | null> = {
  original: null,
  '16:9': 16 / 9,
  '1.85:1': 1.85,
  '2.39:1': 2.39,
  '4:5': 0.8,
  '1:1': 1,
}

/**
 * A format whose ratio is within this share of the framing's counts as the framing's own: no cut, no bars. A phone's
 * 4000x2252 "16:9" photo would otherwise lose one row, or get one-pixel bars.
 */
const SAME_RATIO = 0.005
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

/**
 * The largest rectangle of the ratio inside the framing, in whole pixels, placed along the cut axis by the offset; the
 * framing itself when the ratio is the framing's within SAME_RATIO.
 */
function sourceOf(framing: Crop, ratio: number | null, offset: number): Crop {
  if (ratio === null) return { ...framing }
  const { left, top, width, height } = framing
  if (Math.abs(width / height / ratio - 1) <= SAME_RATIO) return { ...framing }
  const at = (offset + 1) / 2
  if (width / height > ratio) {
    const w = Math.min(width, Math.max(1, Math.round(height * ratio)))
    return { left: left + Math.round((width - w) * at), top, width: w, height }
  }
  const h = Math.min(height, Math.max(1, Math.round(width / ratio)))
  return { left, top: top + Math.round((height - h) * at), width, height: h }
}

/**
 * Where a picture length long starts in a space total long, centred, on an even pixel: the JPEG encoder keeps colour
 * at half resolution, and a picture starting on an odd row (or column) would share its colour sample with the bar's
 * last row, tinting it. The two bars then differ by at most 2 pixels.
 */
function centredEven(total: number, length: number): number {
  return Math.max(0, Math.min(total - length, 2 * Math.round((total - length) / 4)))
}

export function layoutFrame(
  image: { width: number; height: number; crop: Crop },
  choice: FrameChoice,
  hasCaption: boolean,
): FrameLayout {
  const framing: Crop = choice.fullSensor ? { left: 0, top: 0, width: image.width, height: image.height } : image.crop
  const source = sourceOf(framing, RATIOS[choice.format], clampOffset(choice.offset))

  // The unscaled file and the picture in it; with bars the picture is centred along the padded axis.
  const canvasW = choice.bars ? framing.width : source.width
  const frameH = choice.bars ? framing.height : source.height
  let canvasH = frameH
  const pic: Rect = {
    x: centredEven(canvasW, source.width),
    y: centredEven(frameH, source.height),
    width: source.width,
    height: source.height,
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
    return { source, canvas: { width: canvasW, height: canvasH }, picture: pic, caption, scale }
  }
  // Reduced: the file and the space above the band are rounded, and the picture, rounded to its own scaled size, is
  // centred again in that space.
  const width = Math.max(1, Math.round(canvasW * scale))
  const height = Math.max(1, Math.round(canvasH * scale))
  const frameHeight = Math.min(height, Math.max(1, Math.round(frameH * scale)))
  const sized = (length: number, full: number, limit: number) =>
    length === full ? limit : Math.min(limit, Math.max(1, Math.round(length * scale)))
  const w = sized(pic.width, canvasW, width)
  const h = sized(pic.height, frameH, frameHeight)
  return {
    source,
    canvas: { width, height },
    picture: { x: centredEven(width, w), y: centredEven(frameHeight, h), width: w, height: h },
    caption: caption && {
      centreX: caption.centreX * scale,
      centreY: caption.centreY * scale,
      textHeight: caption.textHeight * scale,
      maxWidth: caption.maxWidth * scale,
    },
    scale,
  }
}

/**
 * For a reduced file (scale below 1): the size of the whole image area-averaged to the layout's scale, and where the
 * source lies in that reduced image. The area has exactly the picture's size in whole pixels, placed at the source's
 * position rounded and kept inside the reduced image, so that it renders at scale 1, pixel for pixel, into the picture.
 */
export function reducedImageOf(
  image: { width: number; height: number },
  layout: Pick<FrameLayout, 'source' | 'picture' | 'scale'>,
): { width: number; height: number; crop: Crop } {
  const { source, picture, scale } = layout
  const width = Math.max(picture.width, Math.round(image.width * scale))
  const height = Math.max(picture.height, Math.round(image.height * scale))
  const place = (from: number, full: number, reduced: number, length: number) =>
    Math.min(reduced - length, Math.max(0, Math.round((from * reduced) / full)))
  return {
    width,
    height,
    crop: {
      left: place(source.left, image.width, width, picture.width),
      top: place(source.top, image.height, height, picture.height),
      width: picture.width,
      height: picture.height,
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
