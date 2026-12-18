import { useEffect, useState } from 'react'
import { ErrorBoundary } from './ui/ErrorBoundary'
import { ImportPanel } from './ui/ImportPanel'
import { Sala } from './ui/sala/Sala'

const RELOADING = 'Nuova versione: ricarico…'
const DEFERRED = "È pronta una nuova versione: si attiverà alla prossima apertura dell'app."

/**
 * update: applies a new version of the app that has been downloaded and waits (the service worker's "prompt"
 * strategy); null while there is none. The page reloads into it only when that loses nothing: no photo open, no
 * export, no import. Otherwise the waiting version takes over the next time the app starts, and until then the
 * running version keeps every file it needs.
 */
export function App({ update = null }: { update?: (() => void) | null }) {
  // Bumped after each import so that the sala reloads the stored looks.
  const [libraryVersion, setLibraryVersion] = useState(0)
  const [holdingPhoto, setHoldingPhoto] = useState(false)
  const [importing, setImporting] = useState(false)
  const [reloading, setReloading] = useState(false)
  const idle = !holdingPhoto && !importing

  useEffect(() => {
    if (update && idle && !reloading) {
      setReloading(true)
      update()
    }
  }, [update, idle, reloading])

  return (
    <ErrorBoundary>
      <main>
        {update && (
          <p role="status" className="app-update">
            {reloading ? RELOADING : DEFERRED}
          </p>
        )}
        <Sala
          libraryVersion={libraryVersion}
          onHolding={setHoldingPhoto}
          importPanel={<ImportPanel onImported={() => setLibraryVersion((v) => v + 1)} onBusy={setImporting} />}
        />
      </main>
    </ErrorBoundary>
  )
}
