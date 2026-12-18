// The list of the reels (preset groups), rising from the bottom of the screen.

import { useEffect, useRef } from 'react'
import type { Reel } from '../../domain/look/reels'
import './sala.css'

/** A sheet rising from the bottom: role="dialog", aria-label "Bobine", one button per reel reading "<name>" and
 *  "<n> look", the current one marked aria-current. Escape and a tap outside call onClose. */
export function ReelSheet(props: {
  reels: Reel[]
  current: number
  onPick(index: number): void
  onClose(): void
}) {
  const { reels, current, onPick, onClose } = props
  const currentButton = useRef<HTMLButtonElement>(null)
  // The latest onClose without re-attaching the listener at every render.
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  // Keyboard and screen-reader users land on the current reel; a long list also scrolls it into view.
  useEffect(() => {
    const button = currentButton.current
    if (!button) return
    button.focus()
    button.scrollIntoView?.({ block: 'nearest' })
  }, [])

  return (
    <div className="sala-sheet-backdrop" data-testid="sala-sheet-backdrop" onClick={onClose}>
      <div
        className="sala-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Bobine"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 className="sala-sheet-title">Bobine</h2>
        <ul className="sala-sheet-list">
          {reels.map((reel, index) => (
            <li key={reel.name}>
              <button
                type="button"
                ref={index === current ? currentButton : undefined}
                aria-current={index === current ? 'true' : undefined}
                onClick={() => onPick(index)}
              >
                <span className="sala-sheet-name">{reel.name}</span>
                <span className="sala-sheet-count">{reel.looks.length} look</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
