// The moviola's choice of shape: what the user picked (format, bars, caption, size remembered on the device; position
// and "Tutto il sensore" per photo), and what follows from it on the photo on screen: the area of the preview to draw,
// the layout of the file (the stage's shape), the file's estimated size, which axis is cut, and which sizes make sense.

import { useCallback, useMemo, useRef, useState } from 'react'
import {
  FRAME_FORMATS,
  NEUTRAL_FRAME,
  layoutFrame,
  type FrameChoice,
  type FrameFormat,
  type FrameLayout,
} from '../../domain/frame/frame'
import type { Crop } from '../../engine/decode/orient'

/** localStorage key of the remembered choice: JSON { format, bars, caption, size }. */
export const FRAME_KEY = 'rawcinema.frame'

type StoredFields = Pick<FrameChoice, 'format' | 'bars' | 'caption' | 'size'>

const REDUCED_SIZES = [3840, 2048] as const

export interface FrameImage {
  width: number
  height: number
  crop: Crop
  /** The full-size picture of a developed photo; absent or null for a RAW, whose full size is the preview at scale. */
  full?: { width: number; height: number } | null
  /** How many export pixels one preview pixel stands for. */
  scale: number
}

export interface FrameState {
  choice: FrameChoice
  /** The area of the preview image the layout keeps, which the photo draws; null without a preview. */
  source: Crop | null
  /**
   * The layout of the file, computed on the image at export resolution (the preview scaled up, or a developed photo's
   * full size): the stage takes its canvas, picture and caption, so that pixel floors and the rule on near-equal ratios
   * fall as they do in the file. Its source is in export pixels; draw source instead. Null without a preview.
   */
  stage: FrameLayout | null
  /** The file's size at export (stage's canvas), estimated from the preview (exact for a developed photo). */
  fileSize: { width: number; height: number } | null
  /** Which axis the format cuts on this photo, or null when nothing is cut. */
  cutAxis: 'x' | 'y' | null
  hasMoreSensor: boolean
  /** Sizes that would not reduce the file. */
  disabledSizes: (3840 | 2048)[]
  /** A new format puts the cut back in the centre; format, bars, caption and size are remembered on the device. */
  set(patch: Partial<FrameChoice>): void
  /** Moves the cut by a displayed distance: dx, dy in CSS pixels on a photo displayed at size. Clamped to -1..1. */
  drag(dx: number, dy: number, size: { width: number; height: number }): void
}

/** The remembered fields; each one missing, unreadable or unknown is the neutral choice's. */
export function readStoredFrame(): StoredFields {
  const neutral: StoredFields = {
    format: NEUTRAL_FRAME.format,
    bars: NEUTRAL_FRAME.bars,
    caption: NEUTRAL_FRAME.caption,
    size: NEUTRAL_FRAME.size,
  }
  let stored: unknown
  try {
    stored = JSON.parse(localStorage.getItem(FRAME_KEY) ?? 'null')
  } catch {
    return neutral
  }
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return neutral
  const { format, bars, caption, size } = stored as Record<string, unknown>
  return {
    format: FRAME_FORMATS.includes(format as FrameFormat) ? (format as FrameFormat) : neutral.format,
    bars: typeof bars === 'boolean' ? bars : neutral.bars,
    caption: typeof caption === 'boolean' ? caption : neutral.caption,
    size: size === 'full' || size === 3840 || size === 2048 ? size : neutral.size,
  }
}

/** Whether two choices differ in a field remembered on the device. */
const storedDiffers = (a: FrameChoice, b: FrameChoice): boolean =>
  a.format !== b.format || a.bars !== b.bars || a.caption !== b.caption || a.size !== b.size

function storeFrame({ format, bars, caption, size }: FrameChoice): void {
  try {
    localStorage.setItem(FRAME_KEY, JSON.stringify({ format, bars, caption, size }))
  } catch {
    // Storage full or refused (a private window): the choice holds for this session only.
  }
}

const clampOffset = (offset: number) => (Number.isNaN(offset) ? 0 : Math.min(1, Math.max(-1, offset)))

/** The framing the layout cuts from: the whole image with "Tutto il sensore", else the camera's. */
const framingOf = (image: FrameImage, choice: FrameChoice): Crop =>
  choice.fullSensor ? { left: 0, top: 0, width: image.width, height: image.height } : image.crop

