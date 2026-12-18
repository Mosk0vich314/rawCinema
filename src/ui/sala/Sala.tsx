// The sala di proiezione: the open photo, the film strip of its looks, the card of the frame in the middle, Intensità,
// the reel list and the export. Opening, preview and export of the photo are usePhotoSession's; the frames are the
// strip renderer's; this screen holds the selection and wires them together.

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, ReactNode } from 'react'
import { db } from '../../data/db'
import { createLookRecipes, NO_LOOK, type LookRecipe } from '../../data/lookRecipes'
import type { CameraTransform } from '../../domain/dcp/cameraTransform'
import type { Look } from '../../domain/look/look'
import { frameOfLook, framesOf, reelsOf, startReel } from '../../domain/look/reels'
import { scaleRecipe } from '../../domain/recipe/variants'
import type { SourceImage } from '../../engine/gl/renderer'
import { frameSize, reduceFraming } from '../../engine/thumb/reduce'
import { createStripRenderer, type StripRenderer, type StripTimings } from '../../engine/thumb/stripRenderer'
import { FilmStrip } from './FilmStrip'
import { LookCard } from './LookCard'
import { PhotoStage } from './PhotoStage'
import { Readout } from './Readout'
import { ReelSheet } from './ReelSheet'
import { messageOf, usePhotoSession } from './usePhotoSession'
import './sala.css'

/** How long the strip must rest on a frame before its look goes on the photo, in ms. */
export const REST_MS = 150

/** Height of a strip frame in CSS pixels; its width follows the framing's aspect. */
const FRAME_HEIGHT = 84
/** CSS pixels between two frames, as in FilmStrip. */
const FRAME_GAP = 6
/** localStorage key of the name of the reel last shown. */
const REEL_KEY = 'rawcinema.reel'
/** How often the open readout reads the strip's timings, in ms. */
const READOUT_EVERY_MS = 500

const NO_TIMINGS: StripTimings = { firstFrameMs: null, visibleMs: null, reelMs: null, frames: 0, frameWidth: 0, frameHeight: 0, contextLosses: 0 }

function rememberedReel(): string | null {
  try {
    return localStorage.getItem(REEL_KEY)
  } catch {
    return null // storage refused (private mode): start on the first reel
  }
}

function rememberReel(name: string): void {
  try {
    localStorage.setItem(REEL_KEY, name)
  } catch {
    // storage refused: the reel is simply not remembered
  }
}

/**
 * libraryVersion: bumped after each import, reloads the stored looks. onHolding: told whether a photo is open or an
 * export runs, which a reload into a new version would lose. importPanel: the library, shown while no photo is open
 * when "Libreria" is pressed, and by itself as long as no look is stored.
 *
 * Before a photo is open the screen is the sala with the lights off: where the photo will be, a dark screen that opens
 * the picker when touched; an empty strip; the reel in the card's place; "Libreria" where "Esporta" will be.
 */
