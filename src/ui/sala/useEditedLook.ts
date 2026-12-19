// The recipe of the look on the photo while that look has a draft. A slider dragged across many values changes the
// draft many times per frame; the recipe is built again at most once per animation frame, from the latest draft.

import { useEffect, useRef, useState } from 'react'
import type { createDraftRecipes, LookRecipe } from '../../data/lookRecipes'
import { lookOfDraft, type Draft } from '../../domain/banco/draft'
import type { Look } from '../../domain/look/look'

export interface EditedLook {
  /** The saved look the draft was built on (null: the frame "Originale"), by identity. */
  base: Look | null
  lookId: string | null
  lookRecipe: LookRecipe
}

type DraftRecipes = ReturnType<typeof createDraftRecipes>

/**
 * The recipe of draft on base, built on the next animation frame after a change (changes within one frame give one
 * recipe); null while there is no draft. A recipe asked for before a newer one is never returned. onError hears of a
 * recipe that could not be built.
 */
export function useEditedLook(base: Look | null, draft: Draft | null, recipes: DraftRecipes, onError: (e: unknown) => void): EditedLook | null {
  const [edited, setEdited] = useState<EditedLook | null>(null)
  const latestRef = useRef({ base, draft })
  latestRef.current = { base, draft }
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError
  /** The animation frame that will build the recipe, 0 when none waits. */
  const frameRef = useRef(0)
  /** Bumped by every request, and when the draft goes: an answer to an older request is dropped. */
  const askedRef = useRef(0)

  useEffect(() => {
    if (!draft) {
      askedRef.current++
      setEdited(null)
      return
    }
    if (frameRef.current) return // the frame already waiting reads the latest draft
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0
      const { base: b, draft: d } = latestRef.current
      if (!d) return
      const asked = ++askedRef.current
      recipes
        .get(lookOfDraft(d, b))
        .then((lookRecipe) => {
          if (asked === askedRef.current) setEdited({ base: b, lookId: b?.id ?? null, lookRecipe })
        })
        .catch((e) => {
          if (asked === askedRef.current) onErrorRef.current(e)
        })
    })
  }, [base, draft, recipes])

  useEffect(
    () => () => {
      cancelAnimationFrame(frameRef.current)
      frameRef.current = 0
    },
    [],
  )

  return edited
}
