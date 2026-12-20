import { fireEvent, render, screen, within } from '@testing-library/react'
import { SECTIONS } from '../../domain/banco/controls'
import { draftOf, editValue, type Draft } from '../../domain/banco/draft'
import { TEMPERATURE_RANGE } from '../../domain/dcp/cameraTransform'
import type { Look } from '../../domain/look/look'
import { Banco, BancoTopBar, resetRememberedSection, type BancoProps } from './Banco'

const NOW = '2026-12-19T00:00:00.000Z'

function look(fields: Partial<Look> = {}): Look {
  return {
    id: 'a',
    origin: 'imported',
    modifiedInApp: false,
    title: 'Titolo di prova',
    year: 1990,
    cinematographer: 'Operatore Inventato',
    director: 'Regista Inventato',
    description: 'Note di prova.',
    profileUuid: 'p',
    profileName: 'Pellicola Tre',
    profileAmount: 1,
    settings: { values: { Highlights2012: -24 }, flags: {}, curves: {} },
    importedAt: NOW,
    updatedAt: NOW,
    ...fields,
  }
}

const base = look()
const asShot = { temperature: 5850, tint: 12 }

/** The banco with its top bar, as the sala places them (the photo between them is the sala's). */
type Props = BancoProps & { onSave(): void; onClose(): void }

function Both(p: Props) {
  return (
    <>
      <BancoTopBar draft={p.draft} base={p.base} onClose={p.onClose} onSave={p.onSave} />
      <Banco {...p} />
    </>
  )
}

function setup(over: Partial<Props> = {}) {
  const props: Props = {
    draft: draftOf(base, NOW),
    base,
    notes: [],
    whiteBalance: null,
    asShot,
    developed: false,
    profiles: [{ uuid: 'p', name: 'Pellicola Tre', group: 'Negativi' }],
    onDraft: vi.fn(),
    onWhiteBalance: vi.fn(),
    onSave: vi.fn(),
    onDiscard: vi.fn(),
    onClose: vi.fn(),
    ...over,
  }
  const view = render(<Both {...props} />)
  return { props, ...view, rerender: (next: Partial<Props> = {}) => view.rerender(<Both {...props} {...next} />) }
}

function changed(): Draft {
  return editValue(draftOf(base, NOW), 'Exposure2012', 1, NOW)
}

beforeEach(() => {
  resetRememberedSection()
})

