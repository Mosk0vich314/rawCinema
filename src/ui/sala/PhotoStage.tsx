// The large photo of the sala: the session's canvas, the "dip" that reveals a new look over the old one, the press
// that shows the photo without a look, and the drag that moves the moviola's picture.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent } from 'react'
import type { RenderRecipe } from '../../domain/recipe/layer'
import type { RawImage } from '../../engine/decode/decoder'
import type { PhotoSession } from './usePhotoSession'
import { DIP_MS, DRY_MS, OVERLAY_MAX_WIDTH, paintDip } from './dipPaint'
import './sala.css'

export { DIP_MS, DRY_MS }

const reducedMotion = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/**
 * Shows session's canvas and draws recipe whenever it changes (by identity). When dipKey changes too (a new look, not
 * the same look at another Intensità) after the first draw, the previous picture stays on top while a rippling
 * liquid surface rises over it in DIP_MS, and the new picture stays wet for DRY_MS more (paintDip); with
 * prefers-reduced-motion, or with the same dipKey, the new picture simply replaces it. While the photo is pressed,
 * compare's recipe is drawn and its label shows (by default original, "Originale"); on release, cancel or leave,
 * recipe is drawn again, without a dip. When the session's WebGL context comes back, what should be on screen is drawn
 * again (compare's recipe while pressed, else recipe), and so it is when the session's camera changes under the same
 * photo (the white balance moved), or the session's area changes (the canvas then takes the area's shape; a dip in
 * progress ends), at most once per animation frame, and at once when the area's shape changes. It is drawn again too,
 * at most once per animation frame and without a dip, when the canvas's displayed size changes (the session draws at
 * the canvas's displayed width, and a picture that grows without a new area would keep its smaller drawing).
 * maxHeight (a CSS length, default 50dvh) caps the photo's height.
 * pressDisabled: a press shows nothing. onDrag: each pointer movement after a press, in CSS pixels, with the photo's
 * displayed size, until the pointer is lifted, cancelled or leaves (the pointer is captured, so it leaves only once
 * lifted); the browser then scrolls only across dragAxis (along neither axis without one). A press with a mouse button
 * other than the primary one is ignored, and so is a second pointer while a drag is in progress (a second finger does
 * not take the drag over).
 */
