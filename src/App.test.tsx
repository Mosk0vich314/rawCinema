import { render, screen } from '@testing-library/react'
import { App } from './App'
import { db } from './data/db'
import { resetDb } from './data/db.testutil'
import type { Look } from './domain/look/look'

const look: Look = {
  id: 'a',
  origin: 'imported',
  modifiedInApp: false,
  title: 'Titolo',
  year: 1972,
  cinematographer: '',
  director: '',
  description: '',
  profileUuid: null,
  profileName: '',
  profileAmount: 1,
  settings: { values: {}, flags: {}, curves: {} },
  importedAt: '2026-12-16T00:00:00.000Z',
  updatedAt: '2026-12-16T00:00:00.000Z',
}

describe('App', () => {
  it('shows the sala with its title, the button that opens a photo, the import panel and the stored looks', async () => {
    await resetDb()
    await db.putLooks([look])
    render(<App />)
    expect(screen.getByRole('heading', { name: 'rawCinema' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Apri una foto' })).toBeInTheDocument()
    expect(screen.getByLabelText('Importa profili, look e profilo fotocamera')).toBeInTheDocument()
    // Both read IndexedDB after the first render: the reel of the stored look, the totals of the import panel.
    expect(await screen.findByRole('button', { name: 'Altri look' })).toBeEnabled()
    expect(await screen.findByText('Pellicole RNI')).toBeInTheDocument()
  })
})
