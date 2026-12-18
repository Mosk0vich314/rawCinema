import { useEffect, useState } from 'react'
import type { ChangeEvent } from 'react'
import { db } from '../data/db'
import { importFiles } from '../data/importFiles'
import type { ImportReport } from '../data/importFiles'
import './library.css'

const LABEL = 'Importa profili, look e profilo fotocamera'

/** One line of the library: what it needs, and what is stored of it once something is. */
function Step({ index, name, done, stored, missing }: { index: number; name: string; done: boolean; stored: string; missing: string }) {
  return (
    <li data-done={done}>
      <span className="library-mark" aria-hidden="true">
        {done ? '✓' : index}
      </span>
      <span className="library-step">
        <span className="library-name">{name}</span>
        <span className="library-detail">{done ? stored : missing}</span>
      </span>
    </li>
  )
}

/**
 * The library: what is stored on the device (film profiles, looks, camera profile) as three steps with their marks,
 * and one button that takes any of the files. Its title is "Prepara la sala" until profiles and looks are both there.
 * onImported: called after each import that completed, so that other parts of the screen reload what is stored.
 * onBusy: told whether an import runs.
 */
export function ImportPanel({ onImported, onBusy }: { onImported?: () => void; onBusy?: (busy: boolean) => void } = {}) {
  const [stored, setStored] = useState<{ profiles: number; looks: number; corrections: number; cameras: number } | null>(null)
  const missingCamera = stored !== null && stored.cameras === 0
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [report, setReport] = useState<ImportReport | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  const busy = progress !== null
  useEffect(() => {
    onBusy?.(busy)
  }, [busy, onBusy])

  // Imports add to what is stored, so the totals are what tells the user that an earlier import is still there.
  const refreshStored = () => db.counts().then(setStored)
  useEffect(() => {
    void refreshStored().catch(() => {})
  }, [])

  async function onChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const files = Array.from(input.files ?? [])
    input.value = '' // lets the same files be chosen again
    if (files.length === 0) return
    setReport(null)
    setFailure(null)
    setProgress({ done: 0, total: files.length })
    try {
      const result = await importFiles(files, (done, total) => setProgress({ done, total }))
      await refreshStored() // before the report, so the hint and the counts change together
      setReport(result)
      onImported?.()
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e))
    } finally {
      setProgress(null)
    }
  }

  const ready = stored !== null && stored.profiles > 0 && stored.looks > 0

  return (
    <section aria-label="Importazione" className="library">
      <h2 className="library-title">{ready ? 'Libreria' : 'Prepara la sala'}</h2>
      <p className="library-sub">I file restano su questo dispositivo.</p>
      {stored && (
        <ol className="library-steps">
          <Step index={1} name="Pellicole RNI" done={stored.profiles > 0} stored={`${stored.profiles} profili pellicola`} missing="Lo zip dei profili RNI" />
          <Step
            index={2}
            name="I tuoi look"
            done={stored.looks > 0}
            stored={`${stored.looks} look, ${stored.corrections} correzioni`}
            missing="Lo zip dei preset esportato da Lightroom"
          />
          <Step index={3} name="Profilo della fotocamera" done={stored.cameras > 0} stored="Importato" missing="Il file .dcp della fotocamera" />
        </ol>
      )}
      {/* No accept filter: Android's picker hides .dcp and .xmp (types it does not know) behind a search when
          one is set. Files of any other kind are counted as ignored by the import. */}
      <label className="library-pick" data-disabled={progress !== null}>
        <span>Scegli i file</span>
        <input type="file" multiple aria-label={LABEL} disabled={progress !== null} onChange={onChange} />
      </label>
      <p className="library-hint">Zip o file singoli, anche tutti insieme.</p>
      {progress && (
        <p role="status">
          Importazione in corso: {progress.done} di {progress.total}
        </p>
      )}
      {failure && <p role="alert">Importazione non riuscita: {failure}</p>}
      {report && <p>Ultima importazione</p>}
      {report && (
        <ul>
          <li>Profili pellicola: {report.profiles}</li>
          <li>Look aggiunti: {report.looksAdded}</li>
          <li>Look aggiornati: {report.looksRefreshed}</li>
          <li>Look modificati mantenuti: {report.looksKept}</li>
          <li>Profili fotocamera: {report.cameras}</li>
          <li>File ignorati: {report.skipped}</li>
          {report.errors.length > 0 && (
            <li>
              File non letti: {report.errors.length}
              <ul>
                {report.errors.map((message) => (
                  <li key={message}>{message}</li>
                ))}
              </ul>
            </li>
          )}
        </ul>
      )}
      {missingCamera && <p>Manca il profilo Adobe della fotocamera: i colori di base saranno approssimati.</p>}
    </section>
  )
}
