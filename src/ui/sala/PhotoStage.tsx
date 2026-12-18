// The large photo of the sala: the session's canvas, the "dip" that reveals a new look over the old one, and the
// press that shows the photo without a look.

import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { RenderRecipe } from '../../domain/recipe/layer'
import type { RawImage } from '../../engine/decode/decoder'
import type { PhotoSession } from './usePhotoSession'
import './sala.css'

/** Length of the dip, in ms. */
export const DIP_MS = 800

const reducedMotion = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/**
 * Shows session's canvas and draws recipe whenever it changes (by identity). When dipKey changes too (a new look, not
 * the same look at another Intensità) after the first draw, the previous picture stays on top and is clipped away from
 * the bottom up in DIP_MS, with a 2 px light line at the moving edge; with prefers-reduced-motion, or with the same
 * dipKey, the new picture simply replaces it. While the photo is pressed, original is drawn and the label "Originale"
 * shows; on release, cancel or leave, recipe is drawn again, without a dip. When the session's WebGL context comes
 * back, what should be on screen is drawn again (original while pressed, else recipe).
 */
export function PhotoStage({
  session,
  recipe,
  dipKey,
  original,
}: {
  session: PhotoSession
  recipe: RenderRecipe
  /** Names what the dip follows (the look); a recipe change under the same key is drawn without a dip. */
  dipKey: string
  original: RenderRecipe
}) {
  const { preview, canvasRef, canvasKey } = session
  /** Holds the overlays of the dip; React renders no children into it. */
  const layerRef = useRef<HTMLDivElement>(null)
  /** The recipe on the canvas when the photo is not pressed, its dip key, and the preview it was drawn on. */
  const drawnRef = useRef<{ preview: RawImage; recipe: RenderRecipe; dipKey: string } | null>(null)
  const dipRef = useRef<{ nodes: HTMLElement[]; timer: number } | null>(null)
  const pressedRef = useRef(false)
  const [pressed, setPressed] = useState(false)
  // A restored context has lost its picture: draw again what should be on screen, with the latest props.
  const latestRef = useRef({ recipe, original })
  latestRef.current = { recipe, original }
  session.onRestored(() => session.draw(pressedRef.current ? latestRef.current.original : latestRef.current.recipe))

  function endDip(): void {
    const dip = dipRef.current
    if (!dip) return
    clearTimeout(dip.timer)
    for (const node of dip.nodes) node.remove()
    dipRef.current = null
  }

  /** Lays a copy of the previous picture over the canvas, draws next underneath and clips the copy away. */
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
    const edge = document.createElement('div')
    edge.className = 'sala-dip-edge'
    for (const node of [copy, edge]) node.style.animationDuration = `${DIP_MS}ms`
    layer.append(copy, edge)
    dipRef.current = { nodes: [copy, edge], timer: window.setTimeout(endDip, DIP_MS) }
  }

  useEffect(() => endDip, [])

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
    session.draw(original)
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
    <div className="sala-photo">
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
        {pressed && <span className="sala-compare">Originale</span>}
      </div>
    </div>
  )
}
