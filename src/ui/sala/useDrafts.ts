// The working copies of the banco (drafts): kept in memory for the screen and written to the device shortly after each
// change, so that a page Android discards while the file picker or the share sheet is in front comes back with them.

import { useEffect, useRef, useState } from 'react'
import { db } from '../../data/db'
import type { Draft } from '../../domain/banco/draft'

/** How long after the last change to a draft it is written to the device, in ms. */
export const DRAFT_WRITE_MS = 400

export interface Drafts {
  /** By draft key (the look id, or ORIGINALE). */
  drafts: ReadonlyMap<string, Draft>
  /** The stored drafts have been read (or the read failed): until then a new draft could hide a stored one. */
  loaded: boolean
  set(d: Draft): void
  drop(key: string): void
}

/**
 * Reads the stored drafts once; set() keeps a draft and writes it DRAFT_WRITE_MS after the last change to its key (at
 * once when the page is hidden and when the screen goes away); drop() forgets it and deletes it at once. onError hears
 * of a failed read or write; the drafts in memory stay as they are.
 */
export function useDrafts(onError?: (e: unknown) => void): Drafts {
  const [drafts, setDrafts] = useState<ReadonlyMap<string, Draft>>(() => new Map())
  const [loaded, setLoaded] = useState(false)
  /** Writes waiting for their delay, by key. */
  const pendingRef = useRef(new Map<string, { draft: Draft; timer: number }>())
  /** Keys set or dropped in this session: what is in memory wins over what the first read returns. */
  const touchedRef = useRef(new Set<string>())
  const onErrorRef = useRef(onError)
  onErrorRef.current = onError

  function write(d: Draft): void {
    db.putDraft(d).catch((e) => onErrorRef.current?.(e))
  }

  function flush(): void {
    const pending = pendingRef.current
    for (const { draft, timer } of pending.values()) {
      clearTimeout(timer)
      write(draft)
    }
    pending.clear()
  }

  function cancel(key: string): void {
    const waiting = pendingRef.current.get(key)
    if (waiting) clearTimeout(waiting.timer)
    pendingRef.current.delete(key)
  }

  useEffect(() => {
    let live = true
    db.getDrafts()
      .then((stored) => {
        if (!live) return
        setDrafts((current) => {
          const next = new Map<string, Draft>()
          for (const d of stored) if (!touchedRef.current.has(d.key)) next.set(d.key, d)
          for (const [key, d] of current) next.set(key, d)
          return next
        })
        setLoaded(true)
      })
      .catch((e) => {
        if (!live) return
        setLoaded(true)
        onErrorRef.current?.(e)
      })
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      flush()
    }
    // flush reads only refs.
  }, [])

  function set(d: Draft): void {
    touchedRef.current.add(d.key)
    setDrafts((old) => new Map(old).set(d.key, d))
    cancel(d.key)
    const timer = window.setTimeout(() => {
      pendingRef.current.delete(d.key)
      write(d)
    }, DRAFT_WRITE_MS)
    pendingRef.current.set(d.key, { draft: d, timer })
  }

  function drop(key: string): void {
    touchedRef.current.add(key)
    cancel(key)
    setDrafts((old) => {
      if (!old.has(key)) return old
      const next = new Map(old)
      next.delete(key)
      return next
    })
    db.deleteDraft(key).catch((e) => onErrorRef.current?.(e))
  }

  return { drafts, loaded, set, drop }
}
