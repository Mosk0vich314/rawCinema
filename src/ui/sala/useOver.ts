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
 * keeps its last look. amount: how much of top is mixed in, Intensità / 100 once top is over's recipe; while over's
 * recipe is read it stays the amount top had, so that the stock before is never drawn at the amount meant for the next.
 * busy: over's own recipe has not arrived yet. stripOver(): what the strip renderer is to draw over its frames, for one
 * made anew. tellStripNow(): tells the strip renderer top at the current amount at once, without waiting for Intensità
 * to rest. A stock whose recipe cannot be read comes off by itself: onError reports why and onTakenOff is called, as
 * taking a stock off puts Intensità back to 100.
 */
export function useOver({
  recipes,
  intensity,
  stripRef,
  onError,
  onTakenOff,
}: {
  recipes: { get(look: Look | null): Promise<LookRecipe> }
  intensity: number
  stripRef: RefObject<StripRenderer | null>
  onError(e: unknown): void
  onTakenOff(): void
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
      .catch((e) => {
        if (!live) return
        onError(e)
        setOver(null)
        onTakenOff()
      })
    return () => {
      live = false
    }
    // onError only reports; onTakenOff only sets state.
  }, [over, recipes])

  const ready = over && loaded?.look === over ? loaded : null
  const topRef = useRef<{ look: Look; lookRecipe: LookRecipe } | null>(null)
  if (ready || !over) topRef.current = ready
  const top = topRef.current?.lookRecipe ?? null

  const amountRef = useRef(intensity / 100)
  if (ready || !over) amountRef.current = intensity / 100
  const amount = amountRef.current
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
    send(topRecipe ? { recipe: topRecipe, amount: amountRef.current } : null)
    // send only reads refs.
  }, [topRecipe])
  useEffect(() => {
    if (!topRecipe) return
    const timer = window.setTimeout(() => send({ recipe: topRecipe, amount }), STRIP_OVER_REST_MS)
    return () => clearTimeout(timer)
    // send only reads refs.
  }, [topRecipe, amount])

  return {
    stacking,
    setStacking,
    over,
    setOver,
    top,
    topId: topRef.current?.look.id ?? null,
    amount,
    busy: over !== null && ready === null,
    stripOver: () => sentRef.current,
    tellStripNow: () => {
      const recipe = topRef.current?.lookRecipe.recipe
      send(recipe ? { recipe, amount: amountRef.current } : null)
    },
  }
}
