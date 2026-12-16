import { render, screen } from '@testing-library/react'
import { App } from './App'

describe('App', () => {
  it('shows the title and the button that opens a photo', () => {
    render(<App />)
    expect(screen.getByRole('heading', { name: 'rawCinema' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Apri foto' })).toBeInTheDocument()
  })
})
