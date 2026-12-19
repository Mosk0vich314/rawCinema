import { render, screen } from '@testing-library/react'
import type { Look } from '../../domain/look/look'
import { LookCard } from './LookCard'

function look(fields: Partial<Look> = {}): Look {
  return {
    id: 'a',
    origin: 'imported',
    modifiedInApp: false,
    title: 'Il deserto',
    year: 1964,
    cinematographer: 'Operatore Uno',
    director: 'Regista Due',
    description: 'Colori lavati, ombre profonde.',
    profileUuid: 'p',
    profileName: 'Pellicola Tre',
    profileAmount: 1,
    settings: { values: {}, flags: {}, curves: {} },
    importedAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
    ...fields,
  }
}

describe('LookCard', () => {
  it('shows every field of a full look', () => {
    render(<LookCard look={look()} notes={[]} />)
    expect(screen.getByText('1964')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Il deserto' })).toBeInTheDocument()
    expect(screen.getByText('Fotografia')).toBeInTheDocument()
    expect(screen.getByText('Operatore Uno')).toBeInTheDocument()
    expect(screen.getByText('Regia')).toBeInTheDocument()
    expect(screen.getByText('Regista Due')).toBeInTheDocument()
    expect(screen.getByText('Profilo base')).toBeInTheDocument()
    expect(screen.getByText('Pellicola Tre')).toBeInTheDocument()
    expect(screen.getByText('Colori lavati, ombre profonde.')).toBeInTheDocument()
  })

  it('leaves out an empty cinematographer and director', () => {
    render(<LookCard look={look({ cinematographer: '', director: '' })} notes={[]} />)
    expect(screen.queryByText('Fotografia')).not.toBeInTheDocument()
    expect(screen.queryByText('Regia')).not.toBeInTheDocument()
    expect(screen.getByText('Profilo base')).toBeInTheDocument()
  })

  it('leaves out an empty base profile and description', () => {
    const { container } = render(<LookCard look={look({ profileName: '', description: '' })} notes={[]} />)
    expect(screen.queryByText('Profilo base')).not.toBeInTheDocument()
    expect(container.querySelector('.sala-card-description')).toBeNull()
  })

  it('shows no year for a look without one', () => {
    const { container } = render(<LookCard look={look({ year: null })} notes={[]} />)
    expect(container.querySelector('.sala-card-year')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Il deserto' })).toBeInTheDocument()
  })

  it('shows the original when there is no look', () => {
    render(<LookCard look={null} notes={[]} />)
    expect(screen.getByRole('heading', { name: 'Originale' })).toBeInTheDocument()
    expect(screen.getByText('La foto senza alcun look.')).toBeInTheDocument()
  })

  it('shows every note', () => {
    render(<LookCard look={null} notes={['Prima nota.', 'Seconda nota.']} />)
    expect(screen.getByText('Prima nota.')).toBeInTheDocument()
    expect(screen.getByText('Seconda nota.')).toBeInTheDocument()
  })

  it('marks an edited look "· modificato" after its title', () => {
    const { rerender } = render(<LookCard look={look()} notes={[]} modified />)
    expect(screen.getByRole('heading', { name: 'Il deserto · modificato' })).toBeInTheDocument()
    rerender(<LookCard look={null} notes={[]} modified />)
    expect(screen.getByRole('heading', { name: 'Originale · modificato' })).toBeInTheDocument()
  })
})
