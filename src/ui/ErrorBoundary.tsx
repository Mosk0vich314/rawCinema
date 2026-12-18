// The last resort for an error thrown while rendering or in an effect: an Italian message and a way to reload, instead
// of the blank page React leaves when nothing catches the error.

import { Component, type ReactNode } from 'react'

export const CRASHED = "Qualcosa è andato storto e l'app si è fermata. Ricarica la pagina per ripartire."

interface Props {
  children: ReactNode
  /** Default: reloads the page. */
  reload?: () => void
}

export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    const reload = this.props.reload ?? (() => window.location.reload())
    return (
      <main className="app-crash">
        <p role="alert">{CRASHED}</p>
        <button type="button" onClick={reload}>
          Ricarica
        </button>
      </main>
    )
  }
}
