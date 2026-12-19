// The large photo of the sala: the session's canvas, the "dip" that reveals a new look over the old one, and the
// press that shows the photo without a look.

import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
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
 * photo (the white balance moved), at most once per animation frame. maxHeight (a CSS length, default 50dvh) caps the
 * photo's height.
 */
export function PhotoStage({
  session,
  recipe,
  dipKey,
  original,
  compare,
  maxHeight = '50dvh',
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
  /** The camera and preview last seen, and the animation frame of a redraw for a new camera (0: none waits). */
  const cameraRef = useRef({ camera: session.camera, preview })
  const cameraFrameRef = useRef(0)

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

  useEffect(
    () => () => {
      endDip()
      cancelAnimationFrame(cameraFrameRef.current)
    },
    [],
  )

  // The same photo under another camera (the white balance moved): what is on screen is drawn again with it, the
  // comparison too while the photo is pressed. A new photo is drawn by the effect below.
  useEffect(() => {
    const seen = cameraRef.current
    cameraRef.current = { camera: session.camera, preview }
    if (seen.camera === session.camera || seen.preview !== preview || !preview || cameraFrameRef.current) return
    cameraFrameRef.current = requestAnimationFrame(() => {
      cameraFrameRef.current = 0
      redraw()
    })
    // redraw reads only refs and the session's draw, which reads refs.
  }, [session.camera, preview])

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

  function release(): void {
    if (!pressedRef.current) return
    pressedRef.current = false
    setPressed(false)
    if (!preview) return
    session.draw(recipe)
    drawnRef.current = { preview, recipe, dipKey }
  }

  const aspect = preview ? preview.crop.width / preview.crop.height : 4 / 3
  return (
    <div className="sala-photo" style={{ '--sala-photo-max': maxHeight } as CSSProperties}>
      <div
        className="sala-frame"
        style={{ '--sala-aspect': aspect } as CSSProperties}
        onPointerDown={press}
        onPointerUp={release}
        onPointerCancel={release}
        onPointerLeave={release}
        onContextMenu={(e) => e.preventDefault()}
      >
        <canvas key={canvasKey} ref={canvasRef} className="sala-canvas" />
        <div ref={layerRef} className="sala-dip-layer" />
        {pressed && <span className="sala-compare">{pressedLabel}</span>}
      </div>
    </div>
  )
}
