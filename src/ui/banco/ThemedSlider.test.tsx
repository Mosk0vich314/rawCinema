import { readFileSync } from 'node:fs'
import { fireEvent, render, screen } from '@testing-library/react'
import type { Control } from '../../domain/banco/controls'
import { ThemedSlider } from './ThemedSlider'

// Vitest does not process stylesheets, so the rules are checked in the source text (it runs from the repository root).
const bancoCss = readFileSync('src/ui/banco/banco.css', 'utf8')

// jsdom has no PointerEvent, and without one a fired pointerUp carries no coordinates.
if (typeof window.PointerEvent === 'undefined') {
  class PointerEventShim extends MouseEvent {}
  Object.defineProperty(window, 'PointerEvent', { value: PointerEventShim, configurable: true })
}

const luci: Control = {
  key: 'Highlights2012', label: 'Luci', min: -100, max: 100, step: 1, neutral: 0, decimals: 0, signed: true, track: 'highlights',
}
const exposure: Control = {
  key: 'Exposure2012', label: 'Esposizione', min: -5, max: 5, step: 0.05, neutral: 0, decimals: 2, signed: true, track: 'light',
}

describe('ThemedSlider', () => {
  it('shows the label and the formatted value, and names the range input after the label', () => {
    render(<ThemedSlider control={luci} value={-24} saved={-24} onChange={() => {}} />)
    expect(screen.getByText('Luci')).toBeInTheDocument()
    expect(screen.getByText('\u{2212}24')).toBeInTheDocument()
    const input = screen.getByRole('slider', { name: 'Luci' })
    expect(input).toHaveAttribute('aria-valuetext', '\u{2212}24')
    expect(input).toHaveAttribute('min', '-100')
    expect(input).toHaveAttribute('max', '100')
    expect(input).toHaveAttribute('step', '1')
  })

  it('adds the group name to the accessible name only', () => {
    render(<ThemedSlider control={luci} group="Tono" value={0} saved={0} onChange={() => {}} />)
    expect(screen.getByRole('slider', { name: 'Tono Luci' })).toBeInTheDocument()
    expect(screen.getByText('Luci')).toBeInTheDocument()
    expect(screen.queryByText('Tono Luci')).toBeNull()
  })

  it('passes the track gradient to the row as a CSS variable, using the accent', () => {
    const bs: Control = { ...luci, key: 'SaturationAdjustmentRed', label: 'Saturazione', track: 'bandSaturation' }
    const { container } = render(<ThemedSlider control={bs} accent="#d4443c" value={0} saved={0} onChange={() => {}} />)
    const row = container.firstElementChild as HTMLElement
    expect(row.style.getPropertyValue('--g')).toContain('#d4443c')
  })

  it('calls onChange with a number snapped to the step', () => {
    const onChange = vi.fn()
    render(<ThemedSlider control={exposure} value={0} saved={0} onChange={onChange} />)
    fireEvent.change(screen.getByRole('slider'), { target: { value: '0.33' } })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(0.35)
    expect(typeof onChange.mock.calls[0][0]).toBe('number')
  })

  it('is a focusable native range input, so the arrow keys work as the browser provides', () => {
    render(<ThemedSlider control={luci} value={10} saved={10} onChange={() => {}} />)
    const input = screen.getByRole('slider')
    input.focus()
    expect(input).toHaveFocus()
    // jsdom does not move a range input on keys, so only the focusability that the native behaviour needs is checked.
    expect(input).not.toHaveAttribute('tabindex', '-1')
  })

  it('returns to the saved value on a double click', () => {
    const onChange = vi.fn()
    render(<ThemedSlider control={luci} value={30} saved={-5} onChange={onChange} />)
    fireEvent.doubleClick(screen.getByRole('slider'))
    expect(onChange).toHaveBeenCalledWith(-5)
  })

  it('returns to the saved value on two quick taps close together, but not on slow or distant ones', () => {
    const onChange = vi.fn()
    let now = 1000
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => now)
    const { container } = render(<ThemedSlider control={luci} value={30} saved={-5} onChange={onChange} />)
    const row = container.firstElementChild as HTMLElement
    const tap = (x: number, at: number) => {
      now = at - 50
      fireEvent.pointerDown(row, { clientX: x, clientY: 10 })
      now = at
      fireEvent.pointerUp(row, { clientX: x, clientY: 10 })
    }
    tap(100, 1000)
    tap(300, 1100) // too far from the first tap
    expect(onChange).not.toHaveBeenCalled()
    tap(305, 1500) // close to the previous one but too late
    expect(onChange).not.toHaveBeenCalled()
    tap(310, 1650) // within 300 ms and 24 px of the previous tap
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith(-5)
    tap(310, 1700) // a third tap starts a new pair
    expect(onChange).toHaveBeenCalledTimes(1)
    spy.mockRestore()
  })

  it('does not count the end of a drag as the first tap of a double tap', () => {
    const onChange = vi.fn()
    let now = 1000
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => now)
    const { container } = render(<ThemedSlider control={luci} value={30} saved={-5} onChange={onChange} />)
    const row = container.firstElementChild as HTMLElement
    const pointer = (type: 'pointerDown' | 'pointerUp', x: number, at: number) => {
      now = at
      fireEvent[type](row, { clientX: x, clientY: 10 })
    }
    // A slow drag that ends where the next tap lands, then a tap right after it.
    pointer('pointerDown', 100, 1000)
    pointer('pointerUp', 200, 1500)
    pointer('pointerDown', 200, 1600)
    pointer('pointerUp', 200, 1650)
    expect(onChange).not.toHaveBeenCalled()
    // A short, quick drag is not a tap either.
    pointer('pointerDown', 150, 2000)
    pointer('pointerUp', 200, 2050)
    pointer('pointerDown', 200, 2100)
    pointer('pointerUp', 200, 2150)
    expect(onChange).not.toHaveBeenCalled()
    // A second tap after a real one still counts.
    pointer('pointerDown', 200, 2200)
    pointer('pointerUp', 200, 2250)
    expect(onChange).toHaveBeenCalledWith(-5)
    spy.mockRestore()
  })

  it('shows a value different from the saved one in the bright colour', () => {
    const { rerender } = render(<ThemedSlider control={luci} value={0} saved={0} onChange={() => {}} />)
    expect(screen.getByText('0')).not.toHaveClass('is-edited')
    rerender(<ThemedSlider control={luci} value={12} saved={0} onChange={() => {}} />)
    expect(screen.getByText('+12')).toHaveClass('is-edited')
    expect(bancoCss).toMatch(/\.banco-slider-value\.is-edited\s*\{[^}]*var\(--sala-text\)/)
  })

  it('disables the input', () => {
    const onChange = vi.fn()
    render(<ThemedSlider control={luci} value={30} saved={-5} disabled onChange={onChange} />)
    expect(screen.getByRole('slider')).toBeDisabled()
    fireEvent.doubleClick(screen.getByRole('slider'))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('lets a vertical drag scroll the list: the row is styled touch-action: pan-y in banco.css', () => {
    const { container } = render(<ThemedSlider control={luci} value={0} saved={0} onChange={() => {}} />)
    const row = container.firstElementChild as HTMLElement
    expect(row.className).toContain('banco-slider')
    const rule = new RegExp(`\\.${row.classList[0]}\\s*\\{[^}]*touch-action:\\s*pan-y`)
    expect(bancoCss).toMatch(rule)
  })
})
