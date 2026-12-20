// The chip naming the stock that sits on top of the look, shown above the card, with the button that takes it off.

import type { CSSProperties } from 'react'
import type { Look } from '../../domain/look/look'
import { familyName, spineColor } from '../../domain/look/shelf'
import './sala.css'

/** The stock on top of the look, named above the card, with the button that takes it off. The spine takes the colour
 *  of the stock's family, like the shelf box and the stock label. */
export function OverChip({ look, onRemove }: { look: Look; onRemove(): void }) {
  return (
    <div className="sala-over" style={{ '--sala-spine': spineColor(familyName(look)) } as CSSProperties}>
      <span className="sala-over-spine" aria-hidden="true" />
      <span className="sala-over-text">sopra: {look.title}</span>
      <button type="button" className="sala-over-remove" aria-label="Togli la pellicola sopra" onClick={onRemove}>
        <span aria-hidden="true">✕</span>
      </button>
    </div>
  )
}
