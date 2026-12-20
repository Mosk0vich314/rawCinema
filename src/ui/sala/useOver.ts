// The film stock on top of the look: whether the shelf puts a picked stock on top, which stock is there, its saved
// recipe, and what the strip renderer draws over its frames.

import { useEffect, useRef, useState, type RefObject } from 'react'
import type { LookRecipe } from '../../data/lookRecipes'
import type { Look } from '../../domain/look/look'
import type { RenderRecipe } from '../../domain/recipe/layer'
import type { StripRenderer } from '../../engine/thumb/stripRenderer'

/** How long Intensità must rest, with a stock on top, before the strip's frames are drawn again at the new amount, in ms. */
export const STRIP_OVER_REST_MS = 250

type StripOver = { recipe: RenderRecipe; amount: number } | null

/**
 * stacking: the shelf's switch, off at the start and kept until the app is closed. over: the stock on top (null: none),
 * drawn from its saved recipe, never from its draft. top: the recipe on top of the photo, and topId the id of the stock
 * it belongs to; while a newly put stock's recipe is read they stay the ones before (none after none), as the photo
 * keeps its last look. busy: over's own recipe has not arrived yet. stripOver(): what the strip renderer is to draw
 * over its frames, for one made anew.
 */
export function useOver({
  recipes,
  intensity,
  stripRef,
  onError,
}: {
  recipes: { get(look: Look | null): Promise<LookRecipe> }
  intensity: number
  stripRef: RefObject<StripRenderer | null>
  onError(e: unknown): void
}) {
  const [stacking, setStacking] = useState(false)
  const [over, setOver] = useState<Look | null>(null)
  /** The stock whose saved recipe has arrived, and that recipe. */
  const [loaded, setLoaded] = useState<{ look: Look; lookRecipe: LookRecipe } | null>(null)

  useEffect(() => {
    if (!over) return
    let live = true
    recipes
      .get(over)
      .then((lookRecipe) => live && setLoaded({ look: over, lookRecipe }))
      .catch((e) => live && onError(e))
    return () => {
      live = false
    }
    // onError only reports.
  }, [over, recipes])

  const ready = over && loaded?.look === over ? loaded : null
  const topRef = useRef<{ look: Look; lookRecipe: LookRecipe } | null>(null)
  if (ready || !over) topRef.current = ready
  const top = topRef.current?.lookRecipe ?? null

  const intensityRef = useRef(intensity)
  intensityRef.current = intensity
  /** What the strip renderer was last told to draw over its frames. */
  const sentRef = useRef<StripOver>(null)
  function send(next: StripOver) {
    const sent = sentRef.current
    if (next === sent || (next && sent && next.recipe === sent.recipe && next.amount === sent.amount)) return
    sentRef.current = next
    stripRef.current?.setOver(next)
  }

  // A stock on or off redraws the frames at once; Intensità does once it rests, since every change redraws them all.
  const topRecipe = top?.recipe ?? null
  useEffect(() => {
    send(topRecipe ? { recipe: topRecipe, amount: intensityRef.current / 100 } : null)
    // send only reads refs.
  }, [topRecipe])
  useEffect(() => {
    if (!topRecipe) return
    const timer = window.setTimeout(() => send({ recipe: topRecipe, amount: intensity / 100 }), STRIP_OVER_REST_MS)
    return () => clearTimeout(timer)
    // send only reads refs.
  }, [topRecipe, intensity])

  return {
    stacking,
    setStacking,
    over,
    setOver,
    top,
    topId: topRef.current?.look.id ?? null,
    busy: over !== null && ready === null,
    stripOver: () => sentRef.current,
  }
}