export function PhotoStage({
  session,
  recipe,
  dipKey,
  original,
  compare,
  maxHeight = '50dvh',
  pressDisabled = false,
  onDrag,
  dragAxis,
}: {
  session: PhotoSession
  recipe: RenderRecipe
  /** Names what the dip follows (the look); a recipe change under the same key is drawn without a dip. */
  dipKey: string
  original: RenderRecipe
  /** What a press shows; default: original, labelled "Originale". */
  compare?: { recipe: RenderRecipe; label: string }
  /** CSS length for --sala-photo-max, the photo's greatest height. */
  maxHeight?: string
  /** No comparison on press. */
  pressDisabled?: boolean
  /** Pointer movement since the last event, in CSS pixels, with the photo's displayed size. */
  onDrag?: (dx: number, dy: number, size: { width: number; height: number }) => void
  /** The axis the drag moves along; the browser keeps scrolling across it. */
  dragAxis?: 'x' | 'y'
}) {
  const pressedRecipe = compare?.recipe ?? original
  const pressedLabel = compare?.label ?? 'Originale'
  const { preview, canvasRef, canvasKey } = session
  /** Holds the overlays of the dip; React renders no children into it. */
  const layerRef = useRef<HTMLDivElement>(null)
  /** The recipe on the canvas when the photo is not pressed, its dip key, and the preview it was drawn on. */
  const drawnRef = useRef<{ preview: RawImage; recipe: RenderRecipe; dipKey: string } | null>(null)
  const dipRef = useRef<{ nodes: HTMLElement[]; timer: number; frame: number } | null>(null)
  const pressedRef = useRef(false)
  const [pressed, setPressed] = useState(false)
  // A restored context has lost its picture: draw again what should be on screen, with the latest props.
  const latestRef = useRef({ recipe, pressedRecipe })
  latestRef.current = { recipe, pressedRecipe }
  const redraw = () => session.draw(pressedRef.current ? latestRef.current.pressedRecipe : latestRef.current.recipe)
  session.onRestored(redraw)
  const redrawRef = useRef(redraw)
  redrawRef.current = redraw
  /** The camera, area and preview last seen, and the animation frame of a redraw for a new camera or area (0: none). */
  const seenRef = useRef({ camera: session.camera, area: session.area, preview })
  const redrawFrameRef = useRef(0)
  /** The pointer of a drag in progress and its last position. */
  const dragRef = useRef<{ id: number; x: number; y: number } | null>(null)

  function endDip(): void {
    const dip = dipRef.current
    if (!dip) return
    clearTimeout(dip.timer)
    cancelAnimationFrame(dip.frame)
    for (const node of dip.nodes) node.remove()
    dipRef.current = null
  }

  /** Lays a copy of the previous picture over the canvas, draws next underneath, and frame by frame clips the copy away
   *  from the bottom while a smaller overlay paints the liquid surface (paintDip). */
  function dip(previous: RenderRecipe, next: RenderRecipe): void {
    endDip()
    const canvas = canvasRef.current
    const layer = layerRef.current
    if (!canvas || !layer) {
      session.draw(next)
      return
    }
    // The renderer does not preserve its drawing buffer, so the canvas holds a picture only until the browser shows
    // it: the previous picture is drawn again and copied in the same task, with nothing awaited in between.
    session.draw(previous)
    const copy = document.createElement('canvas')
    copy.className = 'sala-dip'
    copy.width = canvas.width
    copy.height = canvas.height
    copy.getContext('2d')?.drawImage(canvas, 0, 0)
    session.draw(next)
    const overlay = document.createElement('canvas')
    overlay.className = 'sala-dip-surface'
    const scale = Math.min(1, OVERLAY_MAX_WIDTH / Math.max(1, canvas.width))
    overlay.width = Math.max(1, Math.round(canvas.width * scale))
    overlay.height = Math.max(1, Math.round(canvas.height * scale))
    const context = overlay.getContext('2d')
    const start = performance.now()
    const frame = (): void => {
      // Without a 2D context the copy simply stays until the dip ends.
      if (!context) return
      const whole = paintDip(context, copy, performance.now() - start)
      copy.style.clipPath = `inset(0 0 ${((1 - whole) * 100).toFixed(3)}% 0)`
    }
    // The first frame is painted before the browser shows the new picture, so the previous one never blinks away.
    frame()
    layer.append(copy, overlay)
    const current = { nodes: [copy, overlay], timer: window.setTimeout(endDip, DIP_MS + DRY_MS), frame: 0 }
    const loop = (): void => {
      frame()
      current.frame = requestAnimationFrame(loop)
    }
    current.frame = requestAnimationFrame(loop)
    dipRef.current = current
  }

  /** Draws what should be on screen at the next animation frame, once however often it is asked for before. */
  function redrawSoon(): void {
    if (redrawFrameRef.current) return
    redrawFrameRef.current = requestAnimationFrame(() => {
      redrawFrameRef.current = 0
      redrawRef.current()
    })
  }

  useEffect(
    () => () => {
      endDip()
      cancelAnimationFrame(redrawFrameRef.current)
    },
    [],
  )

  // The canvas's displayed size changed (the stage's picture grew or shrank, the banco's height, a rotation): the
  // session draws at the displayed width, so the picture is drawn again at the new one. The first report only gives
  // the size the canvas was drawn at.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof ResizeObserver === 'undefined') return
    let seen: { width: number; height: number } | null = null
    const observer = new ResizeObserver((entries) => {
      const box = entries.at(-1)?.contentRect
      if (!box) return
      const before = seen
      seen = { width: box.width, height: box.height }
      if (before && (before.width !== box.width || before.height !== box.height)) redrawSoon()
    })
    observer.observe(canvas)
    return () => observer.disconnect()
    // A new canvas (a new key) is observed afresh; redrawSoon reads only refs.
  }, [canvasKey])

  // The same photo under another camera (the white balance moved) or showing another area: what is on screen is drawn
  // again, the comparison too while the photo is pressed. A new photo is drawn by the effect below. A dip in progress
  // ends with a new area: its copy of the previous picture has the old shape. An area of another shape is drawn before
  // the browser paints: the canvas has already taken that shape, and its old pixels would show stretched for a frame.
  useLayoutEffect(() => {
    const seen = seenRef.current
    seenRef.current = { camera: session.camera, area: session.area, preview }
    if ((seen.camera === session.camera && seen.area === session.area) || seen.preview !== preview || !preview) return
    if (seen.area !== session.area) endDip()
    const ratio = ({ width, height }: { width: number; height: number }) => width / height
    if (ratio(seen.area ?? preview.crop) !== ratio(session.area ?? preview.crop)) {
      cancelAnimationFrame(redrawFrameRef.current)
      redrawFrameRef.current = 0
      redraw()
      return
    }
    redrawSoon()
    // redrawSoon reads only refs and the session's draw, which reads refs.
  }, [session.camera, session.area, preview])

  useEffect(() => {
    if (!preview) {
      endDip()
      drawnRef.current = null
      return
    }
    if (pressedRef.current) return // drawn on release
    const drawn = drawnRef.current
    if (drawn?.preview === preview && drawn.recipe === recipe) return
    if (drawn?.preview === preview && drawn.dipKey !== dipKey && !reducedMotion()) {
      dip(drawn.recipe, recipe)
    } else {
      endDip()
      session.draw(recipe)
    }
    drawnRef.current = { preview, recipe, dipKey }
    // session.draw only reads refs and sets state, so it is not a dependency; dipKey is read with recipe, which
    // changes whenever it does.
  }, [preview, recipe])

  function press(): void {
    if (!preview || pressedRef.current) return
    pressedRef.current = true
    setPressed(true)
    endDip()
    session.draw(pressedRecipe)
  }

  function pointerDown(e: PointerEvent<HTMLDivElement>): void {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    // A second finger while one drags: the drag stays with the first.
    if (dragRef.current) return
    if (onDrag) {
      dragRef.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // Not an active pointer (a synthetic event): the drag works without capture.
      }
    }
    if (!pressDisabled) press()
  }

  function pointerMove(e: PointerEvent<HTMLDivElement>): void {
    const drag = dragRef.current
    if (!drag || drag.id !== e.pointerId || !onDrag) return
    const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y]
    drag.x = e.clientX
    drag.y = e.clientY
    if (dx === 0 && dy === 0) return
    const { width, height } = e.currentTarget.getBoundingClientRect()
    onDrag(dx, dy, { width, height })
  }

  function pointerEnd(e: PointerEvent<HTMLDivElement>): void {
    if (dragRef.current?.id === e.pointerId) dragRef.current = null
    release()
  }

  function release(): void {
    if (!pressedRef.current) return
    pressedRef.current = false
    setPressed(false)
    if (!preview) return
    session.draw(recipe)
    drawnRef.current = { preview, recipe, dipKey }
  }

  const shown = session.area ?? preview?.crop
  const aspect = shown ? shown.width / shown.height : 4 / 3
  // The frame's own style forbids every browser gesture; a drag along one axis gives the other back to the page.
  const touchAction = onDrag ? (dragAxis === 'x' ? 'pan-y' : dragAxis === 'y' ? 'pan-x' : 'none') : undefined
  return (
    <div className="sala-photo" style={{ '--sala-photo-max': maxHeight } as CSSProperties}>
      <div
        className="sala-frame"
        style={{ '--sala-aspect': aspect, touchAction } as CSSProperties}
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerEnd}
        onPointerCancel={pointerEnd}
        onPointerLeave={pointerEnd}
        onContextMenu={(e) => e.preventDefault()}
      >
        <canvas key={canvasKey} ref={canvasRef} className="sala-canvas" />
        <div ref={layerRef} className="sala-dip-layer" />
        {pressed && <span className="sala-compare">{pressedLabel}</span>}
      </div>
    </div>
  )
}
