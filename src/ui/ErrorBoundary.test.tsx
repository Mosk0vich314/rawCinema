import { fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { CRASHED, ErrorBoundary } from './ErrorBoundary'

function ThrowsInEffect(): null {
  useEffect(() => {
    throw new Error('boom')
  }, [])
  return null
}

describe('ErrorBoundary', () => {
  it('shows an Italian message and a reload button when a child throws in an effect', () => {
    // React reports the caught error on the console; the test keeps the output clean.
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const reload = vi.fn()
    render(
      <ErrorBoundary reload={reload}>
        <ThrowsInEffect />
      </ErrorBoundary>,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(CRASHED)
    fireEvent.click(screen.getByRole('button', { name: 'Ricarica' }))
    expect(reload).toHaveBeenCalledTimes(1)
    vi.restoreAllMocks()
  })
})
