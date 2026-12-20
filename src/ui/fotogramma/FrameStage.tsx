// The moviola's stage: a black area of the file's shape, the photo in the picture's rectangle and the caption as text
// in its band, so that bars and caption show on screen where the export will put them.

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react'
import type { FrameLayout } from '../../domain/frame/frame'
import './fotogramma.css'

const percent = (part: number, whole: number) => `${(part / whole) * 100}%`

/** Wrappers that lay nothing out: the stage's boxes without a layout. */
const NO_BOX: CSSProperties = { display: 'contents' }

/**
 * The black stage of the file's shape, at most maxHeight (a CSS length) high and as wide as its container allows; the
 * children (the photo) fill the picture's rectangle; caption, when the layout has a place for it, is written there on
 * one line, sized in proportion to the stage as the export sizes it in the file and shrunk to the caption's width when
 * longer. Without a layout the children render as if alone; the wrappers stay, so that the children (the photo's
 * canvas, which holds the renderer's context) are never mounted again when the layout comes or goes.
 */
export function FrameStage({
  layout,
  caption,
  maxHeight,
  children,
}: {
  layout: FrameLayout | null
  caption: string | null
  maxHeight: string
  children: ReactNode
}) {
  if (!layout) {
    return (
      <div style={NO_BOX}>
        <div style={NO_BOX}>
          <div style={NO_BOX}>{children}</div>
        </div>
      </div>
    )
  }
  const { canvas, picture } = layout
  const aspect = canvas.width / canvas.height
  const place = caption ? layout.caption : null
  return (
    <div className="frame-wrap" style={{ '--frame-max': maxHeight } as CSSProperties}>
      <div
        className="frame-stage"
        data-testid="frame-stage"
        style={{ aspectRatio: `${canvas.width} / ${canvas.height}`, '--frame-aspect': aspect } as CSSProperties}
      >
        <div
          className="frame-picture"
          style={{
            left: percent(picture.x, canvas.width),
            top: percent(picture.y, canvas.height),
            width: percent(picture.width, canvas.width),
            height: percent(picture.height, canvas.height),
          }}
        >
          {children}
        </div>
        {place && caption && (
          <Caption
            text={caption}
            // Container query width: the text keeps its share of the file's width whatever the stage's size.
            size={`${(place.textHeight / canvas.width) * 100}cqw`}
            place={{
              left: percent(place.centreX, canvas.width),
              top: percent(place.centreY, canvas.height),
              width: percent(place.maxWidth, canvas.width),
            }}
          />
        )}
      </div>
    </div>
  )
}

/** The caption on one line, centred on its place; the font shrinks until the text fits the place's width. */
function Caption({ text, size, place }: { text: string; size: string; place: CSSProperties }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLSpanElement>(null)

  // Text and box scale together with the stage (both are shares of its width), so one measurement holds at any size.
  useLayoutEffect(() => {
    const box = boxRef.current
    const span = textRef.current
    if (!box || !span) return
    span.style.fontSize = ''
    const room = box.clientWidth
    const needed = span.offsetWidth
    if (room > 0 && needed > room) span.style.fontSize = `calc(var(--frame-text) * ${room / needed})`
  }, [text, size])

  return (
    <div ref={boxRef} className="frame-caption" style={{ ...place, '--frame-text': size } as CSSProperties}>
      <span ref={textRef}>{text}</span>
    </div>
  )
}
