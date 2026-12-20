import { fireEvent, render, screen } from '@testing-library/react'
import { draftOf, editValue, type Draft } from '../../domain/banco/draft'
import type { Look } from '../../domain/look/look'
import { SaveSheet } from './SaveSheet'
import { NOW, lookWith } from './banco.testutil'

function setup(base: Look | null = lookWith(), over: { onClose?: () => void; draft?: Draft } = {}) {
  const onAction = vi.fn()
  const onCard = vi.fn()
  const onClose = over.onClose ?? vi.fn()
  const view = render(<SaveSheet draft={over.draft ?? draftOf(base, NOW)} base={base} onAction={onAction} onCard={onCard} onClose={onClose} />)
  return { onAction, onCard, onClose, ...view }
}

const field = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement

describe('SaveSheet', () => {
  it('says that the stock on top is not saved, only while there is one', () => {
    const l = lookWith()
    const props = { draft: draftOf(l, NOW), base: l, onAction: vi.fn(), onCard: vi.fn(), onClose: vi.fn() }
    const { rerender } = render(<SaveSheet {...props} over="Aurora 200" />)
    expect(screen.getByRole('dialog')).toHaveTextContent('La pellicola sopra non viene salvata nel look.')
    rerender(<SaveSheet {...props} />)
    expect(screen.queryByText('La pellicola sopra non viene salvata nel look.')).toBeNull()
  })

  it('is a dialog titled "Salva il look" with the card prefilled', () => {
    setup()
    const dialog = screen.getByRole('dialog', { name: 'Salva il look' })
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(field('Titolo').value).toBe('Titolo di prova')
    expect(field('Anno').value).toBe('1990')
    expect(field('Fotografia').value).toBe('Operatore Inventato')
    expect(field('Regia').value).toBe('Regista Inventato')
    expect(field('Note').value).toBe('Note di prova.')
  })

  it('puts the focus on the title', () => {
    setup()
    expect(field('Titolo')).toHaveFocus()
  })

  it('starts with an empty year for a look with none', () => {
    setup({ ...lookWith(), year: null })
    expect(field('Anno').value).toBe('')
    expect(screen.getByRole('button', { name: 'Salva come nuovo look' })).toBeEnabled()
  })

  it('disables both save buttons while the title is empty', () => {
    setup()
    fireEvent.change(field('Titolo'), { target: { value: '   ' } })
    expect(screen.getByRole('button', { name: 'Salva come nuovo look' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Aggiorna «Titolo di prova»' })).toBeDisabled()
  })

  it('refuses a year that is not a number between 1888 and 2100', () => {
    setup()
    for (const bad of ['abc', '1887', '2101', '19.5']) {
      fireEvent.change(field('Anno'), { target: { value: bad } })
      expect(screen.getByText('Anno non valido')).toBeInTheDocument()
      expect(field('Anno')).toHaveAttribute('aria-invalid', 'true')
      expect(screen.getByRole('button', { name: 'Salva come nuovo look' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Aggiorna «Titolo di prova»' })).toBeDisabled()
    }
    for (const good of ['1888', '2100', '']) {
      fireEvent.change(field('Anno'), { target: { value: good } })
      expect(screen.queryByText('Anno non valido')).toBeNull()
      expect(screen.getByRole('button', { name: 'Salva come nuovo look' })).toBeEnabled()
    }
  })

  it('reports a new look with the card as edited', () => {
    const { onAction } = setup()
    fireEvent.change(field('Titolo'), { target: { value: ' Titolo di prova, più caldo ' } })
    fireEvent.change(field('Anno'), { target: { value: '1970' } })
    fireEvent.change(field('Fotografia'), { target: { value: 'Altro Operatore' } })
    fireEvent.change(field('Regia'), { target: { value: '' } })
    fireEvent.change(field('Note'), { target: { value: 'Più calore.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Salva come nuovo look' }))
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onAction).toHaveBeenCalledWith({
      kind: 'new',
      card: { title: 'Titolo di prova, più caldo', year: 1970, cinematographer: 'Altro Operatore', director: '', description: 'Più calore.' },
    })
  })

  it('reports an update with an empty year as null', () => {
    const { onAction } = setup()
    fireEvent.change(field('Anno'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Aggiorna «Titolo di prova»' }))
    expect(onAction).toHaveBeenCalledWith({
      kind: 'update',
      card: { title: 'Titolo di prova', year: null, cinematographer: 'Operatore Inventato', director: 'Regista Inventato', description: 'Note di prova.' },
    })
  })

  it('has no update, restore or delete for the frame with no look', () => {
    setup(null)
    expect(screen.getByRole('button', { name: 'Salva come nuovo look' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: /^Aggiorna/ })).toBeNull()
    expect(screen.queryByRole('button', { name: "Ripristina l'originale" })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Elimina questo look' })).toBeNull()
  })

  it('offers restore only for an updated imported look, and asks before doing it', () => {
    const plain = setup()
    expect(screen.queryByRole('button', { name: "Ripristina l'originale" })).toBeNull()
    plain.unmount()

    const { importedOriginal: _drop, ...original } = lookWith()
    const { onAction } = setup({ ...lookWith(), modifiedInApp: true, importedOriginal: original })
    fireEvent.click(screen.getByRole('button', { name: "Ripristina l'originale" }))
    expect(onAction).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Tieni' }))
    expect(onAction).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: "Ripristina l'originale" }))
    fireEvent.click(screen.getByRole('button', { name: 'Ripristina' }))
    expect(onAction).toHaveBeenCalledWith({ kind: 'restore' })
  })

  it('offers delete only for a look of the user, and needs a second tap', () => {
    const imported = setup()
    expect(screen.queryByRole('button', { name: 'Elimina questo look' })).toBeNull()
    imported.unmount()

    const { onAction } = setup({ ...lookWith(), origin: 'created' })
    fireEvent.click(screen.getByRole('button', { name: 'Elimina questo look' }))
    expect(onAction).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Elimina questo look' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Elimina' }))
    expect(onAction).toHaveBeenCalledWith({ kind: 'delete' })
  })

  it('keeps the look when "Tieni" is tapped after the delete question', () => {
    const { onAction } = setup({ ...lookWith(), origin: 'created' })
    fireEvent.click(screen.getByRole('button', { name: 'Elimina questo look' }))
    fireEvent.click(screen.getByRole('button', { name: 'Tieni' }))
    expect(onAction).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Elimina questo look' })).toBeInTheDocument()
  })

  it('reports every change of the card, trimmed, so that the draft keeps it', () => {
    const { onCard } = setup()
    fireEvent.change(field('Titolo'), { target: { value: ' Nuovo titolo ' } })
    expect(onCard).toHaveBeenLastCalledWith({ ...draftOf(lookWith(), NOW).card, title: 'Nuovo titolo' })
    fireEvent.change(field('Note'), { target: { value: 'Altre note' } })
    expect(onCard).toHaveBeenLastCalledWith({ ...draftOf(lookWith(), NOW).card, title: 'Nuovo titolo', description: 'Altre note' })
  })

  it('reports an invalid year as the year the draft already had, and an empty one as null', () => {
    const { onCard } = setup()
    const year = draftOf(lookWith(), NOW).card.year
    fireEvent.change(field('Anno'), { target: { value: '19' } })
    expect(onCard.mock.lastCall![0].year).toBe(year)
    fireEvent.change(field('Anno'), { target: { value: '1975' } })
    expect(onCard.mock.lastCall![0].year).toBe(1975)
    fireEvent.change(field('Anno'), { target: { value: '' } })
    expect(onCard.mock.lastCall![0].year).toBeNull()
  })

  it('says that "Ripristina l\'originale" also drops the unsaved edits, when there are some', () => {
    const { importedOriginal: _drop, ...original } = lookWith()
    const updated: Look = { ...lookWith(), modifiedInApp: true, importedOriginal: original }
    const plain = setup(updated)
    fireEvent.click(screen.getByRole('button', { name: "Ripristina l'originale" }))
    expect(screen.queryByText(/modifiche non salvate/)).toBeNull()
    plain.unmount()
    setup(updated, { draft: editValue(draftOf(updated, NOW), 'Exposure2012', 1, NOW) })
    fireEvent.click(screen.getByRole('button', { name: "Ripristina l'originale" }))
    expect(screen.getByText(/modifiche non salvate/)).toBeInTheDocument()
  })

  it('closes on Escape and on a tap on the backdrop, not on a tap inside', () => {
    const { onClose } = setup()
    fireEvent.click(screen.getByRole('dialog'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('banco-save-backdrop'))
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
