// The label of the film stock on the photo: the box label of a stock picked on the shelf, shown in the card's place.

import type { CSSProperties } from 'react'
import type { Look } from '../../domain/look/look'
import { familyName, spineColor } from '../../domain/look/shelf'
import './sala.css'

/** The stock's title, its family on a muted line, the base profile and the description when they are not empty, then
 *  the notes about how it is rendered. modified: the stock has a draft, which the title says with "· modificato". */
export function StockLabel({ look, notes, modified = false }: { look: Look; notes: string[]; modified?: boolean }) {
  const family = familyName(look)
  return (
    <section
      className="sala-label"
      aria-label="Etichetta della pellicola"
      style={{ '--sala-spine': spineColor(family) } as CSSProperties}
    >
      <span className="sala-label-spine" aria-hidden="true" />
      <div className="sala-label-text">
        <h2 className="sala-label-title">
          {look.title}
          {modified && <em> · modificato</em>}
        </h2>
        <p className="sala-label-family">{family}</p>
        {look.profileName !== '' && <p className="sala-label-profile">Profilo: {look.profileName}</p>}
        {look.description !== '' && <p className="sala-card-description">{look.description}</p>}
        {notes.map((note, i) => (
          <p key={i} className="sala-card-note">
            {note}
          </p>
        ))}
      </div>
    </section>
  )
}
