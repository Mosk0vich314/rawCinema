import { fireEvent, render, screen, within } from '@testing-library/react'
import { draftOf, editFilm } from '../../domain/banco/draft'
import { FilmPanel } from './FilmPanel'
import { NOW, lastDraft, lookWith } from './banco.testutil'

const profiles = [
  { uuid: 'p2', name: 'Pellicola Beta', group: 'Negativi' },
  { uuid: 'p1', name: 'Pellicola Alfa', group: 'Negativi' },
  { uuid: 'p3', name: 'Diapositiva Uno', group: 'Diapositive' },
  { uuid: 'p', name: 'Pellicola Tre', group: 'Bianco e nero' },
]

function setup(base = lookWith({ Highlights2012: -24 }), list = profiles) {
  const onDraft = vi.fn()
  const draft = draftOf(base, NOW)
  const view = render(<FilmPanel draft={draft} base={base} profiles={list} onDraft={onDraft} />)
  return { onDraft, draft, ...view }
}

describe('FilmPanel', () => {
  it('lists the profiles in groups sorted by group, then by name', () => {
    setup()
    const groups = screen.getAllByRole('group')
    expect(groups.map((g) => g.querySelector('summary')?.textContent)).toEqual(['Bianco e nero', 'Diapositive', 'Negativi'])
    const negativi = groups[2]
    expect(within(negativi).getAllByRole('button').map((b) => b.textContent)).toEqual(['Pellicola Alfa', 'Pellicola Beta'])
  })

  it('opens and marks the group and the profile the draft uses, and only those', () => {
    setup()
    const groups = screen.getAllByRole('group')
    expect(groups.map((g) => (g as HTMLDetailsElement).open)).toEqual([true, false, false])
    expect(screen.getByRole('button', { name: 'Pellicola Tre' })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByRole('button', { name: 'Pellicola Alfa' })).not.toHaveAttribute('aria-current')
  })

  it('picks a profile by its uuid and name and leaves the settings and the amount alone', () => {
    const { onDraft, draft } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Pellicola Beta' }))
    const next = lastDraft(onDraft)
    expect(next.profileUuid).toBe('p2')
    expect(next.profileName).toBe('Pellicola Beta')
    expect(next.profileAmount).toBe(draft.profileAmount)
    expect(next.settings).toEqual(draft.settings)
  })

  it('removes the film with "Nessuna pellicola"', () => {
    const { onDraft } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Nessuna pellicola' }))
    expect(lastDraft(onDraft)).toMatchObject({ profileUuid: null, profileName: '' })
  })

  it('marks "Nessuna pellicola" when the draft has no film', () => {
    const base = lookWith()
    const draft = editFilm(draftOf(base, NOW), null, 1, NOW)
    render(<FilmPanel draft={draft} base={base} profiles={profiles} onDraft={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Nessuna pellicola' })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByRole('slider', { name: 'Quantità' })).toBeDisabled()
    expect((screen.getAllByRole('group') as HTMLDetailsElement[]).some((g) => g.open)).toBe(false)
  })

  it('shows the amount as a percentage and edits it through the film', () => {
    const { onDraft } = setup()
    const slider = screen.getByRole('slider', { name: 'Quantità' })
    expect(slider).toHaveValue('100')
    expect(slider).toHaveAttribute('min', '0')
    expect(slider).toHaveAttribute('max', '200')
    expect(screen.getByText('100%')).toBeInTheDocument()
    fireEvent.change(slider, { target: { value: '150' } })
    expect(lastDraft(onDraft)).toMatchObject({ profileUuid: 'p', profileName: 'Pellicola Tre', profileAmount: 1.5 })
  })

  it('returns the amount to the saved one on a double click', () => {
    const base = { ...lookWith(), profileAmount: 0.8 }
    const onDraft = vi.fn()
    render(<FilmPanel draft={{ ...draftOf(base, NOW), profileAmount: 1.2 }} base={base} profiles={profiles} onDraft={onDraft} />)
    fireEvent.doubleClick(screen.getByRole('slider', { name: 'Quantità' }))
    expect(lastDraft(onDraft).profileAmount).toBe(0.8)
  })

  it('copes with a film that was not imported and with no profiles at all', () => {
    setup(lookWith(), [])
    expect(screen.queryAllByRole('group')).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Nessuna pellicola' })).toBeInTheDocument()
  })
})
