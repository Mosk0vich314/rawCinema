// The film strip under the photo: a horizontal, snapping row of frames, each the photo rendered in one look, between two
// rows of sprocket holes. The frame in the middle is the current one. Only the frames near the middle are mounted; two
// spacers keep the scroll width of the whole reel.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent } from 'react'
import type { Look } from '../../domain/look/look'
import './sala.css'

/** Frames within this many places of the centre are mounted; the rest is an empty spacer. */
const MOUNT_RADIUS = 12
/** CSS pixels between two frames (the frame's own margin); sala.css uses the same number. */
const FRAME_GAP = 6

const clamp = (value: number, count: number) => Math.max(0, Math.min(count - 1, value))

/** A horizontal, snapping strip with sprocket holes above and below. role="listbox", aria-label "Pellicola dei look";
 *  each mounted frame is role="option" named by its title ("Originale" for null), aria-selected on the centre one.
 *  Only frames within 12 of the centre are mounted; spacers keep the scroll width. A frame without a bitmap shows
 *  its title on a dark frame. onCentre fires whenever the frame nearest the middle changes (while scrolling too).
 *  Tapping a frame scrolls it to the middle; ArrowLeft/ArrowRight move one frame. Changing the frames prop scrolls
 *  to centre without animation. */
export function FilmStrip({
  frames,
  bitmaps,
  centre,
  onCentre,
  frameWidth,
  frameHeight,
}: {
  frames: (Look | null)[]
  bitmaps: ReadonlyMap<number, ImageBitmap>
  centre: number
  onCentre(index: number): void
  /** CSS pixels. */
  frameWidth: number
  frameHeight: number
}) {
  const count = frames.length
  const pitch = frameWidth + FRAME_GAP
  const listRef = useRef<HTMLDivElement>(null)
  const [mid, setMid] = useState(() => clamp(centre, count))
  // The frame nearest the middle as the scroll position last said (the state follows it, one render later).
  const midRef = useRef(mid)
  const framesRef = useRef<(Look | null)[] | null>(null)
  const pitchRef = useRef(pitch)
  const onCentreRef = useRef(onCentre)
  onCentreRef.current = onCentre

  // A new reel, a new frame width, or a centre set from outside (not one this strip reported): jump to the centre
  // frame at once, report nothing. A new frame width keeps the frame and moves the scroll position with it.
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const target = clamp(centre, count)
    if (framesRef.current !== frames || target !== midRef.current || pitchRef.current !== pitch) {
      framesRef.current = frames
      pitchRef.current = pitch
      midRef.current = target
      setMid(target)
      list.scrollLeft = target * pitch
    }
  }, [frames, centre, count, pitch])

  function onScroll() {
    const list = listRef.current
    if (!list || count === 0) return
    const index = clamp(Math.round(list.scrollLeft / pitch), count)
    if (index === midRef.current) return
    midRef.current = index
    setMid(index)
    onCentreRef.current(index)
  }

  function scrollToFrame(index: number) {
    listRef.current?.scrollTo({ left: clamp(index, count) * pitch, behavior: 'smooth' })
  }

  function onKeyDown(event: KeyboardEvent) {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (step === 0) return
    event.preventDefault()
    const next = midRef.current + step
    if (next >= 0 && next < count) scrollToFrame(next)
  }

  const shown = clamp(mid, count)
  const first = Math.max(0, shown - MOUNT_RADIUS)
  const last = Math.min(count - 1, shown + MOUNT_RADIUS)
  const options = []
  for (let i = first; i <= last; i++) {
    options.push(
      <Frame
        key={i}
        title={frames[i]?.title ?? 'Originale'}
        bitmap={bitmaps.get(i)}
        selected={i === shown}
        onTap={() => scrollToFrame(i)}
      />,
    )
  }

  return (
    <div
      ref={listRef}
      className="sala-strip"
      role="listbox"
      aria-label="Pellicola dei look"
      aria-orientation="horizontal"
      tabIndex={0}
      style={
        {
          '--sala-strip-frame-w': frameWidth + 'px',
          '--sala-strip-frame-h': frameHeight + 'px',
          '--sala-strip-pitch': pitch + 'px',
        } as CSSProperties
      }
      onScroll={onScroll}
      onKeyDown={onKeyDown}
    >
      {first > 0 && <div className="sala-strip-spacer" aria-hidden="true" style={{ width: first * pitch }} />}
      {options}
      {last < count - 1 && (
        <div className="sala-strip-spacer" aria-hidden="true" style={{ width: (count - 1 - last) * pitch }} />
      )}
    </div>
  )
}

function Frame({
  title,
  bitmap,
  selected,
  onTap,
}: {
  title: string
  bitmap: ImageBitmap | undefined
  selected: boolean
  onTap(): void
}) {
  return (
    <div
      className="sala-strip-frame"
      role="option"
      aria-selected={selected}
      aria-label={title}
      data-rendered={bitmap ? 'true' : 'false'}
      onClick={onTap}
    >
      <div className="sala-strip-thumb">
        {bitmap ? (
          <Bitmap bitmap={bitmap} />
        ) : (
          <span className="sala-strip-waiting" aria-hidden="true">
            {title}
          </span>
        )}
      </div>
      <span className="sala-strip-title" aria-hidden="true">
        {title}
      </span>
    </div>
  )
}

/** The bitmap at its own size; CSS scales the canvas to the frame. */
function Bitmap({ bitmap }: { bitmap: ImageBitmap }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    // A bitmap the renderer has closed meanwhile has no size and cannot be drawn.
    if (!canvas || bitmap.width === 0) return
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0)
  }, [bitmap])
  return <canvas ref={ref} className="sala-strip-canvas" aria-hidden="true" />
}
