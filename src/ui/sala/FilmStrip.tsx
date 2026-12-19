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
 *  Tapping a frame scrolls it to the middle; tapping the frame already in the middle reports it through onCentre all
 *  the same. ArrowLeft/ArrowRight move one frame. Changing the frames prop scrolls to centre without animation. A jump
 *  the strip makes itself (new frames, a new frame width, a centre set from outside) is never reported through
 *  onCentre. dimmed: the photo shows something other than the strip's frames, so no frame is marked selected. */
export function FilmStrip({
  frames,
  bitmaps,
  centre,
  onCentre,
  frameWidth,
  frameHeight,
  dimmed = false,
}: {
  frames: (Look | null)[]
  bitmaps: ReadonlyMap<number, ImageBitmap>
  centre: number
  onCentre(index: number): void
  /** CSS pixels. */
  frameWidth: number
  frameHeight: number
  dimmed?: boolean
}) {
  const count = frames.length
  const pitch = frameWidth + FRAME_GAP
  const listRef = useRef<HTMLDivElement>(null)
  /** The frame in the middle: it decides which frames are mounted. */
  const [mid, setMid] = useState(() => clamp(centre, count))
  // The props the strip last followed. A new reel, a new frame width, or a centre set from outside (not one this
  // strip reported) moves the middle frame in this very render, so that the frames around it are mounted before the
  // layout effect scrolls to it: with mandatory snapping, a scroll position over a spacer (no frame mounted there)
  // snaps to the nearest mounted frame instead, and the browser reports that frame.
  const [followed, setFollowed] = useState({ frames, pitch, centre })
  if (followed.frames !== frames || followed.pitch !== pitch || followed.centre !== centre) {
    setFollowed({ frames, pitch, centre })
    if (clamp(centre, count) !== mid) setMid(clamp(centre, count))
  }
  // The frame nearest the middle as the scroll position last said, or as the strip last jumped to.
  const midRef = useRef(mid)
  const framesRef = useRef<(Look | null)[] | null>(null)
  const pitchRef = useRef(pitch)
  /** Set by a jump the browser has still to report; cleared by the scroll event that lands on the frame jumped to,
   *  or by the user touching the strip. retried: the strip has already put a moved scroll position back once. */
  const jumpRef = useRef<{ retried: boolean } | null>(null)
  const onCentreRef = useRef(onCentre)
  onCentreRef.current = onCentre

  // A new reel, a new frame width, or a new middle frame that the scroll position did not report: jump to it at
  // once, report nothing. A new frame width keeps the frame and moves the scroll position with it.
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    if (framesRef.current === frames && pitchRef.current === pitch && midRef.current === mid) return
    framesRef.current = frames
    pitchRef.current = pitch
    midRef.current = mid
    const before = list.scrollLeft
    list.scrollLeft = mid * pitch
    // The browser reports a moved scroll position with a scroll event, after this render.
    const off = Math.round(list.scrollLeft / pitch) !== mid
    jumpRef.current = list.scrollLeft !== before || off ? { retried: false } : null
  }, [frames, pitch, mid])

  function onScroll() {
    const list = listRef.current
    if (!list || count === 0) return
    const index = clamp(Math.round(list.scrollLeft / pitch), count)
    const jump = jumpRef.current
    if (jump) {
      // Scroll events the jump caused while the layout settles are not the user's: the one that lands on the frame
      // jumped to ends the jump; one that lands elsewhere (the browser snapping or clamping the position while the
      // frames change) is put back once and never reported. The user touching the strip ends the jump too.
      if (index === midRef.current) jumpRef.current = null
      else if (!jump.retried) {
        jump.retried = true
        list.scrollLeft = midRef.current * pitch
      }
      return
    }
    if (index === midRef.current) return
    midRef.current = index
    setMid(index)
    onCentreRef.current(index)
  }

  /** The user is touching the strip (finger, mouse, wheel or keys): scroll events from now on are theirs. */
  function onUserInput() {
    jumpRef.current = null
  }

  function scrollToFrame(index: number) {
    jumpRef.current = null
    listRef.current?.scrollTo({ left: clamp(index, count) * pitch, behavior: 'smooth' })
  }

  /** A tap on the frame already in the middle scrolls nothing, so no scroll event reports it: report it here. */
  function onTap(index: number) {
    if (index === midRef.current) onCentreRef.current(index)
    scrollToFrame(index)
  }

  function onKeyDown(event: KeyboardEvent) {
    jumpRef.current = null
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
        selected={!dimmed && i === shown}
        onTap={() => onTap(i)}
      />,
    )
  }

  return (
    <div
      ref={listRef}
      className={dimmed ? 'sala-strip sala-strip-dimmed' : 'sala-strip'}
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
      onPointerDown={onUserInput}
      onTouchStart={onUserInput}
      onWheel={onUserInput}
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
