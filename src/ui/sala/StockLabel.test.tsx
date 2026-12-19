import { render, screen } from '@testing-library/react'
import type { Look } from '../../domain/look/look'
import { OTHER_REEL } from '../../domain/look/reels'
import { StockLabel } from './StockLabel'

function look(over: Partial<Look> = {}): Look {
  return {
    id: 'a',
    origin: 'imported',
    modifiedInApp: false,
    title: 'Aurora 200',
    year: null,
    cinematographer: '',
    director: '',
    description: '',
    profileUuid: 'p',
    profileName: 'Profilo di prova',
    profileAmount: 1,
    settings: { values: {}, flags: {}, curves: {} },
    importedAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
    group: 'Famiglia di prova',
    ...over,
  }
}

describe('StockLabel', () => {
  it('is a region with the title, the family name and the base profile', () => {
    render(<StockLabel look={look()} notes={[]} />)
    const region = screen.getByRole('region', { name: 'Etichetta della pellicola' })
    expect(region).toHaveTextContent('Aurora 200')
    expect(screen.getByRole('heading', { name: 'Aurora 200' })).toBeInTheDocument()
    expect(region).toHaveTextContent('Famiglia di prova')
    expect(region).toHaveTextContent('Profilo: Profilo di prova')
  })

  it('leaves out the profile line when the profile name is empty', () => {
    render(<StockLabel look={look({ profileName: '' })} notes={[]} />)
    expect(screen.queryByText(/Profilo/)).toBeNull()
  })

  it('says "· modificato" only when modified', () => {
    const { rerender } = render(<StockLabel look={look()} notes={[]} />)
    expect(screen.queryByText(/modificato/)).toBeNull()
    rerender(<StockLabel look={look()} notes={[]} modified />)
    expect(screen.getByText(/· modificato/)).toBeInTheDocument()
  })

  it('shows the description when there is one, and each note', () => {
    render(<StockLabel look={look({ description: 'Una pellicola inventata.' })} notes={['Prima nota', 'Seconda nota']} />)
    expect(screen.getByText('Una pellicola inventata.')).toBeInTheDocument()
    expect(screen.getByText('Prima nota')).toBeInTheDocument()
    expect(screen.getByText('Seconda nota')).toBeInTheDocument()
  })

  it('shows no year, credits or ISO box', () => {
    render(<StockLabel look={look({ year: 1999, cinematographer: 'Qualcuno', director: 'Qualcun altro' })} notes={[]} />)
    expect(screen.queryByText('1999')).toBeNull()
    expect(screen.queryByText('Qualcuno')).toBeNull()
    expect(screen.queryByText('Qualcun altro')).toBeNull()
  })

  it('shows the catch-all family name for a look without a group', () => {
    render(<StockLabel look={look({ group: undefined })} notes={[]} />)
    expect(screen.getByRole('region', { name: 'Etichetta della pellicola' })).toHaveTextContent(OTHER_REEL)
  })
})
