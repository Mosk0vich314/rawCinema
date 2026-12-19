// The banco's place in the sala: whether it is open, the history entry that lets the system back gesture close it, the
// save sheet (the focus goes back to the button that opened it), the film profiles its Pellicola section lists, and
// what the sheet's actions write to storage (saveFromBanco).

import { useEffect, useRef, useState } from 'react'
import { db } from '../../data/db'
import { asNewLook, asUpdate, restoreOriginal, type Draft } from '../../domain/banco/draft'
import type { Look } from '../../domain/look/look'
import type { FilmProfile } from '../banco/FilmPanel'
import type { SaveAction } from '../banco/SaveSheet'

export interface BancoMode {
  open: boolean
  /** Opens the banco and pushes the history entry that the back gesture pops. */
  enter(): void
  /** Leaves through that history entry: onLeave runs when it is popped. Does nothing once the banco is leaving or left. */
  close(): void
  saveOpen: boolean
  openSave(): void
  closeSave(): void
  /** The imported film profiles, read each time the banco opens and after an import. */
  profiles: FilmProfile[]
}

export function useBanco({
  libraryVersion,
  onLeave,
  onError,
}: {
  libraryVersion: number
  /** Runs once the banco has closed, with the latest props of the screen. */
  onLeave(): void
  onError(e: unknown): void
}): BancoMode {
  const [open, setOpen] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)
  const [profiles, setProfiles] = useState<FilmProfile[]>([])
  /** The banco's history entry is ours to pop: set on entering, cleared on leaving, so that a late close() after the
   *  user went back (a save that finished afterwards) cannot pop the app's own entry. */
  const ownsEntryRef = useRef(false)
  /** What had the focus when the sheet opened. */
  const openerRef = useRef<HTMLElement | null>(null)
  const wasSaveOpenRef = useRef(false)
  const onLeaveRef = useRef(onLeave)
  onLeaveRef.current = onLeave
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError

  // A page Android discarded comes back on the banco's entry with the banco closed: that entry no longer means anything.
  useEffect(() => {
    if ((history.state as { banco?: boolean } | null)?.banco) history.replaceState(null, '')
  }, [])

  useEffect(() => {
    if (!open) return
    let live = true
    db.listProfiles()
      .then((all) => live && setProfiles(all))
      .catch((e) => live && onErrorRef.current(e))
    return () => {
      live = false
    }
  }, [open, libraryVersion])

  useEffect(() => {
    if (!open) return
    const onPop = () => {
      ownsEntryRef.current = false
      setOpen(false)
      setSaveOpen(false)
      onLeaveRef.current()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [open])

  // The sheet closed over the banco: the focus goes back where it was, not to the top of the page.
  useEffect(() => {
    if (wasSaveOpenRef.current && !saveOpen && open && openerRef.current?.isConnected) openerRef.current.focus()
    wasSaveOpenRef.current = saveOpen
  }, [saveOpen, open])

  return {
    open,
    enter() {
      ownsEntryRef.current = true
      setOpen(true)
      history.pushState({ banco: true }, '')
    },
    close() {
      if (!ownsEntryRef.current) return
      ownsEntryRef.current = false
      history.back()
    },
    saveOpen,
    openSave() {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setSaveOpen(true)
    },
    closeSave() {
      setSaveOpen(false)
    },
    profiles,
  }
}

/** What the sala shows after a save: the look to centre (null: "Originale"), on its own reel or not, and whether the
 *  banco closes. */
export interface SaveOutcome {
  lookId: string | null
  toItsReel: boolean
  leave: boolean
}

/**
 * Writes what a save sheet action asks for: draft and base are the banco's; null when there is nothing to do (only a
 * new look can come from "Originale"). group: where a new look goes, when not the base's group (a stock from the
 * shelf saves into OWN_GROUP, since a family is not a reel). The caller ends the draft and shows the outcome.
 */
export async function saveFromBanco(action: SaveAction, draft: Draft, base: Look | null, group?: string): Promise<SaveOutcome | null> {
  const now = new Date().toISOString()
  if (action.kind === 'new') {
    const look = asNewLook({ ...draft, card: action.card }, base, crypto.randomUUID(), now, group)
    await db.putLook(look)
    return { lookId: look.id, toItsReel: true, leave: true }
  }
  if (!base) return null
  if (action.kind === 'delete') {
    await db.deleteLook(base.id)
    return { lookId: null, toItsReel: false, leave: true }
  }
  await db.putLook(action.kind === 'update' ? asUpdate({ ...draft, card: action.card }, base, now) : restoreOriginal(base, now))
  return { lookId: base.id, toItsReel: false, leave: false }
}