export function Sala({ libraryVersion = 0, onHolding, importPanel }: { libraryVersion?: number; onHolding?: (holding: boolean) => void; importPanel?: ReactNode }) {
  const intensityId = useId()
  const session = usePhotoSession()
  const { photo, preview, busy, progress, error, exported, toShare } = session
  const inputRef = useRef<HTMLInputElement>(null)
  const reelButtonRef = useRef<HTMLButtonElement>(null)
  /** Recipes of the looks, forgotten when the library changes: an import can change a film profile under a look. */
  const [recipes] = useState(createLookRecipes)
  const [looks, setLooks] = useState<Look[]>([])
  /** The stored looks have been read at least once: only then does an empty library say that nothing is imported. */
  const [loaded, setLoaded] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [reelIndex, setReelIndex] = useState(-1)
  /** The frame in the middle of the strip; the card shows it at once. */
  const [centre, setCentre] = useState(0)
  /** The current look: the centre frame once the strip has rested on it for REST_MS. Photo and export use it. */
  const [applied, setApplied] = useState<Look | null>(null)
  /** The look whose recipe has arrived for the photo (null: the original), and that recipe. */
  const [shown, setShown] = useState<{ lookId: string | null; lookRecipe: LookRecipe }>({ lookId: null, lookRecipe: NO_LOOK })
  const [intensity, setIntensity] = useState(100)
  /** What went wrong outside the photo session: reading the looks or building a look's recipe. */
  const [lookError, setLookError] = useState<string | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [readoutOpen, setReadoutOpen] = useState(false)
  const [timings, setTimings] = useState<StripTimings>(NO_TIMINGS)
  /** Milliseconds taken to reduce the open photo to frame size (frameSize and reduceFraming); null before the first. */
  const [reduceMs, setReduceMs] = useState<number | null>(null)
  /** The frames' bitmaps by index, as the strip renderer hands them over. */
  const [bitmaps, setBitmaps] = useState<ReadonlyMap<number, ImageBitmap>>(() => new Map())
  /** Width / height of the open photo's framing, which the strip frames follow. */
  const [aspect, setAspect] = useState(4 / 3)

  // Another photo: Intensità back to 100 and the frames in its aspect, before anything draws it.
  const [seenPhoto, setSeenPhoto] = useState(photo)
  if (photo !== seenPhoto) {
    setSeenPhoto(photo)
    setIntensity(100)
    if (preview) setAspect(preview.crop.width / preview.crop.height)
  }

  const reels = useMemo(() => reelsOf(looks), [looks])
  const reel = reels[reelIndex] ?? null
  const frames = useMemo(() => framesOf(reel), [reel])
  const frameWidth = Math.round(FRAME_HEIGHT * aspect)

  // Read by the strip and the loader outside the render that set them.
  const appliedRef = useRef(applied)
  appliedRef.current = applied
  const framesRef = useRef(frames)
  framesRef.current = frames
  const centreRef = useRef(centre)
  centreRef.current = centre
  const frameWidthRef = useRef(frameWidth)
  frameWidthRef.current = frameWidth

  const stripRef = useRef<StripRenderer | null>(null)
  /** The open photo reduced to frame size, kept to rebuild the strip after an export. */
  const reducedRef = useRef<{ image: SourceImage; camera: CameraTransform | null } | null>(null)
  /** The frames the strip renderer was last given. */
  const stripFramesRef = useRef<(Look | null)[] | null>(null)
  const exportingRef = useRef(false)
  /** Context losses of the strip renderers already destroyed (one is made again after each export). */
  const pastLossesRef = useRef(0)

  useEffect(() => {
    let live = true
    recipes.clear()
    db.getLooks()
      .then((all) => {
        if (!live) return
        const next = reelsOf(all)
        const index = startReel(next, rememberedReel())
        setLooks(all)
        setLoaded(true)
        setReelIndex(index)
        setCentre(frameOfLook(next[index] ?? null, appliedRef.current?.id ?? null))
      })
      .catch((e) => live && setLookError(messageOf(e)))
    return () => {
      live = false
    }
  }, [libraryVersion, recipes])

  const reelName = reel?.name ?? null
  useEffect(() => {
    if (reelName !== null) rememberReel(reelName)
  }, [reelName])

  useEffect(() => {
    const timer = window.setTimeout(() => setApplied(frames[centre] ?? null), REST_MS)
    return () => clearTimeout(timer)
  }, [frames, centre])

  useEffect(() => {
    let live = true
    recipes
      .get(applied)
      .then((lookRecipe) => {
        if (!live) return
        setShown({ lookId: applied?.id ?? null, lookRecipe })
        setLookError(null)
      })
      .catch((e) => live && setLookError(messageOf(e)))
    return () => {
      live = false
    }
  }, [applied, recipes])

  const holding = photo !== null || busy !== null
  useEffect(() => {
    onHolding?.(holding)
  }, [holding, onHolding])

  /** Frames either side of the centre that fit in half the screen: the ones the readout counts as visible. */
  const inView = () => Math.ceil((window.innerWidth || 412) / 2 / (frameWidthRef.current + FRAME_GAP))

  /** Gives the strip renderer (made if there is none) the reduced photo and the current reel. */
  function startStrip(): void {
    const reduced = reducedRef.current
    if (!reduced) return
    let strip = stripRef.current
    if (!strip) {
      const made = createStripRenderer({ recipes })
      made.onFrame((index, bitmap) => {
        if (stripRef.current !== made) return // a destroyed strip renderer reporting its last frames
        setBitmaps((old) => {
          const next = new Map(old)
          if (bitmap) next.set(index, bitmap)
          else next.delete(index)
          return next
        })
      })
      stripRef.current = strip = made
    }
    strip.setPhoto(reduced.image, reduced.camera)
    strip.setReel(framesRef.current, centreRef.current, inView())
    stripFramesRef.current = framesRef.current
  }

  /** Frees the strip renderer's WebGL context and every bitmap. */
  function stopStrip(): void {
    const strip = stripRef.current
    stripRef.current = null
    stripFramesRef.current = null
    if (strip) pastLossesRef.current += strip.timings().contextLosses
    strip?.destroy()
    setBitmaps(new Map())
  }

  // A new photo: a new reduced copy for the strip.
  useEffect(() => {
    if (!photo || !preview) return
    const started = performance.now()
    const [w, h] = frameSize(preview.crop, FRAME_HEIGHT, window.devicePixelRatio || 1)
    reducedRef.current = { image: reduceFraming(preview, w, h), camera: photo.camera }
    setReduceMs(performance.now() - started)
    startStrip()
    // Only a new photo makes a new copy; the preview changes alone after an export.
  }, [photo])

  // A new reel (picked, or reloaded after an import): before the browser paints, so no old bitmap shows on it.
  useLayoutEffect(() => {
    const strip = stripRef.current
    if (!strip || stripFramesRef.current === frames) return
    strip.setReel(frames, centreRef.current, inView())
    stripFramesRef.current = frames
  }, [frames])

  useEffect(() => {
    stripRef.current?.setCentre(centre)
  }, [centre])

  useEffect(
    () => () => {
      const strip = stripRef.current
      stripRef.current = null
      strip?.destroy()
    },
    [],
  )

  useEffect(() => {
    if (!readoutOpen) return
    // The readout counts the context losses of the whole session, across the strip renderers made after exports.
    const read = () => {
      const now = stripRef.current?.timings() ?? NO_TIMINGS
      setTimings({ ...now, contextLosses: pastLossesRef.current + now.contextLosses })
    }
    read()
    const timer = window.setInterval(read, READOUT_EVERY_MS)
    return () => clearInterval(timer)
  }, [readoutOpen])

  const stageRecipe = useMemo(() => scaleRecipe(shown.lookRecipe.recipe, intensity / 100), [shown, intensity])

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = '' // lets the same file be chosen again
    if (!file) return
    setLookError(null)
    await session.open(file)
  }

  async function onExport() {
    // A second tap while the recipe is fetched, before the session is busy, must not start a second export.
    if (!photo || exportingRef.current) return
    exportingRef.current = true
    setLookError(null)
    try {
      let recipe
      try {
        recipe = scaleRecipe((await recipes.get(applied)).recipe, intensity / 100)
      } catch (e) {
        setLookError(`Esportazione non riuscita. ${messageOf(e)}`)
        return
      }
      // The session draws the preview again itself; the strip comes back once the preview is.
      await session.exportJpeg(recipe, applied?.title ?? null, { beforeDecode: stopStrip, afterRestore: startStrip })
    } finally {
      exportingRef.current = false
    }
  }

  function pickReel(index: number) {
    setSheetOpen(false)
    setReelIndex(index)
    setCentre(frameOfLook(reels[index] ?? null, applied?.id ?? null))
    reelButtonRef.current?.focus()
  }

  function closeSheet() {
    setSheetOpen(false)
    reelButtonRef.current?.focus()
  }

  const cardLook = frames[centre] ?? null
  const cardLookId = cardLook?.id ?? null
  const notes = [...(cardLookId === shown.lookId ? shown.lookRecipe.notes : []), ...(photo?.cameraNote ? [photo.cameraNote] : [])]
  const openPicker = () => inputRef.current?.click()
  /** With no look stored there is nothing else to show, so the library shows without being asked. */
  const libraryForced = loaded && reels.length === 0
  const libraryShown = libraryOpen || libraryForced
  // Once shown for an empty library it stays open after the import that fills it, so that the import's report is read.
  useEffect(() => {
    if (libraryForced) setLibraryOpen(true)
  }, [libraryForced])

  return (
    <div className="sala">
      <header className="sala-top">
        {photo ? (
          <button type="button" aria-label="Apri un'altra foto" disabled={busy !== null} onClick={openPicker}>
            ‹ Apri
          </button>
        ) : (
          <span />
        )}
        <h1>
          <button type="button" aria-expanded={readoutOpen} onClick={() => setReadoutOpen((open) => !open)}>
            rawCinema
          </button>
        </h1>
      </header>
      <input ref={inputRef} type="file" hidden aria-label="File RAW da aprire" onChange={onFile} />
      {/* Mounted, hidden, before the first photo: the session draws the photo on its canvas while opening it.
          aria-busy: the photo does not show the centre frame's look yet. */}
      <div role="img" hidden={!photo} aria-label={photo ? `Foto: ${photo.name}` : undefined} aria-busy={cardLookId !== shown.lookId}>
        <PhotoStage session={session} recipe={stageRecipe} dipKey={shown.lookId ?? ''} original={NO_LOOK.recipe} />
      </div>
      {!photo && (
        <button type="button" className="sala-screen" aria-label="Apri una foto" disabled={busy !== null} onClick={openPicker}>
          <span className="sala-screen-plus" aria-hidden="true">
            +
          </span>
          <span className="sala-screen-title">Apri una foto</span>
          <span className="sala-screen-hint">dalla galleria, in formato ARW</span>
        </button>
      )}
      {photo ? (
        <FilmStrip frames={frames} bitmaps={bitmaps} centre={centre} onCentre={setCentre} frameWidth={frameWidth} frameHeight={FRAME_HEIGHT} />
      ) : (
        <div className="sala-strip-empty" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
          <i />
        </div>
      )}
      <div className="sala-scroll">
        {readoutOpen && <Readout timings={timings} reduceMs={reduceMs} />}
        {busy === 'open' && (
          <p role="status" className="sala-status">
            Apertura della foto in corso…
          </p>
        )}
        {busy === 'export' && (
          <p role="status" className="sala-status">
            Esportazione in corso: {Math.round(progress * 100)} %
            <progress value={progress} max={1} />
          </p>
        )}
        {exported && busy === null && (
          <p role="status" className="sala-status">
            JPEG pronto: {exported}
          </p>
        )}
        {toShare && (
          <button type="button" className="sala-action" onClick={session.shareAgain}>
            Condividi il JPEG
          </button>
        )}
        {(error ?? lookError) && (
          <p role="alert" className="sala-status sala-alert">
            {error ?? lookError}
          </p>
        )}
        {photo ? (
          <LookCard look={cardLook} notes={notes} />
        ) : (
          <div className="sala-empty">
            {reel && !libraryShown && (
              <section className="sala-card" aria-label="In sala">
                <p className="sala-card-year">IN SALA</p>
                <h2 className="sala-card-title">{reel.name}</h2>
                <p className="sala-empty-note">
                  {reel.looks.length === 1 ? '1 look pronto' : `${reel.looks.length} look pronti`}. La pellicola si riempie appena apri una foto.
                </p>
              </section>
            )}
            {/* Kept mounted while hidden: an import that runs goes on, with its progress, when the library is closed. */}
            <div hidden={!libraryShown}>{importPanel}</div>
          </div>
        )}
      </div>
      {photo && (
        <div className="sala-intensity">
          <label htmlFor={intensityId}>Intensità</label>
          <input id={intensityId} type="range" min={0} max={100} value={intensity} onChange={(e) => setIntensity(Number(e.currentTarget.value))} />
          <output htmlFor={intensityId}>{intensity}</output>
        </div>
      )}
      <footer className="sala-bottom">
        <button ref={reelButtonRef} type="button" aria-haspopup="dialog" disabled={!reel} onClick={() => setSheetOpen(true)}>
          {reel ? (
            <>
              {reel.name}
              <span aria-hidden="true"> ▾</span>
            </>
          ) : (
            'Nessuna bobina'
          )}
        </button>
        {photo ? (
          <button type="button" disabled={busy !== null} onClick={onExport}>
            Esporta
          </button>
        ) : (
          <button type="button" aria-expanded={libraryShown} disabled={libraryForced} onClick={() => setLibraryOpen((open) => !open)}>
            Libreria
          </button>
        )}
      </footer>
      {sheetOpen && reel && <ReelSheet reels={reels} current={reelIndex} onPick={pickReel} onClose={closeSheet} />}
    </div>
  )
}
