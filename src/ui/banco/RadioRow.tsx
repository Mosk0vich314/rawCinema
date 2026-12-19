// A row of choices of which exactly one is chosen (the band dots of Bande, the zones of Viraggio): a radiogroup with
// one tab stop, moved by the arrow keys, Home and End, where the choice follows the focus.

import { useRef, type CSSProperties, type KeyboardEvent } from 'react'
import './banco.css'

export interface RadioItem {
  id: string
  label: string
  /** The colour the choice is drawn in, when it is a dot. */
  color?: string
  /** Whether the choice holds an adjustment: a small mark on it, and ", regolata" in its accessible name. */
  marked?: boolean
}

interface Props {
  /** The accessible name of the group. */
  label: string
  items: RadioItem[]
  value: string
  /** 'dots' draws each item as a colour dot, 'text' as its label. */
  kind: 'dots' | 'text'
  onChange(id: string): void
}

export function RadioRow({ label, items, value, kind, onChange }: Props) {
  const refs = useRef(new Map<string, HTMLButtonElement>())

  function onKey(e: KeyboardEvent<HTMLButtonElement>) {
    const at = items.findIndex((i) => i.id === value)
    const to =
      e.key === 'ArrowRight' || e.key === 'ArrowDown' ? (at + 1) % items.length
      : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? (at + items.length - 1) % items.length
      : e.key === 'Home' ? 0
      : e.key === 'End' ? items.length - 1
      : -1
    if (to < 0) return
    e.preventDefault()
    onChange(items[to].id)
    refs.current.get(items[to].id)?.focus()
  }

  return (
    <div className={`banco-radios banco-radios-${kind}`} role="radiogroup" aria-label={label}>
      {items.map((item) => {
        const chosen = item.id === value
        return (
          <button
            key={item.id}
            type="button"
            role="radio"
            aria-checked={chosen}
            aria-label={item.marked ? `${item.label}, regolata` : kind === 'dots' ? item.label : undefined}
            tabIndex={chosen ? 0 : -1}
            className="banco-radio"
            ref={(el) => {
              if (el) refs.current.set(item.id, el)
              else refs.current.delete(item.id)
            }}
            onClick={() => onChange(item.id)}
            onKeyDown={onKey}
          >
            {kind === 'dots' ? <span className="banco-radio-swatch" style={{ '--c': item.color } as CSSProperties} /> : item.label}
            {item.marked && <span className="banco-radio-mark" aria-hidden="true" />}
          </button>
        )
      })}
    </div>
  )
}
