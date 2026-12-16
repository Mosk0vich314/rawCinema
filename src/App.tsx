import { useState } from 'react'
import { ImportPanel } from './ui/ImportPanel'
import { Workbench } from './ui/Workbench'

export function App() {
  // Bumped after each import so that the workbench reloads the stored looks.
  const [libraryVersion, setLibraryVersion] = useState(0)
  return (
    <main>
      <h1>rawCinema</h1>
      <Workbench libraryVersion={libraryVersion} />
      <ImportPanel onImported={() => setLibraryVersion((v) => v + 1)} />
    </main>
  )
}
