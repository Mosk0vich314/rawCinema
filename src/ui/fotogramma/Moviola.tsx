// The moviola: the fotogramma's own screen, a mode of the sala. MoviolaTopBar is the bar above the photo ("‹ Sala"
// and the title); Moviola draws what is below the photo: the gates of the formats between two perforated edges, the
// position of the cut, the switches, the sizes, the file's size and "Esporta". Everything comes in by props; every
// choice goes out through frame.set.

import { useRef, type KeyboardEvent, type ReactNode, type Ref } from 'react'
import { FRAME_FORMATS, type FrameChoice, type FrameFormat } from '../../domain/frame/frame'
import type { FrameState } from './useFrame'
import './fotogramma.css'

/** The name on each gate, and the width / height of its outline; "Originale" is drawn as the camera's 4:3. */
const GATES: Record<FrameFormat, { label: string; ratio: number }> = {
  original: { label: 'Originale', ratio: 4 / 3 },
  '16:9': { label: '16:9', ratio: 16 / 9 },
  '1.85:1': { label: '1.85', ratio: 1.85 },
  '2.39:1': { label: '2.39', ratio: 2.39 },
  '4:5': { label: '4:5', ratio: 4 / 5 },
  '1:1': { label: '1:1', ratio: 1 },
}
/** The box the outlines fit in, CSS pixels; every outline is centred in a box of this size, so the names align. */
const SHAPE_W = 34
const SHAPE_H = 22

const SIZES: { size: FrameChoice['size']; label: string }[] = [
  { size: 'full', label: 'Piena' },
  { size: 3840, label: '4K' },
  { size: 2048, label: 'Social' },
]

const CAPTION_HINT = "Senza un look non c'è didascalia."

/** The moviola's top bar: back to the sala (its button reached through backRef) and the title. */
export function MoviolaTopBar({ onClose, backRef }: { onClose: () => void; backRef?: Ref<HTMLButtonElement> }) {
  return (
    <header className="moviola-top">
      <button ref={backRef} type="button" aria-label="Torna alla sala" onClick={onClose}>
        ‹ Sala
      </button>
      <h2 className="moviola-title">Fotogramma</h2>
      <span aria-hidden="true" />
    </header>
  )
}

/**
 * A row of radios with one tab stop, moved by the arrow keys, Home and End past the disabled ones; the choice follows
 * the focus.
 */
function useRovingKeys<T>(items: { id: T; disabled?: boolean }[], value: T, onChange: (id: T) => void) {
  const refs = useRef(new Map<T, HTMLButtonElement>())
  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    const enabled = items.filter((item) => !item.disabled)
    const at = enabled.findIndex((item) => item.id === value)
    const n = enabled.length
    const to =
      e.key === 'ArrowRight' || e.key === 'ArrowDown' ? (at + 1) % n
      : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? (at + n - 1) % n
      : e.key === 'Home' ? 0
      : e.key === 'End' ? n - 1
      : -1
    if (to < 0 || n === 0) return
    e.preventDefault()
    onChange(enabled[to].id)
    refs.current.get(enabled[to].id)?.focus()
  }
  const ref = (id: T) => (el: HTMLButtonElement | null) => {
    if (el) refs.current.set(id, el)
    else refs.current.delete(id)
  }
  return { onKeyDown, ref }
}

