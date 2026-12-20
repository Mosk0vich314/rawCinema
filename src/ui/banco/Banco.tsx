// The banco di sviluppo: the editor's own components. BancoTopBar is the bar above the photo ("‹ Sala", the title,
// "Salva"); Banco draws what is below the photo: the section tabs, the panel of the chosen section and the bottom bar.
// The sala places the two around its photo. The draft comes in by props and every change goes out through onDraft (or
// onWhiteBalance, which belongs to the photo, not to the look).

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { SECTIONS, controlsOf, type Control, type SectionId } from '../../domain/banco/controls'
import { cardDiffers, changedSections, editFlag, isChanged, type Draft } from '../../domain/banco/draft'
import {
  TINT_RANGE,
  TEMPERATURE_RANGE,
  sliderToTemperature,
  temperatureToSlider,
} from '../../domain/dcp/cameraTransform'
import type { Look } from '../../domain/look/look'
import type { WhiteBalance } from '../sala/usePhotoSession'
import { BandsPanel } from './BandsPanel'
import { CurvePanel } from './CurvePanel'
import { FilmPanel, type FilmProfile } from './FilmPanel'
import { GradePanel } from './GradePanel'
import { SliderList } from './SliderList'
import { ThemedSlider } from './ThemedSlider'
import './banco.css'

export interface BancoProps {
  draft: Draft
  /** The saved look the draft started from; null for the frame with no look. */
  base: Look | null
  /** Lines about how the look is rendered (the same notes the sala's card shows). */
  notes: string[]
  /** The white balance chosen for the photo; null: as shot. */
  whiteBalance: WhiteBalance | null
  /** The white balance the camera recorded; null without a camera profile, and then the two sliders are disabled. */
  asShot: WhiteBalance | null
  /** The photo is a developed picture (a JPEG, or a DNG's preview): its white balance is fixed in the file. */
  developed: boolean
  /** The film profiles the user has imported, for the Pellicola section. */
  profiles: FilmProfile[]
  onDraft(next: Draft): void
  onWhiteBalance(wb: WhiteBalance | null): void
  onDiscard(): void
}

/** Whether the draft differs from its saved look in anything, the card text included. */
const draftChanged = (draft: Draft, base: Look | null): boolean => isChanged(draft, base) || cardDiffers(draft, base)

/** The banco's top bar: back to the sala, the look's title marked once anything differs, and "Salva". */
export function BancoTopBar({
  draft,
  base,
  over = null,
  onClose,
  onSave,
}: {
  draft: Draft
  base: Look | null
  /** The title of the stock on top of the look, if there is one: the title then ends with " + <stock>". */
  over?: string | null
  onClose(): void
  onSave(): void
}) {
  return (
    <header className="banco-top">
      <button type="button" onClick={onClose}>
        ‹ Sala
      </button>
      <h2 className="banco-title">
        {draft.card.title || 'Originale'}
        {over !== null && ` + ${over}`}
        {draftChanged(draft, base) && <em> · modificato</em>}
      </h2>
      <button type="button" className="banco-save" onClick={onSave}>
        Salva
      </button>
    </header>
  )
}

const DEFAULT_SECTION: SectionId = 'luce'
/** The section last shown, kept for the session so that coming back lands where the user was. */
let rememberedSection: SectionId = DEFAULT_SECTION

/** For tests: forget the remembered section. */
export function resetRememberedSection(): void {
  rememberedSection = DEFAULT_SECTION
}

const prefersReducedMotion = (): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

// The temperature slider runs along a scale even in mired, so its own number is a position in 0..POSITIONS and the
// text beside it is the kelvin that position stands for.
const POSITIONS = 1000
const toPosition = (kelvin: number): number => Math.round(temperatureToSlider(kelvin) * POSITIONS)

const TEMPERATURE: Control = {
  key: 'WhiteBalanceTemperature', label: 'Temperatura', min: 0, max: POSITIONS, step: 1, neutral: POSITIONS / 2,
  decimals: 0, signed: false, track: 'temperature',
}
const TINT: Control = {
  key: 'WhiteBalanceTint', label: 'Tinta', min: TINT_RANGE[0], max: TINT_RANGE[1], step: 1, neutral: 0,
  decimals: 0, signed: true, track: 'tint',
}

