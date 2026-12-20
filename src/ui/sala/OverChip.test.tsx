import { fireEvent, render, screen } from '@testing-library/react'
import type { Look } from '../../domain/look/look'
import { spineColor } from '../../domain/look/shelf'
import { OverChip } from './OverChip'

const stock: Look = {
  id: 'a',
  origin: 'imported',
  modifiedInApp: false,
  title: 'Aurora 200',
  year: null,
  cinematographer: '',
  director: '',
  description: '',
  profileUuid: 'p',
  profileName: '',
  profileAmount: 1,
  settings: { values: {}, flags: {}, curves: {} },
  importedAt: '2026-12-20T00:00:00.000Z',
  updatedAt: '2026-12-20T00:00:00.000Z',
  group: 'Scaffale di prova',
}

describe('OverChip', () => {
  it('names the stock on top', () => {
    render(<OverChip look={stock} onRemove={() => {}} />)
    expect(screen.getByText(/sopra: Aurora 200/)).toBeInTheDocument()
  })

  it('calls onRemove once per click of its button', () => {
    const onRemove = vi.fn()
    render(<OverChip look={stock} onRemove={onRemove} />)
    const button = screen.getByRole('button', { name: 'Togli la pellicola sopra' })
    fireEvent.click(button)
    expect(onRemove).toHaveBeenCalledTimes(1)
    fireEvent.click(button)
    expect(onRemove).toHaveBeenCalledTimes(2)
  })

  it('carries the spine colour of the stock\'s family', () => {
    const { container } = render(<OverChip look={stock} onRemove={() => {}} />)
    expect((container.firstElementChild as HTMLElement).style.getPropertyValue('--sala-spine')).toBe(spineColor('Scaffale di prova'))
  })
})