/** The axis the layout cuts and the share of the framing it keeps along it; null when nothing is cut. */
function cutOf(image: FrameImage, choice: FrameChoice, layout: FrameLayout): { axis: 'x' | 'y'; kept: number } | null {
  const framing = framingOf(image, choice)
  if (layout.source.width < framing.width) return { axis: 'x', kept: layout.source.width / framing.width }
  if (layout.source.height < framing.height) return { axis: 'y', kept: layout.source.height / framing.height }
  return null
}

/** The image at export resolution: the developed photo's full size, or the preview scaled up, with the crop scaled. */
function exportImage(image: FrameImage): { width: number; height: number; crop: Crop } {
  const width = image.full?.width ?? Math.round(image.width * image.scale)
  const height = image.full?.height ?? Math.round(image.height * image.scale)
  const sx = width / image.width
  const sy = height / image.height
  const { left, top } = image.crop
  const right = Math.round((left + image.crop.width) * sx)
  const bottom = Math.round((top + image.crop.height) * sy)
  const crop = { left: Math.round(left * sx), top: Math.round(top * sy), width: 0, height: 0 }
  return { width, height, crop: { ...crop, width: right - crop.left, height: bottom - crop.top } }
}

/**
 * The moviola's choice and what it gives on image (the preview; null while there is none). photoKey names the photo:
 * a new one puts the cut back in the centre and turns "Tutto il sensore" off. The caption choice is kept as stored
 * even when hasCaption is false; the stage then has no caption.
 */
export function useFrame(image: FrameImage | null, hasCaption: boolean, photoKey: unknown): FrameState {
  const [choice, setChoice] = useState<FrameChoice>(() => ({ ...NEUTRAL_FRAME, ...readStoredFrame() }))
  const [seenKey, setSeenKey] = useState(photoKey)
  // The choice as set or dragged last, ahead of the render: several drags between two renders add up.
  const choiceRef = useRef(choice)
  choiceRef.current = choice
  const latest = useRef({ image, hasCaption })
  latest.current = { image, hasCaption }

  // set and drag read only refs: they keep their identity across renders.
  const apply = useCallback((next: FrameChoice): void => {
    choiceRef.current = next
    setChoice(next)
  }, [])

  let current = choice
  if (seenKey !== photoKey) {
    setSeenKey(photoKey)
    current = { ...choice, offset: 0, fullSensor: false }
    apply(current)
  }

  const derived = useMemo(() => {
    if (!image) return { source: null, stage: null, fileSize: null, cutAxis: null, hasMoreSensor: false, disabledSizes: [] }
    const layout = layoutFrame(image, current, hasCaption)
    const full = exportImage(image)
    const stage = layoutFrame(full, current, hasCaption)
    const unreduced = layoutFrame(full, { ...current, size: 'full' }, hasCaption).canvas
    const longEdge = Math.max(unreduced.width, unreduced.height)
    return {
      source: layout.source,
      stage,
      fileSize: stage.canvas,
      cutAxis: cutOf(image, current, layout)?.axis ?? null,
      hasMoreSensor: image.crop.width < image.width || image.crop.height < image.height,
      disabledSizes: REDUCED_SIZES.filter((size) => longEdge <= size),
    }
  }, [image, current, hasCaption])

  const set = useCallback(
    (patch: Partial<FrameChoice>): void => {
      const before = choiceRef.current
      const next = { ...before, ...patch }
      if (patch.format !== undefined && patch.format !== before.format) next.offset = 0
      next.offset = clampOffset(next.offset)
      apply(next)
      // A slider step changes only the offset: nothing to remember.
      if (storedDiffers(before, next)) storeFrame(next)
    },
    [apply],
  )

  // The stage shows only the kept area: a movement by its whole displayed length along the cut axis moves the cut by
  // that length, the kept share of the framing (kept), so the offset moves by 2 * kept / (1 - kept) and the picture
  // follows the finger. Moving the finger down (or right) shows more of the photo above (or to the left): the offset
  // goes down.
  const drag = useCallback(
    (dx: number, dy: number, size: { width: number; height: number }): void => {
      const { image: shown, hasCaption: captioned } = latest.current
      if (!shown) return
      const before = choiceRef.current
      const cut = cutOf(shown, before, layoutFrame(shown, before, captioned))
      if (!cut) return
      const [delta, length] = cut.axis === 'x' ? [dx, size.width] : [dy, size.height]
      if (delta === 0 || !(length > 0)) return
      const offset = clampOffset(before.offset - ((delta / length) * 2 * cut.kept) / (1 - cut.kept))
      if (offset !== before.offset) apply({ ...before, offset })
    },
    [apply],
  )

  return { choice: current, ...derived, set, drag }
}