function WhiteBalanceRows({
  whiteBalance,
  asShot,
  developed,
  onWhiteBalance,
}: Pick<BancoProps, 'whiteBalance' | 'asShot' | 'developed' | 'onWhiteBalance'>) {
  const current = whiteBalance ?? asShot
  const currentPosition = current ? toPosition(current.temperature) : TEMPERATURE.neutral
  const asShotPosition = asShot ? toPosition(asShot.temperature) : TEMPERATURE.neutral

  function onTemperature(position: number) {
    if (!current || !asShot) return
    // A double tap brings the slider to the as-shot position: give back the as-shot kelvin itself, not its rounding.
    const kelvin =
      position === asShotPosition ? asShot.temperature : Math.round(sliderToTemperature(position / POSITIONS))
    onWhiteBalance({ temperature: Math.min(TEMPERATURE_RANGE[1], Math.max(TEMPERATURE_RANGE[0], kelvin)), tint: current.tint })
  }

  function kelvinText(position: number): string {
    if (!current) return '\u{2013}'
    // The position the chosen kelvin sits at shows that kelvin, not the rounding of its position.
    return String(position === currentPosition ? Math.round(current.temperature) : Math.round(sliderToTemperature(position / POSITIONS)))
  }

  return (
    <div className="banco-group">
      <h3 className="banco-group-title">Bianco</h3>
      <ThemedSlider
        control={TEMPERATURE}
        value={currentPosition}
        saved={asShotPosition}
        disabled={!asShot}
        format={kelvinText}
        onChange={onTemperature}
      />
      <ThemedSlider
        control={TINT}
        value={current?.tint ?? 0}
        saved={asShot?.tint ?? 0}
        disabled={!asShot}
        onChange={(tint) => current && onWhiteBalance({ temperature: current.temperature, tint })}
      />
      {!asShot && (
        <p className="banco-hint">
          {developed ? 'Il bianco di una foto già sviluppata è deciso nel file' : 'Serve il profilo della fotocamera'}
        </p>
      )}
    </div>
  )
}

type PanelProps = Pick<
  BancoProps,
  'draft' | 'base' | 'profiles' | 'onDraft' | 'whiteBalance' | 'asShot' | 'developed' | 'onWhiteBalance'
>

function Panel({ section, ...p }: PanelProps & { section: SectionId }) {
  const list = { draft: p.draft, base: p.base, onDraft: p.onDraft }
  switch (section) {
    case 'luce':
      return (
        <>
          <WhiteBalanceRows
            whiteBalance={p.whiteBalance}
            asShot={p.asShot}
            developed={p.developed}
            onWhiteBalance={p.onWhiteBalance}
          />
          <SliderList groups={controlsOf('luce')} {...list} />
        </>
      )
    case 'colore': {
      const [general, calibration] = controlsOf('colore')
      const grayscale = p.draft.settings.flags.ConvertToGrayscale ?? false
      return (
        <>
          <SliderList groups={[general]} {...list} />
          <label className="banco-switch">
            <span>Bianco e nero</span>
            <input
              type="checkbox"
              role="switch"
              checked={grayscale}
              onChange={(e) => p.onDraft(editFlag(p.draft, 'ConvertToGrayscale', e.target.checked, new Date().toISOString()))}
            />
          </label>
          <details className="banco-details">
            <summary>{calibration.group}</summary>
            <SliderList groups={[{ group: null, controls: calibration.controls }]} {...list} />
          </details>
        </>
      )
    }
    case 'effetti':
      return <SliderList groups={controlsOf('effetti')} {...list} />
    case 'bande':
      return <BandsPanel {...list} />
    case 'curve':
      return <CurvePanel {...list} />
    case 'viraggio':
      return <GradePanel {...list} />
    case 'pellicola':
      return <FilmPanel draft={p.draft} base={p.base} profiles={p.profiles} onDraft={p.onDraft} />
  }
}

