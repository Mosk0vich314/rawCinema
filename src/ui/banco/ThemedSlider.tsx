// The one slider every section of the banco uses. It is a native range input (so the keyboard, the screen readers
// and the browser's own drag all work) whose track is a gradient showing what the control does. A double tap, or
// a double click, brings the value back to the one saved with the look. A tap is a pointer that comes up within
// DOUBLE_TAP_PX and DOUBLE_TAP_MS of where and when it went down, so the end of a drag never pairs with a tap.

import { useRef, type CSSProperties, type PointerEvent } from 'react'
import { formatValue, type Control } from '../../domain/banco/controls'
import { trackGradient } from './tracks'
import './banco.css'

const DOUBLE_TAP_MS = 300
const DOUBLE_TAP_PX = 24

interface Props {
  control: Control
  value: number
  /** The value stored with the look: a double tap returns to it, and a different value is shown brighter. */
  saved: number
  /** The band colour or a hue colour, used by the tracks that draw it. */
  accent?: string
  /** Several controls share a label across groups; the group name is added to the accessible name only. */
  group?: string
  disabled?: boolean
  /** The value as text, when the control's own number is not what the user reads (white balance shows kelvin). */
  format?(value: number): string
  onChange(value: number): void
}

function snap(c: Control, raw: number): number {
  const clamped = Math.min(c.max, Math.max(c.min, raw))
  const snapped = c.min + Math.round((clamped - c.min) / c.step) * c.step
  return Number(Math.min(c.max, snapped).toFixed(6))
}

export function ThemedSlider({ control, value, saved, accent, group, disabled, format, onChange }: Props) {
  const down = useRef<{ at: number; x: number; y: number } | null>(null)
  const lastTap = useRef<{ at: number; x: number; y: number } | null>(null)
  const text = format ? format(value) : formatValue(control, value)

  const near = (a: { at: number; x: number; y: number }, at: number, x: number, y: number): boolean =>
    at - a.at <= DOUBLE_TAP_MS && Math.hypot(x - a.x, y - a.y) <= DOUBLE_TAP_PX

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    down.current = { at: performance.now(), x: e.clientX, y: e.clientY }
  }

  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    if (disabled) return
    const now = performance.now()
    const { clientX: x, clientY: y } = e
    const start = down.current
    down.current = null
    if (!start || !near(start, now, x, y)) {
      lastTap.current = null // a drag, not a tap
      return
    }
    const last = lastTap.current
    if (last && near(last, now, x, y)) {
      lastTap.current = null
      onChange(saved)
    } else {
      lastTap.current = { at: now, x, y }
    }
  }

  return (
    <div
      className={`banco-slider${disabled ? ' is-disabled' : ''}`}
      style={{ '--g': trackGradient(control.track, accent) } as CSSProperties}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onDoubleClick={() => {
        if (!disabled) onChange(saved)
      }}
    >
      <span className="banco-slider-name">{control.label}</span>
      <input
        type="range"
        min={control.min}
        max={control.max}
        step={control.step}
        value={value}
        disabled={disabled}
        aria-label={group ? `${group} ${control.label}` : control.label}
        aria-valuetext={text}
        onChange={(e) => onChange(snap(control, Number(e.target.value)))}
      />
      <span className={`banco-slider-value${value !== saved ? ' is-edited' : ''}`}>{text}</span>
    </div>
  )
}
