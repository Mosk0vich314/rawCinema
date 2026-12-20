import { fireEvent, render, screen, within } from '@testing-library/react'
import { NEUTRAL_FRAME, type FrameChoice } from '../../domain/frame/frame'
import { Moviola, MoviolaTopBar } from './Moviola'
import type { FrameState } from './useFrame'

function frameState(fields: Partial<Omit<FrameState, 'choice'>> & { choice?: Partial<FrameChoice> } = {}): FrameState {
  const { choice, ...rest } = fields
  return {
    choice: { ...NEUTRAL_FRAME, ...choice },
    source: null,
    stage: null,
    fileSize: { width: 5504, height: 4128 },
    cutAxis: null,
    hasMoreSensor: true,
    disabledSizes: [],
    set: vi.fn(),
    drag: vi.fn(),
    ...rest,
  }
}

function setup(over: { frame?: FrameState; hasCaption?: boolean; busy?: boolean; status?: React.ReactNode } = {}) {
  const props = {
    frame: over.frame ?? frameState(),
    hasCaption: over.hasCaption ?? true,
    busy: over.busy ?? false,
    status: over.status ?? null,
    onExport: vi.fn(),
  }
  render(<Moviola {...props} />)
  return props
}

describe('MoviolaTopBar', () => {
  it('shows the title and goes back to the sala', () => {
    const onClose = vi.fn()
    render(<MoviolaTopBar onClose={onClose} />)
    expect(screen.getByRole('heading', { name: 'Fotogramma' })).toBeInTheDocument()
    const back = screen.getByRole('button', { name: 'Torna alla sala' })
    expect(back.textContent).toBe('‹ Sala')
    fireEvent.click(back)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('hands its back button to backRef', () => {
    const backRef = { current: null as HTMLButtonElement | null }
    render(<MoviolaTopBar onClose={vi.fn()} backRef={backRef} />)
    expect(backRef.current).toBe(screen.getByRole('button', { name: 'Torna alla sala' }))
  })
})

describe('Moviola', () => {
  it('offers the six formats as the radiogroup "Formato", the chosen one checked', () => {
    setup({ frame: frameState({ choice: { format: '1.85:1' } }) })
    const group = screen.getByRole('radiogroup', { name: 'Formato' })
    const radios = within(group).getAllByRole('radio')
    expect(radios.map((r) => r.textContent)).toEqual(['Originale', '16:9', '1.85', '2.39', '4:5', '1:1'])
    expect(within(group).getByRole('radio', { name: '1.85' })).toHaveAttribute('aria-checked', 'true')
    expect(radios.filter((r) => r.getAttribute('aria-checked') === 'true')).toHaveLength(1)
  })

  it('chooses a format on a tap and with the arrow keys', () => {
    const { frame } = setup()
    fireEvent.click(screen.getByRole('radio', { name: '2.39' }))
    expect(frame.set).toHaveBeenLastCalledWith({ format: '2.39:1' })
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Originale' }), { key: 'ArrowRight' })
    expect(frame.set).toHaveBeenLastCalledWith({ format: '16:9' })
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Originale' }), { key: 'End' })
    expect(frame.set).toHaveBeenLastCalledWith({ format: '1:1' })
  })

  it('turns the three switches on and off through set', () => {
    const { frame } = setup({ frame: frameState({ choice: { bars: true } }) })
    const bars = screen.getByRole('switch', { name: 'Bande nere' })
    expect(bars).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(bars)
    expect(frame.set).toHaveBeenLastCalledWith({ bars: false })
    fireEvent.click(screen.getByRole('switch', { name: 'Didascalia' }))
    expect(frame.set).toHaveBeenLastCalledWith({ caption: true })
    fireEvent.click(screen.getByRole('switch', { name: 'Tutto il sensore' }))
    expect(frame.set).toHaveBeenLastCalledWith({ fullSensor: true })
    expect(screen.queryByText("Senza un look non c'è didascalia.")).toBeNull()
  })

  it('shows "Didascalia" off and disabled, with the hint, when there is no caption', () => {
    setup({ frame: frameState({ choice: { caption: true } }), hasCaption: false })
    const caption = screen.getByRole('switch', { name: 'Didascalia' })
    expect(caption).toBeDisabled()
    expect(caption).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByText("Senza un look non c'è didascalia.")).toBeInTheDocument()
    expect(caption).toHaveAccessibleDescription("Senza un look non c'è didascalia.")
  })

  it('leaves "Tutto il sensore" out when the framing is the whole image', () => {
    setup({ frame: frameState({ hasMoreSensor: false }) })
    expect(screen.queryByRole('switch', { name: 'Tutto il sensore' })).toBeNull()
  })

  it('shows "Posizione del taglio" only when something is cut, mapping -100..100 to the offset', () => {
    setup()
    expect(screen.queryByRole('slider', { name: 'Posizione del taglio' })).toBeNull()
  })

  it('moves the cut with the slider', () => {
    const { frame } = setup({ frame: frameState({ cutAxis: 'y', choice: { format: '2.39:1', offset: -0.25 } }) })
    const slider = screen.getByRole('slider', { name: 'Posizione del taglio' })
    expect(slider).toHaveAttribute('min', '-100')
    expect(slider).toHaveAttribute('max', '100')
    expect(slider).toHaveValue('-25')
    fireEvent.change(slider, { target: { value: '60' } })
    expect(frame.set).toHaveBeenLastCalledWith({ offset: 0.6 })
  })

  it('offers the sizes as the radiogroup "Dimensione", disabling those that would not reduce the file', () => {
    const { frame } = setup({ frame: frameState({ disabledSizes: [3840] }) })
    const group = screen.getByRole('radiogroup', { name: 'Dimensione' })
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Piena', '4K', 'Social'])
    expect(within(group).getByRole('radio', { name: 'Piena' })).toHaveAttribute('aria-checked', 'true')
    expect(within(group).getByRole('radio', { name: '4K' })).toBeDisabled()
    fireEvent.click(within(group).getByRole('radio', { name: 'Social' }))
    expect(frame.set).toHaveBeenLastCalledWith({ size: 2048 })
    fireEvent.click(within(group).getByRole('radio', { name: 'Piena' }))
    expect(frame.set).toHaveBeenLastCalledWith({ size: 'full' })
  })

  it('shows a stored size that would not reduce this file as "Piena"', () => {
    setup({ frame: frameState({ choice: { size: 3840 }, disabledSizes: [3840, 2048] }) })
    expect(screen.getByRole('radio', { name: 'Piena' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: '4K' })).toHaveAttribute('aria-checked', 'false')
  })

  it('reads the file size, and nothing without one', () => {
    setup({ frame: frameState({ fileSize: { width: 5504, height: 2303 } }) })
    expect(screen.getByText('circa 5504 × 2303')).toBeInTheDocument()
  })

  it('has no size line without a file size', () => {
    setup({ frame: frameState({ fileSize: null }) })
    expect(screen.queryByText(/^circa/)).toBeNull()
  })

  it('exports on "Esporta", which is disabled while busy, and shows the status', () => {
    const { onExport } = setup({ status: <p>JPEG pronto: prova.jpg</p> })
    fireEvent.click(screen.getByRole('button', { name: 'Esporta' }))
    expect(onExport).toHaveBeenCalledTimes(1)
    expect(screen.getByText('JPEG pronto: prova.jpg')).toBeInTheDocument()
  })

  it('disables every control while busy: gates, position, switches, sizes and "Esporta"', () => {
    setup({ busy: true, frame: frameState({ cutAxis: 'y', choice: { format: '2.39:1' } }) })
    expect(screen.getByRole('button', { name: 'Esporta' })).toBeDisabled()
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled()
    for (const toggle of screen.getAllByRole('switch')) expect(toggle).toBeDisabled()
    expect(screen.getAllByRole('switch')).toHaveLength(3)
    expect(screen.getByRole('slider', { name: 'Posizione del taglio' })).toBeDisabled()
  })

  it('enables the controls again once not busy', () => {
    setup({ frame: frameState({ cutAxis: 'y', choice: { format: '2.39:1' } }) })
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeEnabled()
    for (const toggle of screen.getAllByRole('switch')) expect(toggle).toBeEnabled()
    expect(screen.getByRole('slider', { name: 'Posizione del taglio' })).toBeEnabled()
  })

  it('centres every gate\'s outline in a box of the same size, so that the names align', () => {
    setup()
    const boxes = [...document.querySelectorAll<HTMLElement>('.moviola-gate-box')]
    expect(boxes).toHaveLength(6)
    for (const box of boxes) {
      expect([box.style.width, box.style.height]).toEqual([boxes[0].style.width, boxes[0].style.height])
      const shape = box.querySelector<HTMLElement>('.moviola-gate-shape')!
      expect(parseFloat(shape.style.width)).toBeLessThanOrEqual(parseFloat(box.style.width))
      expect(parseFloat(shape.style.height)).toBeLessThanOrEqual(parseFloat(box.style.height))
    }
  })
})