export function Banco({
  draft,
  base,
  notes,
  whiteBalance,
  asShot,
  developed,
  profiles,
  onDraft,
  onWhiteBalance,
  onDiscard,
}: BancoProps) {
  const [section, setSection] = useState<SectionId>(rememberedSection)
  const [confirming, setConfirming] = useState(false)
  const tabRefs = useRef(new Map<SectionId, HTMLButtonElement>())
  const discardRef = useRef<HTMLButtonElement>(null)
  const keepRef = useRef<HTMLButtonElement>(null)
  const wasConfirming = useRef(false)

  // The card text typed in the save sheet is part of the draft too: it counts as a change.
  const changed = draftChanged(draft, base)
  const dots = changedSections(draft, base)
  // Nothing left to undo: the question goes, so that it does not come back by itself with the next edit.
  if (confirming && !changed) setConfirming(false)

  useEffect(() => {
    tabRefs.current.get(section)?.scrollIntoView?.({ inline: 'center', block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }, [section])

  // The question takes the place of the button: put the focus on the safe answer, and back on the button afterwards.
  useEffect(() => {
    if (confirming) keepRef.current?.focus()
    else if (wasConfirming.current) discardRef.current?.focus()
    wasConfirming.current = confirming
  }, [confirming])

  function choose(id: SectionId) {
    rememberedSection = id
    setSection(id)
  }

  function onTabKey(e: KeyboardEvent<HTMLButtonElement>) {
    const at = SECTIONS.findIndex((s) => s.id === section)
    const to =
      e.key === 'ArrowRight' ? (at + 1) % SECTIONS.length
      : e.key === 'ArrowLeft' ? (at + SECTIONS.length - 1) % SECTIONS.length
      : e.key === 'Home' ? 0
      : e.key === 'End' ? SECTIONS.length - 1
      : -1
    if (to < 0) return
    e.preventDefault()
    choose(SECTIONS[to].id)
    tabRefs.current.get(SECTIONS[to].id)?.focus()
  }

  return (
    <div className="banco">
      <div className="banco-tabs" role="tablist" aria-label="Sezioni del banco">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            id={`banco-tab-${s.id}`}
            aria-selected={s.id === section}
            aria-controls="banco-panel"
            tabIndex={s.id === section ? 0 : -1}
            className="banco-tab"
            ref={(el) => {
              if (el) tabRefs.current.set(s.id, el)
              else tabRefs.current.delete(s.id)
            }}
            onClick={() => choose(s.id)}
            onKeyDown={onTabKey}
          >
            {s.label}
            {dots.has(s.id) && <span className="banco-dot" role="img" aria-label="modificato" />}
          </button>
        ))}
      </div>

      <div className="banco-panel" role="tabpanel" id="banco-panel" aria-labelledby={`banco-tab-${section}`}>
        <Panel
          section={section}
          draft={draft}
          base={base}
          profiles={profiles}
          onDraft={onDraft}
          whiteBalance={whiteBalance}
          asShot={asShot}
          developed={developed}
          onWhiteBalance={onWhiteBalance}
        />
      </div>

      {notes.map((note, i) => (
        <p key={i} className="banco-note">
          {note}
        </p>
      ))}

      <div className="banco-bottom">
        {confirming ? (
          <div className="banco-confirm" role="group" aria-label="Conferma">
            <span>Annullare tutte le modifiche a questo look?</span>
            <button
              type="button"
              onClick={() => {
                setConfirming(false)
                onDiscard()
              }}
            >
              Annulla tutto
            </button>
            <button type="button" ref={keepRef} onClick={() => setConfirming(false)}>
              Tieni
            </button>
          </div>
        ) : (
          <>
            <button type="button" ref={discardRef} disabled={!changed} onClick={() => setConfirming(true)}>
              Annulla tutto
            </button>
            <span className="banco-bottom-hint">tieni premuto: prima / dopo</span>
          </>
        )}
      </div>
    </div>
  )
}
