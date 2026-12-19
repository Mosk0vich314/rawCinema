// The card of the look in the centre of the strip: year, title, credits, description and the notes about how it is
// rendered.

import type { Look } from '../../domain/look/look'
import './sala.css'

/** look null: the title "Originale" and the line "La foto senza alcun look.". Empty fields are left out. notes in a muted line each.
 *  modified: the look has a draft, which the title says with "· modificato". */
export function LookCard({ look, notes, modified = false }: { look: Look | null; notes: string[]; modified?: boolean }) {
  const mark = modified && <em> · modificato</em>
  const credits = look
    ? ([
        ['Fotografia', look.cinematographer],
        ['Regia', look.director],
        ['Profilo base', look.profileName],
      ] as const).filter(([, value]) => value !== '')
    : []
  return (
    <section className="sala-card" aria-label="Scheda del look">
      {look ? (
        <>
          {look.year !== null && <p className="sala-card-year">{look.year}</p>}
          <h2 className="sala-card-title">
            {look.title}
            {mark}
          </h2>
          {credits.length > 0 && (
            <dl className="sala-card-credits">
              {credits.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {look.description !== '' && <p className="sala-card-description">{look.description}</p>}
        </>
      ) : (
        <>
          <h2 className="sala-card-title">
            Originale
            {mark}
          </h2>
          <p className="sala-card-description">La foto senza alcun look.</p>
        </>
      )}
      {notes.map((note, i) => (
        <p key={i} className="sala-card-note">
          {note}
        </p>
      ))}
    </section>
  )
}
