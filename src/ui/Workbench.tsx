// The bare working screen of stage 1: open a RAW photo, pick a look, see it at half size, export the full-resolution
// JPEG and hand it to the phone's share sheet (or download it). The screens are designed with the user in a later
// stage; this one only has to work with a thumb on a phone.

import { useEffect, useId, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { ChangeEvent, CSSProperties } from 'react'
import { db } from '../data/db'
import { cameraTransform, type CameraTransform } from '../domain/dcp/cameraTransform'
import { parseDcp } from '../domain/dcp/parseDcp'
import { groupLooks, type Look } from '../domain/look/look'
import { buildRecipe, defaultRecipeOptions } from '../domain/recipe/buildRecipe'
import type { RenderRecipe } from '../domain/recipe/layer'
import { decodeRaw, type RawImage } from '../engine/decode/decoder'
import { exportJpeg } from '../engine/export/exportJpeg'
import { exportFileName } from '../engine/export/tiles'
import { createRenderer, type Renderer } from '../engine/gl/renderer'
import { libRawCameraTransform } from '../engine/gl/libRawCamera'

const MISSING_PROFILE = 'Profilo pellicola mancante: il look è reso senza la sua pellicola.'
const UNSUPPORTED_TABLE = 'La tabella colori del profilo pellicola non è supportata: il look è reso senza la tabella.'
const CORRUPT_TABLE = 'La tabella colori del profilo pellicola è illeggibile: il look è reso senza la sua pellicola. Reimporta il profilo.'
const DECODE_FAILED = 'Non riesco ad aprire questo file. Scegli un file RAW della fotocamera.'
const NO_WEBGL = 'Questo browser non supporta la grafica necessaria (WebGL2).'
const GPU_LOST = 'Il browser ha interrotto la grafica (memoria del telefono esaurita?). Chiudi altre app e riprova.'

interface Photo {
  name: string
  /** The file as read; every decode gets a copy, because the decoder hands its input to a worker. */
  bytes: ArrayBuffer
  camera: CameraTransform | null
  /** Why the camera profile is not used, or null. */
  cameraNote: string | null
}

interface LookRecipe {
  recipe: RenderRecipe
  /** What the user should know about how the look is rendered. */
  notes: string[]
}

const NO_LOOK: LookRecipe = { recipe: buildRecipe(null, null).recipe, notes: [] }

/** The recipe of a look with its stored film profile; a profile whose table cannot be read is left out. */
async function recipeFor(look: Look | null): Promise<LookRecipe> {
  if (!look) return NO_LOOK
  const profile = look.profileUuid ? ((await db.getProfile(look.profileUuid)) ?? null) : null
  try {
    const built = buildRecipe(look, profile, defaultRecipeOptions)
    const notes = [built.profileMissing ? MISSING_PROFILE : null, built.tableUnsupported ? UNSUPPORTED_TABLE : null]
    return { recipe: built.recipe, notes: notes.filter((n): n is string => n !== null) }
  } catch {
    // decodeRgbTable throws on a corrupt table text.
    return { recipe: buildRecipe(look, null, defaultRecipeOptions).recipe, notes: [CORRUPT_TABLE] }
  }
}

/**
 * The camera profile stored for the photo's camera, turned into the transform for its white balance. Without one,
 * LibRaw's own matrix for the camera when it has one (approximate colours), otherwise none (wrong colours).
 */
async function cameraFor(image: RawImage): Promise<Pick<Photo, 'camera' | 'cameraNote'>> {
  const fallback = (why: string): Pick<Photo, 'camera' | 'cameraNote'> =>
    image.rgbCam
      ? { camera: libRawCameraTransform(image.rgbCam), cameraNote: `${why}: i colori di base usano la matrice generica di LibRaw e sono solo approssimati.` }
      : { camera: null, cameraNote: `${why}: i colori di base sono sbagliati finché non importi il profilo della fotocamera.` }
  const stored = await db.getCamera(image.model)
  if (!stored) return fallback(`Manca il profilo Adobe per ${image.model}`)
  try {
    const camera = cameraTransform(parseDcp(stored.bytes), image.neutral)
    const curveNote = `Il profilo Adobe per ${image.model} ha una sua curva tonale, che l'app non applica ancora: usa la curva standard di Adobe.`
    return { camera, cameraNote: camera.hasToneCurve ? curveNote : null }
  } catch {
    return fallback(`Il profilo Adobe per ${image.model} è illeggibile`)
  }
}

function messageOf(e: unknown): string {
  const name = e instanceof Error || e instanceof DOMException ? e.name : ''
  if (name === 'DecodeError') return DECODE_FAILED
  if (name === 'RendererUnavailable') return NO_WEBGL
  if (name === 'ContextLost') return GPU_LOST
  return `Errore: ${e instanceof Error ? e.message : String(e)}`
}

const isNamed = (e: unknown, name: string) => (e instanceof Error || e instanceof DOMException) && e.name === name

function download(file: File): void {
  const url = URL.createObjectURL(file)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = file.name
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

const control: CSSProperties = { display: 'block', width: '100%', minHeight: 44, boxSizing: 'border-box', fontSize: 16 }

/** onHolding: told whether a photo is open or an export runs, which a reload into a new version would lose. */
export function Workbench({ libraryVersion = 0, onHolding }: { libraryVersion?: number; onHolding?: (holding: boolean) => void }) {
  const selectId = useId()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const rendererRef = useRef<Renderer | null>(null)
  /** The half-size image on screen; null while the full-size export runs. */
  const previewRef = useRef<RawImage | null>(null)
  const [looks, setLooks] = useState<Look[]>([])
  const [lookId, setLookId] = useState('')
  const [lookRecipe, setLookRecipe] = useState<LookRecipe>(NO_LOOK)
  const [photo, setPhoto] = useState<Photo | null>(null)
  const [busy, setBusy] = useState<'open' | 'export' | null>(null)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  /** A new key mounts a new canvas: the old one's context is lost on purpose before an export. */
  const [canvasKey, setCanvasKey] = useState(0)
  const [exported, setExported] = useState<string | null>(null)
  /** A JPEG the share sheet refused to open without a fresh tap. */
  const [toShare, setToShare] = useState<File | null>(null)

  useEffect(() => {
    let live = true
    db.getLooks()
      .then((all) => live && setLooks(all))
      .catch((e) => live && setError(messageOf(e)))
    return () => {
      live = false
    }
  }, [libraryVersion])

  const look = looks.find((l) => l.id === lookId) ?? null

  const holding = photo !== null || busy !== null
  useEffect(() => {
    onHolding?.(holding)
  }, [holding, onHolding])

  useEffect(() => {
    let live = true
    recipeFor(look)
      .then((r) => live && setLookRecipe(r))
      .catch((e) => live && setError(messageOf(e)))
    return () => {
      live = false
    }
  }, [look])

  /** Renders the camera's framing of the half-size image at the width of the screen. */
  function drawPreview(): void {
    const renderer = rendererRef.current
    const image = previewRef.current
    if (!renderer || !image) return
    try {
      renderer.setRecipe(lookRecipe.recipe)
      const { left, top, width, height } = image.crop
      const cssWidth = canvasRef.current?.clientWidth || window.innerWidth || width
      const outWidth = Math.max(1, Math.min(width, Math.round(cssWidth * (window.devicePixelRatio || 1))))
      const outHeight = Math.max(1, Math.round((outWidth * height) / width))
      renderer.render({ x: left, y: top, width, height, outWidth, outHeight })
    } catch (e) {
      setError(messageOf(e))
    }
  }
  const drawRef = useRef(drawPreview)
  drawRef.current = drawPreview

  useEffect(() => {
    if (photo) drawRef.current()
  }, [lookRecipe, photo])

  /** Decodes the photo at half size and puts it on screen; the camera transform is looked up unless given. */
  async function loadPreview(bytes: ArrayBuffer, known?: Pick<Photo, 'camera' | 'cameraNote'>): Promise<Pick<Photo, 'camera' | 'cameraNote'>> {
    let renderer = rendererRef.current
    if (!renderer) {
      renderer = createRenderer(canvasRef.current!)
      renderer.onContextRestored(() => drawRef.current())
      rendererRef.current = renderer
    }
    const image = await decodeRaw(bytes.slice(0), { half: true })
    const camera = known ?? (await cameraFor(image))
    renderer.setImage(image)
    renderer.setCamera(camera.camera)
    previewRef.current = image
    return camera
  }

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = '' // lets the same file be chosen again
    if (!file) return
    setBusy('open')
    setError(null)
    setExported(null)
    setToShare(null)
    try {
      const bytes = await file.arrayBuffer()
      const camera = await loadPreview(bytes)
      setPhoto({ name: file.name, bytes, ...camera })
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  /** Hands the JPEG to the share sheet when the browser can share files, otherwise downloads it. */
  async function deliver(file: File): Promise<void> {
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] })
        return
      } catch (e) {
        if (isNamed(e, 'AbortError')) return // the user closed the share sheet
        if (isNamed(e, 'NotAllowedError')) {
          // The tap that started the export has expired: sharing needs a new one.
          setToShare(file)
          return
        }
      }
    }
    download(file)
  }

  async function onExport() {
    if (!photo) return
    setBusy('export')
    setProgress(0)
    setError(null)
    setExported(null)
    setToShare(null)
    try {
      const { recipe } = await recipeFor(look)
      // Frees the half-size image, its GPU copy and the preview's WebGL context before the full-size decode, so that
      // two contexts never coexist: memory is the limit on the phone. destroy() loses the context, so the preview is
      // rebuilt afterwards on a fresh canvas.
      previewRef.current = null
      rendererRef.current?.destroy()
      rendererRef.current = null
      flushSync(() => setCanvasKey((k) => k + 1))
      const blob = await exportJpeg(photo.bytes, recipe, photo.camera, { onProgress: setProgress })
      const file = new File([blob], exportFileName(photo.name, look?.title ?? null), { type: 'image/jpeg' })
      setExported(file.name)
      await deliver(file)
    } catch (e) {
      setError(`Esportazione non riuscita. ${messageOf(e)}`)
    }
    try {
      await loadPreview(photo.bytes, photo)
      drawRef.current()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  async function onShareAgain() {
    const file = toShare
    setToShare(null)
    if (file) await deliver(file)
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
        <button type="button" style={control} onClick={onShareAgain}>
          Condividi il JPEG
        </button>
      )}
      {error && (
        <p role="alert" style={{ overflowWrap: 'anywhere' }}>
          {error}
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