function Switch({
  label,
  on,
  disabled = false,
  describedBy,
  onChange,
}: {
  label: string
  on: boolean
  disabled?: boolean
  describedBy?: string
  onChange: (on: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-describedby={describedBy}
      disabled={disabled}
      className="moviola-switch"
      onClick={() => onChange(!on)}
    >
      <span>{label}</span>
      <span className="moviola-switch-track" aria-hidden="true" />
    </button>
  )
}

/** While busy (an export runs) every control is disabled: the export takes the choice it started with. */
export function Moviola({
  frame,
  hasCaption,
  busy,
  status,
  onExport,
}: {
  frame: FrameState
  hasCaption: boolean
  busy: boolean
  status: ReactNode
  onExport: () => void
}) {
  const { choice, cutAxis, hasMoreSensor, disabledSizes, fileSize, set } = frame
  // A remembered size this file is too small for gives the full size: show that.
  const shownSize = choice.size !== 'full' && disabledSizes.includes(choice.size) ? 'full' : choice.size
  const sizes = SIZES.map((s) => ({ ...s, id: s.size, disabled: s.size !== 'full' && disabledSizes.includes(s.size) }))
  const gateKeys = useRovingKeys(
    FRAME_FORMATS.map((id) => ({ id })),
    choice.format,
    (format) => set({ format }),
  )
  const sizeKeys = useRovingKeys(sizes, shownSize, (size) => set({ size }))

  return (
    <div className="moviola">
      <div className="moviola-gates" role="radiogroup" aria-label="Formato">
        {FRAME_FORMATS.map((format) => {
          const { label, ratio } = GATES[format]
          const chosen = format === choice.format
          const wide = ratio >= SHAPE_W / SHAPE_H
          return (
            <button
              key={format}
              type="button"
              role="radio"
              aria-checked={chosen}
              tabIndex={chosen ? 0 : -1}
              disabled={busy}
              className="moviola-gate"
              ref={gateKeys.ref(format)}
              onClick={() => set({ format })}
              onKeyDown={gateKeys.onKeyDown}
            >
              <span className="moviola-gate-box" aria-hidden="true" style={{ width: SHAPE_W, height: SHAPE_H }}>
                <span
                  className="moviola-gate-shape"
                  style={{
                    width: wide ? SHAPE_W : Math.round(SHAPE_H * ratio),
                    height: wide ? Math.round(SHAPE_W / ratio) : SHAPE_H,
                  }}
                />
              </span>
              <span className="moviola-gate-name">{label}</span>
            </button>
          )
        })}
      </div>

      <div className="moviola-panel">
        {cutAxis && (
          <label className="moviola-position">
            <span>Posizione del taglio</span>
            <input
              type="range"
              min={-100}
              max={100}
              step={1}
              disabled={busy}
              value={Math.round(choice.offset * 100)}
              onChange={(e) => set({ offset: Number(e.target.value) / 100 })}
            />
          </label>
        )}
        <Switch label="Bande nere" on={choice.bars} disabled={busy} onChange={(bars) => set({ bars })} />
        <Switch
          label="Didascalia"
          on={hasCaption && choice.caption}
          disabled={!hasCaption || busy}
          describedBy={hasCaption ? undefined : 'moviola-caption-hint'}
          onChange={(caption) => set({ caption })}
        />
        {!hasCaption && (
          <p id="moviola-caption-hint" className="moviola-hint">
            {CAPTION_HINT}
          </p>
        )}
        {hasMoreSensor && (
          <Switch
            label="Tutto il sensore"
            on={choice.fullSensor}
            disabled={busy}
            onChange={(fullSensor) => set({ fullSensor })}
          />
        )}
        <div className="moviola-sizes" role="radiogroup" aria-label="Dimensione">
          {sizes.map(({ size, label, disabled }) => {
            const chosen = size === shownSize
            return (
              <button
                key={String(size)}
                type="button"
                role="radio"
                aria-checked={chosen}
                tabIndex={chosen ? 0 : -1}
                disabled={disabled || busy}
                className="moviola-size"
                ref={sizeKeys.ref(size)}
                onClick={() => set({ size })}
                onKeyDown={sizeKeys.onKeyDown}
              >
                {label}
              </button>
            )
          })}
        </div>
        {fileSize && (
          <p className="moviola-file">{`circa ${fileSize.width} × ${fileSize.height}`}</p>
        )}
      </div>

      <div className="moviola-bottom">
        {status}
        <button type="button" className="moviola-export" disabled={busy} onClick={onExport}>
          Esporta
        </button>
      </div>
    </div>
  )
}
