// The sala di proiezione: the open photo, the film strip of its looks, the card of the frame in the middle, Intensità,
// the reel list and the shelf of film stocks; and its two other modes, the banco di sviluppo, which edits the look on
// the photo, and the moviola, which gives the export its cinema shape and runs it.
// Opening, preview and export of the photo are usePhotoSession's; the frames are the strip renderer's; the drafts are
// useDrafts'; this screen holds the selection and wires them together.

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, ReactNode } from 'react'
import { db } from '../../data/db'
import { createDraftRecipes, createLookRecipes, NO_LOOK, type LookRecipe } from '../../data/lookRecipes'
import { cardDiffers, draftOf, isChanged, lookOfDraft, ORIGINALE } from '../../domain/banco/draft'
import type { CameraTransform } from '../../domain/dcp/cameraTransform'
import { captionText, isNeutralFrame } from '../../domain/frame/frame'
import { OWN_GROUP, type Look } from '../../domain/look/look'
import { frameOfLook, framesOf, reelsOf, startReel } from '../../domain/look/reels'
import { shelfOf } from '../../domain/look/shelf'
import { scaleRecipe, stackRecipes } from '../../domain/recipe/variants'
import type { SourceImage } from '../../engine/gl/renderer'
import { frameSize, reduceFraming } from '../../engine/thumb/reduce'
import { createStripRenderer, type StripRenderer, type StripTimings } from '../../engine/thumb/stripRenderer'
import { Banco, BancoTopBar } from '../banco/Banco'
import { SaveSheet, type SaveAction } from '../banco/SaveSheet'
import { FrameStage } from '../fotogramma/FrameStage'
import { Moviola, MoviolaTopBar } from '../fotogramma/Moviola'
import { useFrame, type FrameImage } from '../fotogramma/useFrame'
import { FilmStrip } from './FilmStrip'
import { LookCard } from './LookCard'
import { OverChip } from './OverChip'
import { PhotoStage } from './PhotoStage'
import { Readout } from './Readout'
import { ReelSheet } from './ReelSheet'
import { ShelfSheet } from './ShelfSheet'
import { StockLabel } from './StockLabel'
import { saveFromBanco, useBanco } from './useBanco'
import { useDrafts } from './useDrafts'
import { useEditedLook } from './useEditedLook'
import { useMoviola } from './useMoviola'
import { useOver } from './useOver'
import { messageOf, usePhotoSession, type ExportShape, type WhiteBalance } from './usePhotoSession'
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
/** The greatest height of the moviola's stage, as a CSS length. */
const MOVIOLA_PHOTO_MAX = '44dvh'
/** Export pixels per preview pixel of a RAW, whose preview is the half-size decode. */
const RAW_PREVIEW_SCALE = 2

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
  const shelfButtonRef = useRef<HTMLButtonElement>(null)
  /** Recipes of the looks, forgotten when the library changes: an import can change a film profile under a look. */
  const [recipes] = useState(createLookRecipes)
  const [looks, setLooks] = useState<Look[]>([])
  /** The stored looks have been read at least once: only then does an empty library say that nothing is imported. */
  const [loaded, setLoaded] = useState(false)
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [reelIndex, setReelIndex] = useState(-1)
  /** The frame in the middle of the strip; the card shows it at once. */
  const [centre, setCentre] = useState(0)
  /** The current look: the centre frame once the strip has rested on it for REST_MS, or the stock. Photo, export and
   *  banco use it. */
  const [applied, setApplied] = useState<Look | null>(null)
  /** The film stock picked on the shelf, on the photo instead of the centre frame until the strip moves or a reel is
   *  picked. */
  const [stock, setStock] = useState<Look | null>(null)
  /** The look whose saved recipe has arrived (null: the original), and that recipe. */
  const [shown, setShown] = useState<{ look: Look | null; lookId: string | null; lookRecipe: LookRecipe }>({ look: null, lookId: null, lookRecipe: NO_LOOK })
  const [intensity, setIntensity] = useState(100)
  /** What went wrong outside the photo session: reading the looks or building a look's recipe. */
  const [lookError, setLookError] = useState<string | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [shelfOpen, setShelfOpen] = useState(false)
  const [readoutOpen, setReadoutOpen] = useState(false)
  const [timings, setTimings] = useState<StripTimings>(NO_TIMINGS)
  /** Milliseconds taken to reduce the open photo to frame size (frameSize and reduceFraming); null before the first. */
  const [reduceMs, setReduceMs] = useState<number | null>(null)
  /** The frames' bitmaps by index, as the strip renderer hands them over. */
  const [bitmaps, setBitmaps] = useState<ReadonlyMap<number, ImageBitmap>>(() => new Map())
  /** Width / height of the open photo's framing, which the strip frames follow. */
  const [aspect, setAspect] = useState(4 / 3)
  /** Recipes of drafts: the film profile read and its table decoded once while only sliders move. */
  const [draftRecipes] = useState(createDraftRecipes)
  const drafts = useDrafts((e) => setLookError(messageOf(e)))
  /** The banco open: the editor takes the place of the strip, the card, Intensità and the bottom bar. */
  const bancoMode = useBanco({ libraryVersion, onLeave: () => onLeftBanco(), onError: (e) => setLookError(messageOf(e)) })
  const banco = bancoMode.open
  /** The white balance was changed in this visit to the banco: the strip follows it on leaving. */
  const wbChangedRef = useRef(false)
  /** The moviola open: the export's shape takes the place of the strip, the card, Intensità and the bottom bar, and
   *  the photo shows the kept area; closing it puts the camera's framing back. */
  const moviolaMode = useMoviola({ onLeave: () => session.setArea(null) })
  const moviola = moviolaMode.open

  // Another photo: Intensità back to 100 and the frames in its aspect, before anything draws it.
  const [seenPhoto, setSeenPhoto] = useState(photo)
  if (photo !== seenPhoto) {
    setSeenPhoto(photo)
    setIntensity(100)
    if (preview) setAspect(preview.crop.width / preview.crop.height)
  }

  const reels = useMemo(() => reelsOf(looks), [looks])
  const shelf = useMemo(() => shelfOf(looks), [looks])
  const reel = reels[reelIndex] ?? null
  const frames = useMemo(() => framesOf(reel), [reel])
  const frameWidth = Math.round(FRAME_HEIGHT * aspect)

  // Read by the strip and the loader outside the render that set them.
  const appliedRef = useRef(applied)
  appliedRef.current = applied
  const stockRef = useRef(stock)
  stockRef.current = stock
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
  /** The stock on top of the look (over), drawn over the photo, the strip frames, "Prima" and the export. */
  const { stacking, setStacking, over, setOver, top, topId, amount: overAmount, busy: overBusy, stripOver, tellStripNow } = useOver({
    recipes,
    intensity,
    stripRef,
    onError: (e) => setLookError(messageOf(e)),
    onTakenOff: () => setIntensity(100),
  })
  const overRef = useRef(over)
  overRef.current = over

  /**
   * Shows the stored looks: the remembered reel (or, with toItsReel, the reel holding lookId) centred on lookId's frame
   * ("Originale" when it is not there); apply puts that frame's look on the photo at once. When lookId is the stock on
   * the photo: if the shelf still holds it, the stock stays on, as stored now, and the centre stays where it was; if it
   * is still stored but no longer on the shelf (its family became a reel), its reel is shown centred on it and it is
   * applied; if it is gone, the centre stays where it was (within the reel's frames) and that frame is applied.
   * The stock on top becomes its stored copy, or comes off (Intensità back to 100) when it is gone.
   */
  function showLooks(all: Look[], lookId: string | null, options: { toItsReel?: boolean; apply?: boolean } = {}): void {
    const next = reelsOf(all)
    let index = startReel(next, rememberedReel())
    const onStock = lookId !== null && stockRef.current?.id === lookId
    const kept = onStock ? (shelfOf(all).flatMap((f) => f.looks).find((l) => l.id === lookId) ?? null) : null
    const moved = onStock && !kept && all.some((l) => l.id === lookId)
    const its = (options.toItsReel || moved) && lookId !== null ? next.findIndex((r) => r.looks.some((l) => l.id === lookId)) : -1
    if (its !== -1) index = its
    const nextFrames = framesOf(next[index] ?? null)
    const keepsCentre = kept !== null || (onStock && its === -1)
    const frame = keepsCentre ? Math.min(centreRef.current, nextFrames.length - 1) : frameOfLook(next[index] ?? null, lookId)
    setLooks(all)
    setLoaded(true)
    setReelIndex(index)
    setCentre(frame)
    setStock(kept)
    if (kept) setApplied(kept)
    else if (options.apply || onStock) setApplied(nextFrames[frame] ?? null)
    const overId = overRef.current?.id
    if (overId !== undefined) {
      const stored = all.find((l) => l.id === overId) ?? null
      setOver(stored)
      if (!stored) setIntensity(100)
    }
  }

  useEffect(() => {
    let live = true
    // An import can change a film profile under a look or a draft.
    recipes.clear()
    draftRecipes.forget()
    db.getLooks()
      .then((all) => live && showLooks(all, appliedRef.current?.id ?? null))
      .catch((e) => live && setLookError(messageOf(e)))
    return () => {
      live = false
    }
    // showLooks only calls setters.
  }, [libraryVersion, recipes, draftRecipes])

  const reelName = reel?.name ?? null
  useEffect(() => {
    if (reelName !== null) rememberReel(reelName)
  }, [reelName])

  // A stock on the photo holds the strip's frames off it.
  useEffect(() => {
    if (stock) return
    const timer = window.setTimeout(() => setApplied(frames[centre] ?? null), REST_MS)
    return () => clearTimeout(timer)
  }, [frames, centre, stock])

  useEffect(() => {
    let live = true
    recipes
      .get(applied)
      .then((lookRecipe) => {
        if (!live) return
        setShown({ look: applied, lookId: applied?.id ?? null, lookRecipe })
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
      const onTop = stripOver()
      if (onTop) made.setOver(onTop)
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
    // Intensità went back to 100 with the photo: the frames are drawn at that amount from the start.
    tellStripNow()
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

  // The look on the photo: the applied frame's draft when it has one, else its saved look. Until the recipe of the
  // applied frame is ready, the photo keeps the last one it had.
  const appliedKey = applied?.id ?? ORIGINALE
  const appliedDraft = drafts.drafts.get(appliedKey) ?? null
  const edited = useEditedLook(applied, appliedDraft, draftRecipes, (e) => setLookError(messageOf(e)))
  const ready = appliedDraft ? (edited?.base === applied ? edited : null) : shown.look === applied ? shown : null
  const onStageRef = useRef<{ lookId: string | null; lookRecipe: LookRecipe }>(shown)
  if (ready) onStageRef.current = ready
  const onStage = onStageRef.current
  // Intensità scales the look in the sala; the banco shows the draft at full strength. With a stock on top, the look
  // (or the draft) stays at full strength and Intensità mixes the stock over it, in the sala and the banco alike, at
  // the amount that belongs to the stock drawn (see useOver).
  const stageRecipe = useMemo(() => {
    const base = onStage.lookRecipe.recipe
    if (top) return stackRecipes(base, top.recipe, overAmount)
    return banco ? base : scaleRecipe(base, intensity / 100)
  }, [onStage, top, overAmount, intensity, banco])
  /** A press in the banco shows the saved look, under the stock on top at the same amount: what the edits changed. */
  const savedCompare = useMemo(
    () => ({ recipe: top ? stackRecipes(shown.lookRecipe.recipe, top.recipe, overAmount) : shown.lookRecipe.recipe, label: 'Prima' }),
    [shown, top, overAmount],
  )
  /** The draft the banco edits: the stored one, or a fresh copy of the look until the first change makes it a draft. */
  const freshDraft = useMemo(() => draftOf(applied, new Date().toISOString()), [applied])
  const bancoDraft = appliedDraft ?? freshDraft

  /** The export's title: the look's, "look + stock" with a stock on top (the file is then "<photo>-<look> + <stock>"),
   *  or the stock's alone on "Originale". */
  const exportTitle = [applied?.title, over?.title].filter((t): t is string => t !== undefined).join(' + ') || null
  /** The moviola's caption: that title with the year of the look on the photo (none when a stock alone gives it). */
  const caption = captionText(exportTitle, applied?.year ?? null)
  /** A title of spaces alone gives no caption: the switch follows the caption itself. */
  const hasCaption = caption !== null
  /** The preview as the moviola reads it, one object per preview. */
  const previewFrame = useMemo<FrameImage | null>(
    () =>
      preview && {
        width: preview.width,
        height: preview.height,
        crop: preview.crop,
        full: preview.full,
        scale: preview.full ? preview.full.width / preview.width : RAW_PREVIEW_SCALE,
      },
    [preview],
  )
  // While an export runs there is no preview: the last one stands, so that the moviola's stage keeps its shape.
  const heldFrameRef = useRef<FrameImage | null>(null)
  if (previewFrame) heldFrameRef.current = previewFrame
  const frame = useFrame(previewFrame ?? (busy === 'export' ? heldFrameRef.current : null), hasCaption, photo)
  /** The area the moviola keeps, which the photo shows while it is open. */
  const frameSource = moviola ? frame.source : null
  // Before the browser paints: the stage has just taken the new shape, and the photo must fill it in the same frame.
  useLayoutEffect(() => {
    if (!frameSource) return
    const now = session.area ?? preview?.crop
    const same = now && now.left === frameSource.left && now.top === frameSource.top && now.width === frameSource.width && now.height === frameSource.height
    if (!same) session.setArea(frameSource)
    // session.area and preview are read for the comparison only: a new one comes with a new layout.
  }, [frameSource])

  // The focus goes to the moviola's "‹ Sala" when it opens, and back to the bottom bar's "Esporta" when it closes.
  const moviolaBackRef = useRef<HTMLButtonElement>(null)
  const exportBarRef = useRef<HTMLButtonElement>(null)
  const moviolaSeenRef = useRef(moviola)
  useEffect(() => {
    if (moviolaSeenRef.current === moviola) return
    moviolaSeenRef.current = moviola
    const target = moviola ? moviolaBackRef.current : exportBarRef.current
    target?.focus()
  }, [moviola])

  // Another photo closes the moviola; the session has already put the new photo on its own framing.
  useEffect(() => {
    if (moviolaMode.open) moviolaMode.close()
    // Only a new photo closes it.
  }, [photo])

  function enterBanco() {
    if (moviola) return
    setApplied(stock ?? frames[centre] ?? null)
    wbChangedRef.current = false
    bancoMode.enter()
  }

  function onLeftBanco() {
    if (appliedDraft && !isChanged(appliedDraft, applied) && !cardDiffers(appliedDraft, applied)) drafts.drop(appliedKey)
    const reduced = reducedRef.current
    if (wbChangedRef.current && reduced) {
      // The frames follow the photo's new white balance now, not while the slider moved.
      reducedRef.current = { image: reduced.image, camera: session.camera }
      stripRef.current?.setPhoto(reduced.image, session.camera)
    }
    wbChangedRef.current = false
  }

  /** The photo session takes the new camera; PhotoStage redraws what is on screen with it. */
  function onWhiteBalance(wb: WhiteBalance | null) {
    session.setWhiteBalance(wb)
    wbChangedRef.current = true
  }

  async function onSaveAction(action: SaveAction) {
    bancoMode.closeSave()
    setLookError(null)
    try {
      const outcome = await saveFromBanco(action, bancoDraft, applied, stock ? OWN_GROUP : undefined)
      if (!outcome) return
      drafts.drop(appliedKey)
      showLooks(await db.getLooks(), outcome.lookId, { toItsReel: outcome.toItsReel, apply: true })
      if (outcome.leave) bancoMode.close()
    } catch (e) {
      // The card text typed in the sheet is part of the work: it waits in the draft for the next try.
      if (action.kind === 'new' || action.kind === 'update') drafts.set({ ...bancoDraft, card: action.card })
      setLookError(`Salvataggio non riuscito. ${messageOf(e)}`)
    }
  }

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = '' // lets the same file be chosen again
    if (!file) return
    setLookError(null)
    await session.open(file)
  }

  /** "Esporta" in the bottom bar: the moviola opens on the look the strip rests on, with the sheets closed. */
  function enterMoviola() {
    if (banco || !photo) return
    setApplied(stock ?? frames[centre] ?? null)
    setSheetOpen(false)
    setShelfOpen(false)
    moviolaMode.enter()
  }

  /** The moviola's "Esporta": the photo in the chosen shape; with nothing chosen, exactly the export of before. */
  async function onExport() {
    // A second tap while the recipe is fetched, before the session is busy, must not start a second export.
    if (!photo || exportingRef.current) return
    exportingRef.current = true
    setLookError(null)
    try {
      let recipe
      try {
        const draft = drafts.drafts.get(applied?.id ?? ORIGINALE)
        const lookRecipe = draft ? await draftRecipes.get(lookOfDraft(draft, applied)) : await recipes.get(applied)
        const onTop = over ? await recipes.get(over) : null
        recipe = onTop ? stackRecipes(lookRecipe.recipe, onTop.recipe, intensity / 100) : scaleRecipe(lookRecipe.recipe, intensity / 100)
      } catch (e) {
        setLookError(`Esportazione non riuscita. ${messageOf(e)}`)
        return
      }
      // The session draws the preview again itself; the strip comes back once the preview is.
      await session.exportJpeg(recipe, exportTitle, { beforeDecode: stopStrip, afterRestore: startStrip }, exportShape())
    } finally {
      exportingRef.current = false
    }
  }

  /** The shape the moviola's choice gives the file; undefined when it changes nothing, for the export of before. */
  function exportShape(): ExportShape | undefined {
    const { choice, disabledSizes } = frame
    const chosen = {
      ...choice,
      caption: choice.caption && hasCaption,
      // A size this file is too small for gives the full size, as the moviola shows.
      size: choice.size !== 'full' && disabledSizes.includes(choice.size) ? ('full' as const) : choice.size,
    }
    return isNeutralFrame(chosen) ? undefined : { frame: chosen, caption: chosen.caption ? caption : null }
  }

  function pickReel(index: number) {
    setSheetOpen(false)
    // With a stock on, the reel already shown keeps the strip where it was: the stock leaves and that frame goes on
    // after the rest.
    const keepsPlace = stock !== null && index === reelIndex
    setStock(null)
    setReelIndex(index)
    if (!keepsPlace) setCentre(frameOfLook(reels[index] ?? null, applied?.id ?? null))
    reelButtonRef.current?.focus()
  }

  function closeSheet() {
    setSheetOpen(false)
    reelButtonRef.current?.focus()
  }

  /** The strip moved, or its centre frame was tapped: the stock leaves and the centre frame goes on after the rest. */
  function onStripCentre(index: number) {
    setStock(null)
    setCentre(index)
  }

  /**
   * A box picked on the shelf. With the switch on, the stock goes on top of the look at full strength (a stock is not
   * put on top of itself: the box does nothing); the look, the stock under its label and the strip stay. With it off,
   * the stock goes on the photo at once instead of the look, and the stock on top comes off.
   */
  function pickStock(look: Look) {
    if (stacking) {
      if (look.id === applied?.id) return
      setOver(look)
      setIntensity(100)
      closeShelf()
      return
    }
    setStock(look)
    setApplied(look)
    takeOverOff()
    closeShelf()
  }

  /** The stock on top comes off; Intensità goes back to the look, at 100. */
  function takeOverOff() {
    if (!over) return
    setOver(null)
    setIntensity(100)
  }

  function closeShelf() {
    setShelfOpen(false)
    shelfButtonRef.current?.focus()
  }

  const cardLook = frames[centre] ?? null
  const cardLookId = cardLook?.id ?? null
  /** The photo shows the card's look, or the stock under its label (its draft, when it has one). */
  const showsCard = ready !== null && ready.lookId === (stock ? stock.id : cardLookId)
  const lookNotes = showsCard ? ready.lookRecipe.notes : []
  /** The look's notes, then those of the stock on top that the look's do not already say; only once the recipe on top
   *  is that of the stock the chip names, not the one before while it is read. */
  const overNotes = top && !overBusy ? top.notes.filter((n) => !lookNotes.includes(n)) : []
  const notes = [...lookNotes, ...overNotes, ...(photo?.cameraNote ? [photo.cameraNote] : [])]
  const alert = (error ?? lookError) && (
    <p role="alert" className="sala-status sala-alert">
      {error ?? lookError}
    </p>
  )
  /** The export's progress, its file and the share button, in the sala and in the moviola. */
  const exportStatus = (
    <>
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
    </>
  )
  const openPicker = () => inputRef.current?.click()
  /** With no look stored there is nothing else to show, so the library shows without being asked. */
  const libraryForced = loaded && reels.length === 0 && shelf.length === 0
  const libraryShown = libraryOpen || libraryForced
  // Once shown for an empty library it stays open after the import that fills it, so that the import's report is read.
  useEffect(() => {
    if (libraryForced) setLibraryOpen(true)
  }, [libraryForced])

  return (
    <div className="sala">
      {moviola ? (
        <MoviolaTopBar backRef={moviolaBackRef} onClose={moviolaMode.close} />
      ) : banco ? (
        <BancoTopBar draft={bancoDraft} base={applied} over={over?.title ?? null} onClose={bancoMode.close} onSave={bancoMode.openSave} />
      ) : (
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
      )}
      <input ref={inputRef} type="file" hidden aria-label="Foto da aprire" onChange={onFile} />
      {/* Mounted, hidden, before the first photo: the session draws the photo on its canvas while opening it.
          aria-busy: the photo does not show the centre frame's look, or the stock on top, yet. */}
      <div role="img" hidden={!photo} aria-label={photo ? `Foto: ${photo.name}` : undefined} aria-busy={!showsCard || overBusy}>
        {/* In the moviola the photo shows the kept area on a stage of the file's shape (laid out on the export image),
            and dragging it moves the cut, except while an export runs; elsewhere the stage is no box. */}
        <FrameStage layout={moviola ? frame.stage : null} caption={caption} maxHeight={MOVIOLA_PHOTO_MAX}>
          <PhotoStage
            session={session}
            recipe={stageRecipe}
            dipKey={`${onStage.lookId ?? ''}${topId ? ` + ${topId}` : ''}`}
            original={NO_LOOK.recipe}
            compare={banco ? savedCompare : undefined}
            maxHeight={banco ? '40dvh' : moviola ? MOVIOLA_PHOTO_MAX : undefined}
            pressDisabled={moviola}
            onDrag={moviola && frame.cutAxis && busy === null ? frame.drag : undefined}
            dragAxis={moviola ? (frame.cutAxis ?? undefined) : undefined}
          />
        </FrameStage>
      </div>
      {banco && (
        <>
          {alert}
          <Banco
            draft={bancoDraft}
            base={applied}
            notes={notes}
            whiteBalance={session.whiteBalance}
            asShot={photo?.asShot ?? null}
            developed={photo ? photo.source !== 'raw' : false}
            profiles={bancoMode.profiles}
            onDraft={drafts.set}
            onWhiteBalance={onWhiteBalance}
            onDiscard={() => drafts.drop(appliedKey)}
          />
          {bancoMode.saveOpen && (
            <SaveSheet
              draft={bancoDraft}
              base={applied}
              over={over?.title ?? null}
              onAction={onSaveAction}
              onCard={(card) => drafts.set({ ...bancoDraft, card, updatedAt: new Date().toISOString() })}
              onClose={bancoMode.closeSave}
            />
          )}
        </>
      )}
      {moviola && <Moviola frame={frame} hasCaption={hasCaption} busy={busy !== null} status={<>{alert}{exportStatus}</>} onExport={onExport} />}
      {!banco && !moviola && (
        <>
          {!photo && (
            <button type="button" className="sala-screen" aria-label="Apri una foto" disabled={busy !== null} onClick={openPicker}>
              <span className="sala-screen-plus" aria-hidden="true">
                +
              </span>
              <span className="sala-screen-title">Apri una foto</span>
              <span className="sala-screen-hint">dalla galleria: RAW o JPEG</span>
            </button>
          )}
          {photo ? (
            <FilmStrip
              frames={frames}
              bitmaps={bitmaps}
              centre={centre}
              onCentre={onStripCentre}
              frameWidth={frameWidth}
              frameHeight={FRAME_HEIGHT}
              dimmed={stock !== null}
            />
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
            {exportStatus}
            {alert}
            {photo && over && <OverChip look={over} onRemove={takeOverOff} />}
            {photo && stock ? (
              <StockLabel look={stock} notes={notes} modified={drafts.drafts.has(stock.id)} />
            ) : photo ? (
              <LookCard look={cardLook} notes={notes} modified={drafts.drafts.has(cardLookId ?? ORIGINALE)} />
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
              <label htmlFor={intensityId}>{over ? 'Intensità pellicola' : 'Intensità'}</label>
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
              <>
                {shelf.length > 0 && (
                  <button ref={shelfButtonRef} type="button" aria-haspopup="dialog" disabled={busy !== null} onClick={() => setShelfOpen(true)}>
                    Scaffale
                  </button>
                )}
                {/* Disabled until the stored drafts are read, so that a fresh draft never hides a stored one. */}
                <button type="button" disabled={busy !== null || !drafts.loaded} onClick={enterBanco}>
                  Banco
                </button>
                <button ref={exportBarRef} type="button" disabled={busy !== null} onClick={enterMoviola}>
                  Esporta
                </button>
              </>
            ) : (
              <button type="button" aria-expanded={libraryShown} disabled={libraryForced} onClick={() => setLibraryOpen((open) => !open)}>
                Libreria
              </button>
            )}
          </footer>
        </>
      )}
      {sheetOpen && reel && <ReelSheet reels={reels} current={reelIndex} onPick={pickReel} onClose={closeSheet} />}
      {shelfOpen && (
        <ShelfSheet
          families={shelf}
          currentId={(stacking ? over?.id : stock?.id) ?? null}
          stacking={stacking}
          onStacking={setStacking}
          onPick={pickStock}
          onClose={closeShelf}
        />
      )}
    </div>
  )
}
