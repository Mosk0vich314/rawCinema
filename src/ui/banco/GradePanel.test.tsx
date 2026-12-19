import { fireEvent, render, screen, within } from '@testing-library/react'
import { GRADE_ZONES } from '../../domain/banco/controls'
import { draftOf } from '../../domain/banco/draft'
import { GradePanel } from './GradePanel'
import { NOW, lastDraft, lookWith } from './banco.testutil'

function setup(base = lookWith()) {
  const onDraft = vi.fn()
  render(<GradePanel draft={draftOf(base, NOW)} base={base} onDraft={onDraft} />)
  return { onDraft }
}

describe('GradePanel', () => {
  it('offers the four zones as radios, the shadows first', () => {
    setup()
    const radios = within(screen.getByRole('radiogroup', { name: 'Zone del viraggio' })).getAllByRole('radio')
    expect(radios.map((r) => r.textContent)).toEqual(GRADE_ZONES.map((z) => z.label))
    expect(radios[0]).toBeChecked()
  })

  it('changes the split-toning highlight fields when Luci is chosen', () => {
    const { onDraft } = setup()
    fireEvent.click(screen.getByRole('radio', { name: 'Luci' }))
    fireEvent.change(screen.getByRole('slider', { name: 'Luci Tonalità' }), { target: { value: '200' } })
    expect(lastDraft(onDraft).settings.values.SplitToningHighlightHue).toBe(200)
    fireEvent.change(screen.getByRole('slider', { name: 'Luci Saturazione' }), { target: { value: '30' } })
    expect(lastDraft(onDraft).settings.values.SplitToningHighlightSaturation).toBe(30)
    fireEvent.change(screen.getByRole('slider', { name: 'Luci Luminanza' }), { target: { value: '-10' } })
    expect(lastDraft(onDraft).settings.values.ColorGradeHighlightLum).toBe(-10)
  })

  it('edits the other zones through their own keys', () => {
    const { onDraft } = setup()
    fireEvent.change(screen.getByRole('slider', { name: 'Ombre Tonalità' }), { target: { value: '213' } })
    expect(lastDraft(onDraft).settings.values.SplitToningShadowHue).toBe(213)
    fireEvent.click(screen.getByRole('radio', { name: 'Mezzitoni' }))
    fireEvent.change(screen.getByRole('slider', { name: 'Mezzitoni Saturazione' }), { target: { value: '10' } })
    expect(lastDraft(onDraft).settings.values.ColorGradeMidtoneSat).toBe(10)
    fireEvent.click(screen.getByRole('radio', { name: 'Globale' }))
    fireEvent.change(screen.getByRole('slider', { name: 'Globale Luminanza' }), { target: { value: '5' } })
    expect(lastDraft(onDraft).settings.values.ColorGradeGlobalLum).toBe(5)
  })

  it('runs the hue from 0 to 360 and gives the full hue wheel to its track', () => {
    setup()
    const hue = screen.getByRole('slider', { name: 'Ombre Tonalità' })
    expect(hue).toHaveAttribute('min', '0')
    expect(hue).toHaveAttribute('max', '360')
    const track = (hue.closest('.banco-slider') as HTMLElement).style.getPropertyValue('--g')
    expect(track).toContain('#d4443c')
    expect(track).toContain('#c9499c')
  })

  it('draws the saturation and luminance tracks in the chosen hue', () => {
    setup(lookWith({ SplitToningShadowHue: 120 }))
    for (const name of ['Ombre Saturazione', 'Ombre Luminanza']) {
      const track = (screen.getByRole('slider', { name }).closest('.banco-slider') as HTMLElement).style.getPropertyValue('--g')
      expect(track).toContain('hsl(120')
    }
  })

  it('shows Fusione at 50 and Bilanciamento at 0 on a neutral draft, and changes them', () => {
    const { onDraft } = setup()
    const blending = screen.getByRole('slider', { name: 'Fusione' })
    expect(blending).toHaveValue('50')
    expect(blending).toHaveAttribute('aria-valuetext', '50')
    expect(screen.getByRole('slider', { name: 'Bilanciamento' })).toHaveValue('0')
    fireEvent.change(blending, { target: { value: '80' } })
    expect(lastDraft(onDraft).settings.values.ColorGradeBlending).toBe(80)
    fireEvent.change(screen.getByRole('slider', { name: 'Bilanciamento' }), { target: { value: '-20' } })
    expect(lastDraft(onDraft).settings.values.SplitToningBalance).toBe(-20)
  })

  it('keeps Fusione and Bilanciamento on screen when the zone changes', () => {
    setup()
    fireEvent.click(screen.getByRole('radio', { name: 'Globale' }))
    expect(screen.getByRole('slider', { name: 'Fusione' })).toBeInTheDocument()
    expect(screen.getByRole('slider', { name: 'Bilanciamento' })).toBeInTheDocument()
  })
})
