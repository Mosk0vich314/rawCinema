import { fireEvent, render, screen } from '@testing-library/react'
import type { Look } from '../../domain/look/look'
import type { Reel } from '../../domain/look/reels'
import { ReelSheet } from './ReelSheet'

function look(id: string): Look {
  return {
    id,
    origin: 'imported',
    modifiedInApp: false,
    title: id,
    year: null,
    cinematographer: '',
    director: '',
    description: '',
    profileUuid: 'p',
    profileName: '',
    profileAmount: 1,
    settings: { values: {}, flags: {}, curves: {} },
    importedAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
  }
}

const reels: Reel[] = [
  { name: 'Cinema', looks: [look('a'), look('b'), look('c')] },
  { name: 'Altri look', looks: [look('d')] },
]

describe('ReelSheet', () => {
  it('is a dialog named "Bobine" listing every reel with its count of looks', () => {
    render(<ReelSheet reels={reels} current={0} onPick={() => {}} onClose={() => {}} />)
    expect(screen.getByRole('dialog', { name: 'Bobine' })).toBeInTheDocument()
    const buttons = screen.getAllByRole('button', { name: /look$/ })
    expect(buttons).toHaveLength(2)
    expect(buttons[0]).toHaveTextContent('Cinema')
    expect(buttons[0]).toHaveTextContent('3 look')
    expect(buttons[1]).toHaveTextContent('Altri look')
    expect(buttons[1]).toHaveTextContent('1 look')
  })

  it('marks the current reel with aria-current and no other', () => {
    render(<ReelSheet reels={reels} current={1} onPick={() => {}} onClose={() => {}} />)
    const buttons = screen.getAllByRole('button', { name: /look$/ })
    expect(buttons[0]).not.toHaveAttribute('aria-current')
    expect(buttons[1]).toHaveAttribute('aria-current', 'true')
  })

  it('calls onPick with the index of the tapped reel', () => {
    const onPick = vi.fn()
    render(<ReelSheet reels={reels} current={0} onPick={onPick} onClose={() => {}} />)
    fireEvent.click(screen.getAllByRole('button', { name: /look$/ })[1])
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick).toHaveBeenCalledWith(1)
  })

  it('calls onClose on Escape', () => {
    const onClose = vi.fn()
    render(<ReelSheet reels={reels} current={0} onPick={() => {}} onClose={onClose} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('calls onClose on a tap outside the sheet, not on a tap inside it', () => {
    const onClose = vi.fn()
    render(<ReelSheet reels={reels} current={0} onPick={() => {}} onClose={onClose} />)
    fireEvent.click(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('sala-sheet-backdrop'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('moves focus into the sheet, on the current reel', () => {
    render(<ReelSheet reels={reels} current={1} onPick={() => {}} onClose={() => {}} />)
    expect(screen.getAllByRole('button', { name: /look$/ })[1]).toHaveFocus()
  })
})
