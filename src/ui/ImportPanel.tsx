import { useEffect, useState } from 'react'
import type { ChangeEvent } from 'react'
import { db } from '../data/db'
import { importFiles } from '../data/importFiles'
import type { ImportReport } from '../data/importFiles'

const LABEL = 'Importa profili, look e profilo fotocamera'

/**
 * onImported: called after each import that completed, so that other parts of the screen reload what is stored.
 * onBusy: told whether an import runs.
 */
export function ImportPanel({ onImported, onBusy }: { onImported?: () => void; onBusy?: (busy: boolean) => void } = {}) {
  const [missingCamera, setMissingCamera] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [report, setReport] = useState<ImportReport | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  const busy = progress !== null
  useEffect(() => {
    onBusy?.(busy)
  }, [busy, onBusy])

  const refreshCamera = () => db.countCameras().then((n) => setMissingCamera(n === 0))
  useEffect(() => {
    void refreshCamera().catch(() => {})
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
      await refreshCamera() // before the report, so the hint and the counts change together
      setReport(result)
      onImported?.()
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e))
    } finally {
      setProgress(null)
    }
  }

  return (
    <section aria-label="Importazione">
      <label>
        {LABEL}
        <input type="file" accept=".zip,.xmp,.dcp" multiple disabled={progress !== null} onChange={onChange} />
      </label>
      {progress && (
        <p role="status">
          Importazione in corso: {progress.done} di {progress.total}
        </p>
      )}
      {failure && <p role="alert">Importazione non riuscita: {failure}</p>}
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
