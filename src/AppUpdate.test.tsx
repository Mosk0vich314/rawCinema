import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { App } from './App'

// The sala and the import panel are replaced by stand-ins whose buttons report what the real ones report.
vi.mock('./ui/sala/Sala', () => ({
  Sala: ({ onHolding, importPanel }: { onHolding?: (holding: boolean) => void; importPanel?: ReactNode }) => (
    <div>
      {importPanel}
      <button type="button" onClick={() => onHolding?.(true)}>
        tiene una foto
      </button>
      <button type="button" onClick={() => onHolding?.(false)}>
        libero
      </button>
    </div>
  ),
}))
vi.mock('./ui/ImportPanel', () => ({
  ImportPanel: ({ onBusy }: { onBusy?: (busy: boolean) => void }) => (
    <div>
      <button type="button" onClick={() => onBusy?.(true)}>
        importa
      </button>
      <button type="button" onClick={() => onBusy?.(false)}>
        importato
      </button>
    </div>
  ),
}))

const RELOADING = 'Nuova versione: ricarico…'
const DEFERRED = "È pronta una nuova versione: si attiverà alla prossima apertura dell'app."

describe('App and a new version of the app', () => {
  it('reloads into the new version at once while no photo is open and nothing runs', () => {
    const update = vi.fn()
    render(<App update={update} />)
    expect(update).toHaveBeenCalledTimes(1)
    expect(screen.getByText(RELOADING)).toBeInTheDocument()
  })

  it('waits while a photo is open, an export or an import runs, and says so', () => {
    const update = vi.fn()
    const { rerender } = render(<App update={null} />)
    fireEvent.click(screen.getByRole('button', { name: 'tiene una foto' }))
    fireEvent.click(screen.getByRole('button', { name: 'importa' }))
    rerender(<App update={update} />)
    expect(update).not.toHaveBeenCalled()
    expect(screen.getByText(DEFERRED)).toBeInTheDocument()
    act(() => fireEvent.click(screen.getByRole('button', { name: 'libero' })))
    expect(update).not.toHaveBeenCalled() // the import still runs
    act(() => fireEvent.click(screen.getByRole('button', { name: 'importato' })))
    expect(update).toHaveBeenCalledTimes(1)
    expect(screen.getByText(RELOADING)).toBeInTheDocument()
  })

  it('shows nothing when there is no new version', () => {
    render(<App />)
    expect(screen.queryByText(RELOADING)).toBeNull()
    expect(screen.queryByText(DEFERRED)).toBeNull()
  })
})
