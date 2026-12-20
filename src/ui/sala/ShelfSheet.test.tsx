import { fireEvent, render, screen } from '@testing-library/react'
import type { Look } from '../../domain/look/look'
import type { Family } from '../../domain/look/shelf'
import { spineHue } from '../../domain/look/shelf'
import { SHELF_OPEN_ALL, ShelfSheet } from './ShelfSheet'

function look(id: string, group = 'Famiglia di prova'): Look {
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
    importedAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
    group,
  }
}

function family(name: string, count: number, prefix = name): Family {
  return { name, looks: Array.from({ length: count }, (_, i) => look(`${prefix} ${i + 1}`, name)) }
}

const families: Family[] = [family('Famiglia A', 1, 'Aurora'), family('Famiglia B', 3, 'Mistral')]

const noop = () => {}
const stack = { stacking: false, onStacking: noop }

describe('ShelfSheet', () => {
  it('is a dialog named "Scaffale delle pellicole" with the same heading', () => {
    render(<ShelfSheet families={families} currentId={null} onPick={noop} onClose={noop} {...stack} />)
    expect(screen.getByRole('dialog', { name: 'Scaffale delle pellicole' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Scaffale delle pellicole' })).toBeInTheDocument()
  })

  it('shows each family with its count', () => {
    render(<ShelfSheet families={families} currentId={null} onPick={noop} onClose={noop} {...stack} />)
    expect(screen.getByText('Famiglia A')).toBeInTheDocument()
    expect(screen.getByText('1 pellicola')).toBeInTheDocument()
    expect(screen.getByText('Famiglia B')).toBeInTheDocument()
    expect(screen.getByText('3 pellicole')).toBeInTheDocument()
  })

  it('has a box per look, named by its title', () => {
    render(<ShelfSheet families={families} currentId={null} onPick={noop} onClose={noop} {...stack} />)
    expect(screen.getAllByRole('button')).toHaveLength(4)
    expect(screen.getByRole('button', { name: 'Aurora 1' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mistral 3' })).toBeInTheDocument()
  })

  it('marks the current box with aria-current and no other', () => {
    render(<ShelfSheet families={families} currentId="Mistral 2" onPick={noop} onClose={noop} {...stack} />)
    const current = screen.getAllByRole('button').filter((b) => b.getAttribute('aria-current') === 'true')
    expect(current).toHaveLength(1)
    expect(current[0]).toHaveAccessibleName('Mistral 2')
  })

  it('calls onPick with the look of the tapped box and does not close itself', () => {
    const onPick = vi.fn()
    const onClose = vi.fn()
    render(<ShelfSheet families={families} currentId={null} onPick={onPick} onClose={onClose} {...stack} />)
    fireEvent.click(screen.getByRole('button', { name: 'Mistral 3' }))
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick.mock.calls[0][0]).toMatchObject({ id: 'Mistral 3' })
    expect(onClose).not.toHaveBeenCalled()
  })

  it('calls onClose on Escape', () => {
    const onClose = vi.fn()
    render(<ShelfSheet families={families} currentId={null} onPick={noop} onClose={onClose} {...stack} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('calls onClose on a tap outside the sheet, not on a tap inside it', () => {
    const onClose = vi.fn()
    render(<ShelfSheet families={families} currentId={null} onPick={noop} onClose={onClose} {...stack} />)
    fireEvent.click(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByTestId('sala-sheet-backdrop'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  const openStates = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('details')).map((d) => d.open)

  it('opens every family when the shelf holds at most SHELF_OPEN_ALL stocks', () => {
    const three = [family('Famiglia A', 2), family('Famiglia B', 2), family('Famiglia C', 2)]
    const { container } = render(<ShelfSheet families={three} currentId={null} onPick={noop} onClose={noop} {...stack} />)
    expect(openStates(container)).toEqual([true, true, true])
  })

  it('opens only the first family of a large shelf when no look is current', () => {
    const big = [family('Famiglia A', 20), family('Famiglia B', SHELF_OPEN_ALL + 1 - 20)]
    const { container } = render(<ShelfSheet families={big} currentId={null} onPick={noop} onClose={noop} {...stack} />)
    expect(openStates(container)).toEqual([true, false])
  })

  it('opens only the family holding the current look on a large shelf', () => {
    const big = [family('Famiglia A', 20), family('Famiglia B', SHELF_OPEN_ALL + 1 - 20)]
    const { container } = render(
      <ShelfSheet families={big} currentId="Famiglia B 2" onPick={noop} onClose={noop} {...stack} />,
    )
    expect(openStates(container)).toEqual([false, true])
  })

  it('keeps the families as they are when currentId changes while the sheet is open', () => {
    const big = [family('Famiglia A', 20), family('Famiglia B', SHELF_OPEN_ALL + 1 - 20)]
    const { container, rerender } = render(
      <ShelfSheet families={big} currentId={null} onPick={noop} onClose={noop} {...stack} />,
    )
    expect(openStates(container)).toEqual([true, false])
    rerender(<ShelfSheet families={big} currentId="Famiglia B 2" onPick={noop} onClose={noop} {...stack} />)
    expect(openStates(container)).toEqual([true, false])
  })

  it('moves focus to the current box', () => {
    render(<ShelfSheet families={families} currentId="Mistral 2" onPick={noop} onClose={noop} {...stack} />)
    expect(screen.getByRole('button', { name: 'Mistral 2' })).toHaveFocus()
  })

  it('moves focus to the first box of an open family when no look is current', () => {
    render(<ShelfSheet families={families} currentId={null} onPick={noop} onClose={noop} {...stack} />)
    expect(screen.getByRole('button', { name: 'Aurora 1' })).toHaveFocus()
  })

  describe('the stacking switch', () => {
    const sw = () => screen.getByRole('switch', { name: 'Sopra il look attuale' })

    it('comes before the first family in document order', () => {
      render(<ShelfSheet families={families} currentId={null} onPick={noop} onClose={noop} {...stack} />)
      const first = screen.getByText('Famiglia A')
      expect(sw().compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    it('reports its state with aria-checked', () => {
      const { rerender } = render(
        <ShelfSheet families={families} currentId={null} onPick={noop} onClose={noop} stacking={false} onStacking={noop} />,
      )
      expect(sw()).toHaveAttribute('aria-checked', 'false')
      rerender(<ShelfSheet families={families} currentId={null} onPick={noop} onClose={noop} stacking onStacking={noop} />)
      expect(sw()).toHaveAttribute('aria-checked', 'true')
    })

    it('calls onStacking with the opposite state, and neither onPick nor onClose', () => {
      const onStacking = vi.fn()
      const onPick = vi.fn()
      const onClose = vi.fn()
      const { rerender } = render(
        <ShelfSheet families={families} currentId={null} onPick={onPick} onClose={onClose} stacking={false} onStacking={onStacking} />,
      )
      fireEvent.click(sw())
      expect(onStacking).toHaveBeenLastCalledWith(true)
      rerender(<ShelfSheet families={families} currentId={null} onPick={onPick} onClose={onClose} stacking onStacking={onStacking} />)
      fireEvent.click(sw())
      expect(onStacking).toHaveBeenLastCalledWith(false)
      expect(onStacking).toHaveBeenCalledTimes(2)
      expect(onPick).not.toHaveBeenCalled()
      expect(onClose).not.toHaveBeenCalled()
    })
  })

  it('colours the spines by family: one colour inside a family, another between families', () => {
    const { container } = render(
      <ShelfSheet families={families} currentId={null} onPick={noop} onClose={noop} {...stack} />,
    )
    const lists = Array.from(container.querySelectorAll('details ul')) as HTMLElement[]
    const spineOf = (el: Element) => (el.closest('details') as HTMLElement).style.getPropertyValue('--sala-spine')
    const a = spineOf(lists[0])
    const b = spineOf(lists[1])
    expect(a).toBe(`hsl(${spineHue('Famiglia A')} 42% 46%)`)
    expect(b).toBe(`hsl(${spineHue('Famiglia B')} 42% 46%)`)
    expect(a).not.toBe(b)
    // Every box of a family sits under the one element that carries the colour.
    expect(lists[1].querySelectorAll('button')).toHaveLength(3)
    expect(lists[1].querySelectorAll('.sala-shelf-spine')).toHaveLength(3)
  })
})
