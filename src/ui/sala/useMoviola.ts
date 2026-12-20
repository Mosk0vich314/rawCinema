// The moviola's place in the sala: whether it is open, and the history entry that lets the system back gesture close
// it, as the banco's (useBanco).

import { useEffect, useRef, useState } from 'react'

export interface MoviolaMode {
  open: boolean
  /** Opens the moviola and pushes the history entry that the back gesture pops. */
  enter(): void
  /** Leaves through that history entry: onLeave runs when it is popped. Does nothing once the moviola is leaving or
   *  left. */
  close(): void
}

/** onLeave runs once the moviola has closed, with the latest props of the screen. */
export function useMoviola({ onLeave }: { onLeave(): void }): MoviolaMode {
  const [open, setOpen] = useState(false)
  /** The moviola's history entry is ours to pop: set on entering, cleared on leaving. */
  const ownsEntryRef = useRef(false)
  const onLeaveRef = useRef(onLeave)
  onLeaveRef.current = onLeave

  // A page Android discarded comes back on the moviola's entry with the moviola closed: that entry means nothing now.
  useEffect(() => {
    if ((history.state as { moviola?: boolean } | null)?.moviola) history.replaceState(null, '')
  }, [])

  useEffect(() => {
    if (!open) return
    const onPop = () => {
      ownsEntryRef.current = false
      setOpen(false)
      onLeaveRef.current()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [open])

  return {
    open,
    enter() {
      ownsEntryRef.current = true
      setOpen(true)
      history.pushState({ moviola: true }, '')
    },
    close() {
      if (!ownsEntryRef.current) return
      ownsEntryRef.current = false
      history.back()
    },
  }
}
