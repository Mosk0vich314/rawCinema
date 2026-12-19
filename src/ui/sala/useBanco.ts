// The banco's place in the sala: whether it is open, the history entry that lets the system back gesture close it, the
// save sheet (the focus goes back to the button that opened it), and the film profiles its Pellicola section lists.

import { useEffect, useRef, useState } from 'react'
import { db } from '../../data/db'
import type { FilmProfile } from '../banco/FilmPanel'

export interface BancoMode {
  open: boolean
  /** Opens the banco and pushes the history entry that the back gesture pops. */
  enter(): void
  /** Leaves through that history entry: onLeave runs when it is popped. */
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
  /** What had the focus when the sheet opened. */
  const openerRef = useRef<HTMLElement | null>(null)
  const wasSaveOpenRef = useRef(false)
  const onLeaveRef = useRef(onLeave)
  onLeaveRef.current = onLeave
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError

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
      setOpen(true)
      history.pushState({ banco: true }, '')
    },
    close() {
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
