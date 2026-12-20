// The sheet that saves a look: the card text to fill in and the ways to keep the draft (a new look, an update of the
// base, going back to the imported record, deleting a look of the user's). It rises from the bottom like the reel
// sheet (../sala/ReelSheet.tsx); the sala opens it and carries out the action it reports. The card text belongs to the
// draft: every change goes out through onCard, so that closing the sheet without saving keeps what was typed.

import { useEffect, useRef, useState } from 'react'
import { cardDiffers, isChanged, type Draft } from '../../domain/banco/draft'
import type { Look } from '../../domain/look/look'
import '../sala/sala.css'
import './banco.css'

type Card = Draft['card']

export type SaveAction =
  | { kind: 'new'; card: Card }
  | { kind: 'update'; card: Card }
  | { kind: 'restore' }
  | { kind: 'delete' }

const YEAR_MIN = 1888
const YEAR_MAX = 2100

/** The year typed, null when empty, or undefined when it is not a whole year in range. */
function parseYear(text: string): number | null | undefined {
  const t = text.trim()
  if (t === '') return null
  if (!/^\d{4}$/.test(t)) return undefined
  const year = Number(t)
  return year >= YEAR_MIN && year <= YEAR_MAX ? year : undefined
}

type Question = 'restore' | 'delete' | null

export function SaveSheet(props: {
  draft: Draft
  base: Look | null
  onAction(a: SaveAction): void
  /** The card as typed, trimmed; a year that is not valid yet keeps the draft's year. */
  onCard(card: Card): void
  onClose(): void
  /** The title of the stock on top of the look, if there is one: the sheet then says it is not saved. */
  over?: string | null
}) {
  const { draft, base, onAction, onCard, onClose, over = null } = props
  const [title, setTitle] = useState(draft.card.title)
  const [year, setYear] = useState(draft.card.year === null ? '' : String(draft.card.year))
  const [cinematographer, setCinematographer] = useState(draft.card.cinematographer)
  const [director, setDirector] = useState(draft.card.director)
  const [description, setDescription] = useState(draft.card.description)
  const [question, setQuestion] = useState<Question>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const keepRef = useRef<HTMLButtonElement>(null)
  const restoreRef = useRef<HTMLButtonElement>(null)
  const deleteRef = useRef<HTMLButtonElement>(null)
  const asked = useRef<Question>(null)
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
    titleRef.current?.focus()
  }, [])

  // The question takes the place of the button: the focus goes to the safe answer, and back to the button after it.
  useEffect(() => {
    if (question) keepRef.current?.focus()
    else if (asked.current === 'restore') restoreRef.current?.focus()
    else if (asked.current === 'delete') deleteRef.current?.focus()
    asked.current = question
  }, [question])

  const parsedYear = parseYear(year)
  const yearInvalid = parsedYear === undefined
  const canSave = title.trim() !== '' && !yearInvalid
  const card = (): Card => ({
    title: title.trim(),
    year: parsedYear ?? null,
    cinematographer: cinematographer.trim(),
    director: director.trim(),
    description: description.trim(),
  })

  /** The fields with one of them replaced, reported to the draft. */
  function change(field: 'title' | 'year' | 'cinematographer' | 'director' | 'description', text: string) {
    const fields = { title, year, cinematographer, director, description, [field]: text }
    const typedYear = parseYear(fields.year)
    onCard({
      title: fields.title.trim(),
      year: typedYear === undefined ? draft.card.year : typedYear,
      cinematographer: fields.cinematographer.trim(),
      director: fields.director.trim(),
      description: fields.description.trim(),
    })
  }

  const canRestore = Boolean(base?.importedOriginal)
  const unsaved = isChanged(draft, base) || cardDiffers(draft, base)
  const canDelete = base?.origin === 'created'

  return (
    <div className="sala-sheet-backdrop" data-testid="banco-save-backdrop" onClick={onClose}>
      <div
        className="sala-sheet banco-save-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Salva il look"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 className="sala-sheet-title">Salva il look</h2>
        <div className="banco-save-body">
          {over !== null && <p className="banco-save-note">La pellicola sopra non viene salvata nel look.</p>}
          <label className="banco-field">
            <span>Titolo</span>
            <input
              ref={titleRef}
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value)
                change('title', e.target.value)
              }}
            />
          </label>
          <label className="banco-field">
            <span>Anno</span>
            <input
              type="text"
              inputMode="numeric"
              value={year}
              aria-invalid={yearInvalid}
              aria-describedby={yearInvalid ? 'banco-year-error' : undefined}
              onChange={(e) => {
                setYear(e.target.value)
                change('year', e.target.value)
              }}
            />
          </label>
          {yearInvalid && (
            <p id="banco-year-error" className="banco-field-error">
              Anno non valido
            </p>
          )}
          <label className="banco-field">
            <span>Fotografia</span>
            <input
              type="text"
              value={cinematographer}
              onChange={(e) => {
                setCinematographer(e.target.value)
                change('cinematographer', e.target.value)
              }}
            />
          </label>
          <label className="banco-field">
            <span>Regia</span>
            <input
              type="text"
              value={director}
              onChange={(e) => {
                setDirector(e.target.value)
                change('director', e.target.value)
              }}
            />
          </label>
          <label className="banco-field">
            <span>Note</span>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => {
                setDescription(e.target.value)
                change('description', e.target.value)
              }}
            />
          </label>

          <button type="button" className="banco-save-primary" disabled={!canSave} onClick={() => onAction({ kind: 'new', card: card() })}>
            Salva come nuovo look
          </button>
          {base && (
            <button type="button" className="banco-save-secondary" disabled={!canSave} onClick={() => onAction({ kind: 'update', card: card() })}>
              Aggiorna «{base.title}»
            </button>
          )}

          {question ? (
            <div className="banco-save-confirm" role="group" aria-label="Conferma">
              <span>
                {question === 'delete'
                  ? 'Eliminare questo look?'
                  : unsaved
                    ? "Tornare al look com'era all'importazione? Le modifiche non salvate si perdono."
                    : "Tornare al look com'era all'importazione?"}
              </span>
              <button type="button" onClick={() => onAction({ kind: question })}>
                {question === 'restore' ? 'Ripristina' : 'Elimina'}
              </button>
              <button type="button" ref={keepRef} onClick={() => setQuestion(null)}>
                Tieni
              </button>
            </div>
          ) : (
            <>
              {canRestore && (
                <button type="button" className="banco-save-secondary" ref={restoreRef} onClick={() => setQuestion('restore')}>
                  Ripristina l'originale
                </button>
              )}
              {canDelete && (
                <button type="button" className="banco-save-danger" ref={deleteRef} onClick={() => setQuestion('delete')}>
                  Elimina questo look
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
