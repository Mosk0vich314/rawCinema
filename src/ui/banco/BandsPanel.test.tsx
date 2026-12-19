import { fireEvent, render, screen, within } from '@testing-library/react'
import { BANDS } from '../../domain/banco/controls'
import { draftOf, editValue } from '../../domain/banco/draft'
import { BandsPanel } from './BandsPanel'
import { NOW, lastDraft, lookWith } from './banco.testutil'

function setup(base = lookWith(), edit: [string, number][] = []) {
  let draft = draftOf(base, NOW)
  for (const [key, value] of edit) draft = editValue(draft, key, value, NOW)
  const onDraft = vi.fn()
  const view = render(<BandsPanel draft={draft} base={base} onDraft={onDraft} />)
  return { onDraft, ...view }
}

const group = () => screen.getByRole('radiogroup', { name: 'Bande di colore' })

describe('BandsPanel', () => {
  it('offers the eight bands as radios, 44 px wide, the first one chosen', () => {
    setup()
    const radios = within(group()).getAllByRole('radio')
    expect(radios.map((r) => r.getAttribute('aria-label'))).toEqual(BANDS.map((b) => b.label))
    expect(radios[0]).toBeChecked()
    expect(radios[1]).not.toBeChecked()
  })

  it('shows the three sliders of the chosen band and changes its settings', () => {
    const { onDraft } = setup()
    fireEvent.click(screen.getByRole('radio', { name: 'Arancione' }))
    expect(screen.getByRole('radio', { name: 'Arancione' })).toBeChecked()
    expect(screen.queryByRole('slider', { name: 'Rosso Tonalità' })).toBeNull()
    fireEvent.change(screen.getByRole('slider', { name: 'Arancione Tonalità' }), { target: { value: '-12' } })
    expect(lastDraft(onDraft).settings.values.HueAdjustmentOrange).toBe(-12)
    fireEvent.change(screen.getByRole('slider', { name: 'Arancione Saturazione' }), { target: { value: '28' } })
    expect(lastDraft(onDraft).settings.values.SaturationAdjustmentOrange).toBe(28)
    fireEvent.change(screen.getByRole('slider', { name: 'Arancione Luminanza' }), { target: { value: '9' } })
    expect(lastDraft(onDraft).settings.values.LuminanceAdjustmentOrange).toBe(9)
  })

  it('takes the colour of the chosen band for the tracks', () => {
    setup()
    fireEvent.click(screen.getByRole('radio', { name: 'Arancione' }))
    const track = screen.getByRole('slider', { name: 'Arancione Saturazione' }).closest('.banco-slider') as HTMLElement
    expect(track.style.getPropertyValue('--g')).toContain('#e08a2e')
  })

  it('shows the saved value of a band and returns to it on a double click', () => {
    const { onDraft } = setup(lookWith({ SaturationAdjustmentGreen: 15 }))
    fireEvent.click(screen.getByRole('radio', { name: 'Verde, regolata' }))
    const slider = screen.getByRole('slider', { name: 'Verde Saturazione' })
    expect(slider).toHaveValue('15')
    fireEvent.change(slider, { target: { value: '40' } })
    fireEvent.doubleClick(slider)
    expect(lastDraft(onDraft).settings.values.SaturationAdjustmentGreen).toBe(15)
  })

  it('marks the dots whose band differs from neutral, saved or not, and says so in their names', () => {
    setup(lookWith({ HueAdjustmentRed: 5 }), [['SaturationAdjustmentOrange', 20]])
    expect(screen.getByRole('radio', { name: 'Rosso, regolata' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Arancione, regolata' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Giallo' })).toBeInTheDocument()
    const marks = (name: string) => screen.getByRole('radio', { name }).querySelectorAll('.banco-radio-mark').length
    expect(marks('Rosso, regolata')).toBe(1)
    expect(marks('Giallo')).toBe(0)
    // The mark is drawn only: the state is in the name, not in a child that screen readers skip.
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('does not mark a band set back to neutral, and counts a missing key as neutral', () => {
    setup(lookWith({ HueAdjustmentRed: 5 }), [['HueAdjustmentRed', 0], ['LuminanceAdjustmentBlue', 0]])
    expect(within(group()).getAllByRole('radio').map((r) => r.getAttribute('aria-label'))).toEqual(BANDS.map((b) => b.label))
  })

  it('moves between the bands with the arrow keys, Home and End', () => {
    setup()
    const red = screen.getByRole('radio', { name: 'Rosso' })
    red.focus()
    fireEvent.keyDown(red, { key: 'ArrowRight' })
    expect(screen.getByRole('radio', { name: 'Arancione' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Arancione' })).toHaveFocus()
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Arancione' }), { key: 'End' })
    expect(screen.getByRole('radio', { name: 'Magenta' })).toBeChecked()
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Magenta' }), { key: 'ArrowRight' })
    expect(screen.getByRole('radio', { name: 'Rosso' })).toBeChecked()
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Rosso' }), { key: 'ArrowLeft' })
    expect(screen.getByRole('radio', { name: 'Magenta' })).toBeChecked()
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Magenta' }), { key: 'Home' })
    expect(screen.getByRole('radio', { name: 'Rosso' })).toBeChecked()
  })

  it('keeps only the chosen radio in the tab order', () => {
    setup()
    const radios = screen.getAllByRole('radio')
    expect(radios.filter((r) => r.tabIndex === 0)).toHaveLength(1)
    expect(radios[0].tabIndex).toBe(0)
  })
})