describe('Banco', () => {
  it('lists the seven sections in the spec order and starts on Luce', () => {
    setup()
    const tabs = within(screen.getByRole('tablist')).getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual(SECTIONS.map((s) => s.label))
    expect(screen.getByRole('tab', { name: 'Luce' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Colore' })).toHaveAttribute('aria-selected', 'false')
    expect(screen.getByRole('tabpanel')).toBeInTheDocument()
  })

  it('shows the title, marks a changed draft and calls the top bar actions', () => {
    const { props } = setup()
    expect(screen.getByRole('heading', { name: 'Titolo di prova' })).toBeInTheDocument()
    expect(screen.queryByText('· modificato')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '‹ Sala' }))
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    expect(props.onClose).toHaveBeenCalledTimes(1)
    expect(props.onSave).toHaveBeenCalledTimes(1)
  })

  it('adds " + <stock>" to the title while a stock is on top', () => {
    const draft = draftOf(base, NOW)
    const named = { ...draft, card: { ...draft.card, title: 'Notte' } }
    const bar = (over?: string | null) => (
      <BancoTopBar draft={named} base={base} over={over} onClose={vi.fn()} onSave={vi.fn()} />
    )
    const { rerender } = render(bar())
    expect(screen.getByRole('heading', { level: 2 }).textContent).not.toContain(' + ')
    rerender(bar('Aurora 200'))
    const heading = screen.getByRole('heading', { level: 2 })
    expect(heading.textContent?.startsWith('Notte')).toBe(true)
    expect(heading.textContent).toContain(' + Aurora 200')
  })

  it('names the frame with no look "Originale"', () => {
    setup({ draft: draftOf(null, NOW), base: null })
    expect(screen.getByRole('heading', { name: 'Originale' })).toBeInTheDocument()
  })

  it('reports a moved slider through onDraft, and the changed draft shows in the header and on the Luce tab', () => {
    const { props, rerender } = setup()
    fireEvent.change(screen.getByRole('slider', { name: 'Tono Esposizione' }), { target: { value: '1' } })
    expect(props.onDraft).toHaveBeenCalledTimes(1)
    const next = (props.onDraft as ReturnType<typeof vi.fn>).mock.calls[0][0] as Draft
    expect(next.settings.values.Exposure2012).toBe(1)
    expect(next.settings.values.Highlights2012).toBe(-24)
    rerender({ draft: next })
    expect(screen.getByText('· modificato')).toBeInTheDocument()
    expect(within(screen.getByRole('tab', { name: /Luce/ })).getByRole('img', { name: 'modificato' })).toBeInTheDocument()
    expect(within(screen.getByRole('tab', { name: 'Colore' })).queryByRole('img')).toBeNull()
  })

  it('shows the saved value on the slider and returns to it on a double click', () => {
    const { props } = setup()
    const slider = screen.getByRole('slider', { name: 'Tono Luci' })
    expect(slider).toHaveValue('-24')
    fireEvent.change(slider, { target: { value: '10' } })
    ;(props.onDraft as ReturnType<typeof vi.fn>).mockClear()
    fireEvent.doubleClick(slider)
    const next = (props.onDraft as ReturnType<typeof vi.fn>).mock.calls[0][0] as Draft
    expect(next.settings.values.Highlights2012).toBe(-24)
  })

  it('disables "Annulla tutto" until something changed, then asks before calling onDiscard', () => {
    const { props, rerender } = setup()
    expect(screen.getByRole('button', { name: 'Annulla tutto' })).toBeDisabled()
    rerender({ draft: changed() })
    const first = screen.getByRole('button', { name: 'Annulla tutto' })
    expect(first).toBeEnabled()
    fireEvent.click(first)
    expect(screen.getByText('Annullare tutte le modifiche a questo look?')).toBeInTheDocument()
    expect(props.onDiscard).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Tieni' }))
    expect(props.onDiscard).not.toHaveBeenCalled()
    expect(screen.queryByText('Annullare tutte le modifiche a questo look?')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Annulla tutto' }))
    fireEvent.click(screen.getByRole('button', { name: 'Annulla tutto' }))
    expect(props.onDiscard).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Annullare tutte le modifiche a questo look?')).toBeNull()
  })

  it('counts a changed card text as a change: "· modificato" and "Annulla tutto"', () => {
    const draft = draftOf(base, NOW)
    setup({ draft: { ...draft, card: { ...draft.card, description: 'Altre note' } } })
    expect(screen.getByText('· modificato')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Annulla tutto' })).toBeEnabled()
  })

  it('drops the question when the draft stops being changed, so that it does not come back by itself', () => {
    const { rerender } = setup({ draft: changed() })
    fireEvent.click(screen.getByRole('button', { name: 'Annulla tutto' }))
    expect(screen.getByText('Annullare tutte le modifiche a questo look?')).toBeInTheDocument()
    rerender({ draft: draftOf(base, NOW) })
    expect(screen.queryByText('Annullare tutte le modifiche a questo look?')).toBeNull()
    rerender({ draft: changed() })
    expect(screen.queryByText('Annullare tutte le modifiche a questo look?')).toBeNull()
    expect(screen.getByRole('button', { name: 'Annulla tutto' })).toBeEnabled()
  })

  it('shows the before/after hint', () => {
    setup()
    expect(screen.getByText('tieni premuto: prima / dopo')).toBeInTheDocument()
  })

  it('shows the notes', () => {
    setup({ notes: ['Senza profilo della fotocamera', 'Pellicola non importata'] })
    expect(screen.getByText('Senza profilo della fotocamera')).toBeInTheDocument()
    expect(screen.getByText('Pellicola non importata')).toBeInTheDocument()
  })

  describe('white balance', () => {
    it('disables Temperatura and Tinta and says why when there is no as-shot white balance', () => {
      setup({ asShot: null })
      expect(screen.getByRole('slider', { name: 'Temperatura' })).toBeDisabled()
      expect(screen.getByRole('slider', { name: 'Tinta' })).toBeDisabled()
      expect(screen.getByText('Serve il profilo della fotocamera')).toBeInTheDocument()
    })

    it('says the white of a developed photo is decided in the file, not that a camera profile is missing', () => {
      setup({ asShot: null, developed: true })
      expect(screen.getByRole('slider', { name: 'Temperatura' })).toBeDisabled()
      expect(screen.getByRole('slider', { name: 'Tinta' })).toBeDisabled()
      expect(screen.getByText('Il bianco di una foto già sviluppata è deciso nel file')).toBeInTheDocument()
      expect(screen.queryByText('Serve il profilo della fotocamera')).toBeNull()
    })

    it('shows the as-shot kelvin and tint, and no complaint', () => {
      setup()
      expect(screen.getByText('5850')).toBeInTheDocument()
      expect(screen.getByText('+12')).toBeInTheDocument()
      expect(screen.getByRole('slider', { name: 'Temperatura' })).toHaveAttribute('aria-valuetext', '5850')
      expect(screen.queryByText('Serve il profilo della fotocamera')).toBeNull()
    })

    it('shows the chosen white balance instead of the as-shot one', () => {
      setup({ whiteBalance: { temperature: 4300, tint: -20 } })
      expect(screen.getByText('4300')).toBeInTheDocument()
      expect(screen.getByText('\u{2212}20')).toBeInTheDocument()
    })

    it('reports a Temperatura change as kelvin inside the range, keeping the tint', () => {
      const { props } = setup({ whiteBalance: { temperature: 4300, tint: -20 } })
      fireEvent.change(screen.getByRole('slider', { name: 'Temperatura' }), { target: { value: '700' } })
      expect(props.onWhiteBalance).toHaveBeenCalledTimes(1)
      const wb = (props.onWhiteBalance as ReturnType<typeof vi.fn>).mock.calls[0][0]
      expect(wb.temperature).toBeGreaterThanOrEqual(TEMPERATURE_RANGE[0])
      expect(wb.temperature).toBeLessThanOrEqual(TEMPERATURE_RANGE[1])
      expect(wb.temperature).not.toBe(4300)
      expect(wb.tint).toBe(-20)
    })

    it('puts the slider ends on the ends of the temperature range', () => {
      const { props } = setup()
      const slider = screen.getByRole('slider', { name: 'Temperatura' })
      fireEvent.change(slider, { target: { value: slider.getAttribute('min')! } })
      fireEvent.change(slider, { target: { value: slider.getAttribute('max')! } })
      const [low, high] = (props.onWhiteBalance as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0].temperature)
      expect(low).toBe(TEMPERATURE_RANGE[0])
      expect(high).toBe(TEMPERATURE_RANGE[1])
    })

    it('reports a Tinta change keeping the temperature', () => {
      const { props } = setup({ whiteBalance: { temperature: 4300, tint: -20 } })
      fireEvent.change(screen.getByRole('slider', { name: 'Tinta' }), { target: { value: '35' } })
      expect(props.onWhiteBalance).toHaveBeenCalledWith({ temperature: 4300, tint: 35 })
    })

    it('returns to the as-shot values on a double click, exactly', () => {
      const { props } = setup({ whiteBalance: { temperature: 4300, tint: -20 } })
      fireEvent.doubleClick(screen.getByRole('slider', { name: 'Tinta' }))
      expect(props.onWhiteBalance).toHaveBeenLastCalledWith({ temperature: 4300, tint: asShot.tint })
      fireEvent.doubleClick(screen.getByRole('slider', { name: 'Temperatura' }))
      expect(props.onWhiteBalance).toHaveBeenLastCalledWith({ temperature: asShot.temperature, tint: -20 })
    })
  })

  describe('Colore', () => {
    function openColore() {
      const view = setup()
      fireEvent.click(screen.getByRole('tab', { name: 'Colore' }))
      return view
    }

    it('shows Vividezza and Saturazione', () => {
      const { props } = openColore()
      fireEvent.change(screen.getByRole('slider', { name: 'Vividezza' }), { target: { value: '30' } })
      const next = (props.onDraft as ReturnType<typeof vi.fn>).mock.calls[0][0] as Draft
      expect(next.settings.values.Vibrance).toBe(30)
      expect(screen.getByRole('slider', { name: 'Saturazione' })).toBeInTheDocument()
    })

    it('sets the Bianco e nero flag with the switch', () => {
      const { props, rerender } = openColore()
      const toggle = screen.getByRole('switch', { name: 'Bianco e nero' })
      expect(toggle).not.toBeChecked()
      fireEvent.click(toggle)
      const next = (props.onDraft as ReturnType<typeof vi.fn>).mock.calls[0][0] as Draft
      expect(next.settings.flags.ConvertToGrayscale).toBe(true)
      rerender({ draft: next })
      expect(screen.getByRole('switch', { name: 'Bianco e nero' })).toBeChecked()
      expect(within(screen.getByRole('tab', { name: /Colore/ })).getByRole('img', { name: 'modificato' })).toBeInTheDocument()
    })

    it('keeps the calibration closed until opened', () => {
      const { props } = openColore()
      const details = screen.getByText('Calibrazione').closest('details')!
      expect(details).not.toHaveAttribute('open')
      details.open = true
      fireEvent.change(screen.getByRole('slider', { name: 'Tinta ombre' }), { target: { value: '15' } })
      const next = (props.onDraft as ReturnType<typeof vi.fn>).mock.calls[0][0] as Draft
      expect(next.settings.values.ShadowTint).toBe(15)
    })
  })

  describe('Effetti', () => {
    it('tells the controls that share a label apart', () => {
      const { props } = setup()
      fireEvent.click(screen.getByRole('tab', { name: 'Effetti' }))
      expect(screen.getByRole('slider', { name: 'Chiarezza' })).toBeInTheDocument()
      fireEvent.change(screen.getByRole('slider', { name: 'Grana Quantità' }), { target: { value: '40' } })
      fireEvent.change(screen.getByRole('slider', { name: 'Vignettatura Quantità' }), { target: { value: '-30' } })
      const calls = (props.onDraft as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0] as Draft)
      expect(calls[0].settings.values.GrainAmount).toBe(40)
      expect(calls[1].settings.values.PostCropVignetteAmount).toBe(-30)
    })

    it('shows the unsigned grain size at its neutral 25 when the look says nothing', () => {
      setup()
      fireEvent.click(screen.getByRole('tab', { name: 'Effetti' }))
      expect(screen.getByRole('slider', { name: 'Grana Dimensione' })).toHaveValue('25')
    })
  })

  describe('tabs', () => {
    it('mounts the film panel in Pellicola', () => {
      setup()
      fireEvent.click(screen.getByRole('tab', { name: 'Pellicola' }))
      const panel = within(screen.getByRole('tabpanel'))
      expect(panel.getByRole('slider', { name: 'Quantità' })).toBeInTheDocument()
      expect(panel.getByRole('button', { name: 'Nessuna pellicola' })).toBeInTheDocument()
      expect(panel.getByRole('button', { name: 'Pellicola Tre' })).toHaveAttribute('aria-current', 'true')
    })

    it('mounts the panels of Bande, Curve and Viraggio', () => {
      setup()
      fireEvent.click(screen.getByRole('tab', { name: 'Bande' }))
      expect(within(screen.getByRole('tabpanel')).getByRole('radiogroup', { name: 'Bande di colore' })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('tab', { name: 'Curve' }))
      expect(within(screen.getByRole('tabpanel')).getByRole('img', { name: 'Curva del look' })).toBeInTheDocument()
      fireEvent.click(screen.getByRole('tab', { name: 'Viraggio' }))
      expect(within(screen.getByRole('tabpanel')).getByRole('radiogroup', { name: 'Zone del viraggio' })).toBeInTheDocument()
    })

    it('remembers the section last shown for the session', () => {
      const first = setup()
      fireEvent.click(screen.getByRole('tab', { name: 'Effetti' }))
      first.unmount()
      setup()
      expect(screen.getByRole('tab', { name: 'Effetti' })).toHaveAttribute('aria-selected', 'true')
    })

    it('scrolls the selected tab into view', () => {
      const scrollIntoView = vi.fn()
      Element.prototype.scrollIntoView = scrollIntoView
      try {
        setup()
        expect(scrollIntoView).toHaveBeenCalled()
        scrollIntoView.mockClear()
        fireEvent.click(screen.getByRole('tab', { name: 'Curve' }))
        expect(scrollIntoView).toHaveBeenCalledTimes(1)
        expect(scrollIntoView.mock.contexts[0]).toBe(screen.getByRole('tab', { name: 'Curve' }))
      } finally {
        delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView
      }
    })

    it('moves between tabs with the arrow keys, Home and End', () => {
      setup()
      const luce = screen.getByRole('tab', { name: /Luce/ })
      luce.focus()
      fireEvent.keyDown(luce, { key: 'ArrowRight' })
      expect(screen.getByRole('tab', { name: 'Colore' })).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByRole('tab', { name: 'Colore' })).toHaveFocus()
      fireEvent.keyDown(screen.getByRole('tab', { name: 'Colore' }), { key: 'End' })
      expect(screen.getByRole('tab', { name: 'Effetti' })).toHaveAttribute('aria-selected', 'true')
      fireEvent.keyDown(screen.getByRole('tab', { name: 'Effetti' }), { key: 'ArrowRight' })
      expect(screen.getByRole('tab', { name: 'Pellicola' })).toHaveAttribute('aria-selected', 'true')
      fireEvent.keyDown(screen.getByRole('tab', { name: 'Pellicola' }), { key: 'ArrowLeft' })
      expect(screen.getByRole('tab', { name: 'Effetti' })).toHaveAttribute('aria-selected', 'true')
      fireEvent.keyDown(screen.getByRole('tab', { name: 'Effetti' }), { key: 'Home' })
      expect(screen.getByRole('tab', { name: 'Pellicola' })).toHaveAttribute('aria-selected', 'true')
    })
  })
})
