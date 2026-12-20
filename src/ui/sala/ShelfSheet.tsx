// The shelf of the film stocks, rising from the bottom of the screen: one fold-out section per family, a box per stock.

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { Look } from '../../domain/look/look'
import { spineColor, type Family } from '../../domain/look/shelf'
import './sala.css'

/** A shelf holding at most this many stocks opens every family; a larger one opens only the family of the current stock. */
export const SHELF_OPEN_ALL = 36

const stockCount = (n: number) => (n === 1 ? '1 pellicola' : `${n} pellicole`)

/** A sheet rising from the bottom: role="dialog", aria-label "Scaffale delle pellicole", one <details> per family with
 *  a grid of boxes, one button per stock named by its title, the current one marked aria-current. A tap on a box calls
 *  onPick and leaves the sheet open; Escape and a tap outside call onClose. A switch above the families,
 *  "Sopra il look attuale", reports through onStacking whether a tapped stock goes on top of the look. */
export function ShelfSheet(props: {
  families: Family[]
  currentId: string | null
  /** Whether a stock tapped on the shelf goes on top of the look instead of replacing it. */
  stacking: boolean
  onStacking(on: boolean): void
  onPick(look: Look): void
  onClose(): void
}) {
  const { families, currentId, stacking, onStacking, onPick, onClose } = props
  const total = families.reduce((sum, family) => sum + family.looks.length, 0)
  const holdsCurrent = (family: Family) => currentId !== null && family.looks.some((look) => look.id === currentId)
  const current = families.find(holdsCurrent)
  // Which families start open, decided once on mount: all of them on a small shelf, else the one holding the current
  // stock (or the first). Afterwards the user's own toggling stands, whatever currentId does.
  const [initiallyOpen] = useState<Set<string>>(() => {
    const open = total <= SHELF_OPEN_ALL ? families : [current ?? families[0]]
    return new Set(open.flatMap((family) => (family ? [family.name] : [])))
  })
  const isOpen = (family: Family) => initiallyOpen.has(family.name)
  // The box that takes focus on mount: the current one, else the first of the first open family.
  const focusId = current ? currentId : (families.find(isOpen)?.looks[0]?.id ?? null)

  const focusButton = useRef<HTMLButtonElement>(null)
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

  useEffect(() => {
    const button = focusButton.current
    if (!button) return
    button.focus()
    button.scrollIntoView?.({ block: 'nearest' })
  }, [])

  return (
    <div className="sala-sheet-backdrop" data-testid="sala-sheet-backdrop" onClick={onClose}>
      <div
        className="sala-sheet sala-shelf"
        role="dialog"
        aria-modal="true"
        aria-label="Scaffale delle pellicole"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 className="sala-sheet-title">Scaffale delle pellicole</h2>
        <button
          type="button"
          role="switch"
          aria-checked={stacking}
          className="sala-shelf-switch"
          onClick={() => onStacking(!stacking)}
        >
          <span className="sala-shelf-switch-track" aria-hidden="true" />
          <span>Sopra il look attuale</span>
        </button>
        <div className="sala-shelf-body">
          {families.map((family) => (
            <details
              key={family.name}
              className="sala-shelf-family"
              open={isOpen(family)}
              style={{ '--sala-spine': spineColor(family.name) } as CSSProperties}
            >
              <summary>
                <span className="sala-shelf-family-name">{family.name}</span>
                <span className="sala-shelf-family-count">{stockCount(family.looks.length)}</span>
              </summary>
              <ul className="sala-shelf-grid">
                {family.looks.map((look) => (
                  <li key={look.id}>
                    <button
                      type="button"
                      className="sala-shelf-box"
                      ref={look.id === focusId ? focusButton : undefined}
                      aria-current={look.id === currentId ? 'true' : undefined}
                      onClick={() => onPick(look)}
                    >
                      <span className="sala-shelf-spine" aria-hidden="true" />
                      <span className="sala-shelf-title">{look.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>
      </div>
    </div>
  )
}
