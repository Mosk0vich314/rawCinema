// The bare working screen of stage 1: open a RAW photo, pick a look, see it at half size, export the full-resolution
// JPEG and hand it to the phone's share sheet (or download it). The screens are designed with the user in a later
// stage; this one only has to work with a thumb on a phone.

import { useEffect, useId, useRef, useState } from 'react'
import type { ChangeEvent, CSSProperties } from 'react'
import { db } from '../data/db'
import { createLookRecipes, NO_LOOK, type LookRecipe } from '../data/lookRecipes'
import { groupLooks, type Look } from '../domain/look/look'
import { messageOf, usePhotoSession } from './sala/usePhotoSession'

const control: CSSProperties = { display: 'block', width: '100%', minHeight: 44, boxSizing: 'border-box', fontSize: 16 }

/** onHolding: told whether a photo is open or an export runs, which a reload into a new version would lose. */
export function Workbench({ libraryVersion = 0, onHolding }: { libraryVersion?: number; onHolding?: (holding: boolean) => void }) {
  const selectId = useId()
  const session = usePhotoSession()
  const { photo, busy, progress, error, exported, toShare, canvasKey, canvasRef } = session
  const inputRef = useRef<HTMLInputElement>(null)
  /** Recipes of the looks, forgotten when the library changes: an import can change a film profile under a look. */
  const [recipes] = useState(createLookRecipes)
  const [looks, setLooks] = useState<Look[]>([])
  const [lookId, setLookId] = useState('')
  const [lookRecipe, setLookRecipe] = useState<LookRecipe>(NO_LOOK)
  /** What went wrong outside the photo session: reading the looks or building a look's recipe. */
  const [lookError, setLookError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    recipes.clear()
    db.getLooks()
      .then((all) => live && setLooks(all))
      .catch((e) => live && setLookError(messageOf(e)))
    return () => {
      live = false
    }
  }, [libraryVersion, recipes])

  const look = looks.find((l) => l.id === lookId) ?? null

  const holding = photo !== null || busy !== null
  useEffect(() => {
    onHolding?.(holding)
  }, [holding, onHolding])

  useEffect(() => {
    let live = true
    recipes
      .get(look)
      .then((r) => live && setLookRecipe(r))
      .catch((e) => live && setLookError(messageOf(e)))
    return () => {
      live = false
    }
  }, [look, recipes])

  const recipeRef = useRef(lookRecipe.recipe)
  recipeRef.current = lookRecipe.recipe
  session.onRestored(() => session.draw(recipeRef.current))

  useEffect(() => {
    if (photo) session.draw(lookRecipe.recipe)
    // session.draw only reads refs and sets state, so it is not a dependency.
  }, [lookRecipe, photo])

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = '' // lets the same file be chosen again
    if (!file) return
    setLookError(null)
    await session.open(file)
  }

  async function onExport() {
    if (!photo) return
    setLookError(null)
    let recipe
    try {
      recipe = (await recipes.get(look)).recipe
    } catch (e) {
      setLookError(`Esportazione non riuscita. ${messageOf(e)}`)
      return
    }
    await session.exportJpeg(recipe, look?.title ?? null, { afterRestore: () => session.draw(recipeRef.current) })
  }

  const notes = [...(look ? lookRecipe.notes : []), ...(photo?.cameraNote ? [photo.cameraNote] : [])]

  return (
    <section aria-label="Sviluppo" style={{ display: 'grid', gap: 12 }}>
      <button type="button" style={control} disabled={busy !== null} onClick={() => inputRef.current?.click()}>
        Apri foto
      </button>
      <input ref={inputRef} type="file" hidden aria-label="File RAW da aprire" onChange={onFile} />
      <div>
        <label htmlFor={selectId}>Look</label>
        <select id={selectId} style={control} value={lookId} disabled={busy !== null} onChange={(e) => setLookId(e.currentTarget.value)}>
          <option value="">Nessun look</option>
          {groupLooks(looks).map(({ group, looks: inGroup }) => (
            <optgroup key={group} label={group || 'Altri look'}>
              {inGroup.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.year === null ? l.title : `${l.year} · ${l.title}`}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
      {photo && <p style={{ margin: 0, overflowWrap: 'anywhere' }}>Foto: {photo.name}</p>}
      <canvas key={canvasKey} ref={canvasRef} style={{ display: photo ? 'block' : 'none', width: '100%', height: 'auto' }} />
      <button type="button" style={control} disabled={!photo || busy !== null} onClick={onExport}>
        Esporta JPEG
      </button>
      {busy === 'open' && <p role="status">Apertura della foto in corso…</p>}
      {busy === 'export' && (
        <p role="status">
          Esportazione in corso: {Math.round(progress * 100)} %
          <progress value={progress} max={1} style={{ display: 'block', width: '100%' }} />
        </p>
      )}
      {exported && busy === null && <p role="status" style={{ overflowWrap: 'anywhere' }}>JPEG pronto: {exported}</p>}
      {toShare && (
        <button type="button" style={control} onClick={session.shareAgain}>
          Condividi il JPEG
        </button>
      )}
      {(error ?? lookError) && (
        <p role="alert" style={{ overflowWrap: 'anywhere' }}>
          {error ?? lookError}
        </p>
      )}
      {notes.map((n) => (
        <p key={n} style={{ margin: 0, overflowWrap: 'anywhere' }}>
          {n}
        </p>
      ))}
    </section>
  )
}
