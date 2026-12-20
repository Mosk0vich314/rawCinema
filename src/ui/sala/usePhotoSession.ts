// Opening, previewing, exporting and sharing one photo (a RAW, a JPEG, or a DNG's JPEG preview), shared by the screens
// that show it. The hook owns the photo, its half-size preview and the preview's WebGL renderer; the screen owns the
// canvas element (through canvasRef and canvasKey) and decides which recipe to draw.

import { useRef, useState } from 'react'
import type { RefObject } from 'react'
import { flushSync } from 'react-dom'
import { db, DB_BLOCKED_MESSAGE } from '../../data/db'
import { cameraTransform, whiteBalanceTransform, type CameraTransform } from '../../domain/dcp/cameraTransform'
import { parseDcp, type DcpProfile } from '../../domain/dcp/parseDcp'
import type { FrameChoice } from '../../domain/frame/frame'
import { developedCamera } from '../../domain/photo/developed'
import type { RenderRecipe } from '../../domain/recipe/layer'
import type { RawImage } from '../../engine/decode/decoder'
import { decodePhoto, type DecodedPhoto, type PhotoSource } from '../../engine/decode/decodePhoto'
import type { Crop } from '../../engine/decode/orient'
import { exportJpeg } from '../../engine/export/exportJpeg'
import { exportFileName } from '../../engine/export/tiles'
import { createRenderer, type Renderer } from '../../engine/gl/renderer'
import { libRawCameraTransform } from '../../engine/gl/libRawCamera'

const DECODE_FAILED = 'Non riesco ad aprire questo file. Scegli un RAW della fotocamera o una JPEG.'
const DEVELOPED_NOTE = 'Foto già sviluppata (JPEG): i look sono pensati per i RAW, qui la resa è indicativa.'
const PREVIEW_NOTE =
  "Questo DNG non si può ancora decodificare: uso l'anteprima JPEG che contiene. I look sono pensati per i RAW, qui la resa è indicativa."
const NO_WEBGL = 'Questo browser non supporta la grafica necessaria (WebGL2).'
const GPU_LOST = 'Il browser ha interrotto la grafica (memoria del telefono esaurita?). Chiudi altre app e riprova.'

/** The cinema shape of an export and the caption's text, already composed. */
export interface ExportShape {
  frame: FrameChoice
  caption: string | null
}

/** A white balance as Lightroom's two sliders give it: kelvin and tint units. */
export interface WhiteBalance {
  temperature: number
  tint: number
}

export interface Photo {
  name: string
  /** The file as read; every decode gets a copy, because the decoder hands its input to a worker. */
  bytes: ArrayBuffer
  camera: CameraTransform | null
  /** Why the camera profile is not used, or null. */
  cameraNote: string | null
  /** The white balance the camera recorded, estimated through the camera profile; null without a camera profile. */
  asShot: WhiteBalance | null
  /** Where the pixels come from: the export decodes the file again through the same path. */
  source: PhotoSource
}

/** What a photo's colour is decided by: the transform as shot, and where it came from. */
type CameraLookup = Pick<Photo, 'camera' | 'cameraNote' | 'asShot'>

/** A camera lookup with the source it was made for, which is what the photo keeps. */
type Looked = CameraLookup & Pick<Photo, 'source'>

/** What a white balance needs to be turned into a transform: the camera profile and the as-shot camera. */
interface WhiteBalanceBasis {
  dcp: DcpProfile
  neutral: [number, number, number]
  asShotCamera: CameraTransform
}

export interface PhotoSession {
  photo: Photo | null
  /** The half-size decode on screen; null before a photo and while an export runs. */
  preview: DecodedPhoto | null
  busy: 'open' | 'export' | null
  progress: number
  error: string | null
  exported: string | null
  /** The white balance chosen for this photo; null: as shot. */
  whiteBalance: WhiteBalance | null
  /** The camera transform in use (as shot or for the chosen white balance), for the strip. */
  camera: CameraTransform | null
  /** The area of the preview image that draw renders, in preview pixels; null: the camera's framing. */
  area: Crop | null
  /** A JPEG the share sheet refused to open without a fresh tap. */
  toShare: File | null
  /** A new key mounts a new canvas (the old context is lost on purpose before an export). */
  canvasKey: number
  canvasRef: RefObject<HTMLCanvasElement | null>
  open(file: File): Promise<void>
  /** Sets the photo's white balance (null: as shot) and gives the renderer the matching camera; the caller redraws. No-op without a camera profile. */
  setWhiteBalance(wb: WhiteBalance | null): void
  /**
   * Sets the area draw renders (null: the camera's framing) and centres the renderer's vignette on it; the caller
   * redraws. A new photo starts at null; the preview rebuilt after an export keeps the area.
   */
  setArea(area: Crop | null): void
  /** Draws the area (the camera's framing by default) with this recipe at the canvas's width; no-op without a photo. */
  draw(recipe: RenderRecipe): void
  /**
   * beforeDecode runs after the preview is destroyed and before the full-size decode; afterRestore once the preview is
   * back. shape: the cinema shape of the file and its caption text (the camera's framing without it).
   */
  exportJpeg(
    recipe: RenderRecipe,
    lookTitle: string | null,
    hooks?: { beforeDecode?: () => void; afterRestore?: () => void },
    shape?: ExportShape,
  ): Promise<void>
  shareAgain(): Promise<void>
  /** Called when the preview's WebGL context comes back; the caller redraws its own current recipe. */
  onRestored(cb: () => void): void
}

/**
 * The camera profile stored for the photo's camera, turned into the transform for its white balance. Without one,
 * LibRaw's own matrix for the camera when it has one (approximate colours), otherwise none (wrong colours).
 */
async function cameraFor(image: RawImage): Promise<CameraLookup & { dcp: DcpProfile | null }> {
  const fallback = (why: string): CameraLookup & { dcp: null } =>
    image.rgbCam
      ? { camera: libRawCameraTransform(image.rgbCam), cameraNote: `${why}: i colori di base usano la matrice generica di LibRaw e sono solo approssimati.`, asShot: null, dcp: null }
      : { camera: null, cameraNote: `${why}: i colori di base sono sbagliati finché non importi il profilo della fotocamera.`, asShot: null, dcp: null }
  const stored = await db.getCamera(image.model)
  if (!stored) return fallback(`Manca il profilo Adobe per ${image.model}`)
  try {
    const dcp = parseDcp(stored.bytes)
    const camera = cameraTransform(dcp, image.neutral)
    const curveNote = `Il profilo Adobe per ${image.model} ha una sua curva tonale, che l'app non applica ancora: usa la curva standard di Adobe.`
    return { camera, cameraNote: camera.hasToneCurve ? curveNote : null, asShot: { temperature: camera.temperature, tint: camera.tint }, dcp }
  } catch {
    return fallback(`Il profilo Adobe per ${image.model} è illeggibile`)
  }
}

/**
 * A developed picture needs no camera profile: its colour space is known, its white balance is decided in the file.
 * The note says so, and, for a picture reduced to fit the engine, to what size the export will be reduced.
 */
function developedLookup(image: DecodedPhoto): CameraLookup {
  const intro = image.source === 'preview' ? PREVIEW_NOTE : DEVELOPED_NOTE
  const size = image.full ? `${image.full.width}x${image.full.height}` : ''
  const reduced =
    image.reducedBy > 1 && image.full
      ? image.reduction === 'side'
        ? ` La foto è troppo larga per la grafica: è stata ridotta a ${size}.`
        : ` La foto supera i 60 megapixel: è stata ridotta a ${size}.`
      : ''
  return { camera: developedCamera(image.space ?? 'srgb'), cameraNote: intro + reduced, asShot: null }
}

export function messageOf(e: unknown): string {
  const name = e instanceof Error || e instanceof DOMException ? e.name : ''
  if (name === 'DecodeError') return DECODE_FAILED
  if (name === 'RendererUnavailable') return NO_WEBGL
  if (name === 'ContextLost') return GPU_LOST
  if (name === 'DatabaseBlocked') return DB_BLOCKED_MESSAGE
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

export function usePhotoSession(): PhotoSession {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rendererRef = useRef<Renderer | null>(null)
  /** The half-size image on screen; null while the full-size export runs. */
  const previewRef = useRef<DecodedPhoto | null>(null)
  const restoredRef = useRef<() => void>(() => {})
  /** The open photo's camera profile and neutral; null when it has no camera profile. */
  const basisRef = useRef<WhiteBalanceBasis | null>(null)
  /** The chosen white balance with its transform, mirrored in `chosen` for rendering; null: as shot. */
  const chosenRef = useRef<{ wb: WhiteBalance; camera: CameraTransform } | null>(null)
  const [chosen, setChosen] = useState<{ wb: WhiteBalance; camera: CameraTransform } | null>(null)
  /** The area draw renders, mirrored in `area` for rendering; null: the preview's own framing. */
  const areaRef = useRef<Crop | null>(null)
  const [area, setAreaState] = useState<Crop | null>(null)
  const [photo, setPhoto] = useState<Photo | null>(null)
  const [preview, setPreview] = useState<DecodedPhoto | null>(null)
  const [busy, setBusy] = useState<'open' | 'export' | null>(null)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [canvasKey, setCanvasKey] = useState(0)
  const [exported, setExported] = useState<string | null>(null)
  const [toShare, setToShare] = useState<File | null>(null)

  /** Renders the area (the camera's framing by default) of the half-size image at the width of the screen. */
  function draw(recipe: RenderRecipe): void {
    const renderer = rendererRef.current
    const image = previewRef.current
    if (!renderer || !image) return
    try {
      renderer.setRecipe(recipe)
      const { left, top, width, height } = areaRef.current ?? image.crop
      const cssWidth = canvasRef.current?.clientWidth || window.innerWidth || width
      const outWidth = Math.max(1, Math.min(width, Math.round(cssWidth * (window.devicePixelRatio || 1))))
      const outHeight = Math.max(1, Math.round((outWidth * height) / width))
      renderer.render({ x: left, y: top, width, height, outWidth, outHeight })
    } catch (e) {
      setError(messageOf(e))
    }
  }

  /**
   * Decodes the photo at half size and puts it on screen; the camera transform is looked up unless given (then it is
   * the one to show, and the camera profile kept for the white balance stays). source is the open photo's when the
   * preview is rebuilt, so that it comes from the path the export takes; undefined on a first open.
   */
  async function loadPreview(bytes: ArrayBuffer, known?: Looked, source?: PhotoSource): Promise<Looked> {
    let renderer = rendererRef.current
    if (!renderer) {
      renderer = createRenderer(canvasRef.current!)
      renderer.onContextRestored(() => restoredRef.current())
      rendererRef.current = renderer
    }
    const image = await decodePhoto(bytes, { half: true, source })
    let camera: Looked
    let basis = basisRef.current
    if (known) camera = known
    else if (image.source === 'raw') {
      const { dcp, ...looked } = await cameraFor(image)
      camera = { ...looked, source: 'raw' }
      basis = dcp && looked.camera ? { dcp, neutral: image.neutral, asShotCamera: looked.camera } : null
    } else {
      camera = { ...developedLookup(image), source: image.source }
      basis = null
    }
    renderer.setImage(image)
    renderer.setCamera(camera.camera)
    // The preview rebuilt for the open photo (known given) keeps its area; a new photo starts on its own framing.
    const kept = known ? areaRef.current : null
    if (kept) renderer.setCrop(kept)
    // Only once the renderer holds the new photo: a failed open leaves the old photo with its own basis and area.
    basisRef.current = basis
    areaRef.current = kept
    setAreaState(kept)
    previewRef.current = image
    setPreview(image)
    return camera
  }

  async function open(file: File): Promise<void> {
    setBusy('open')
    setError(null)
    setExported(null)
    setToShare(null)
    try {
      const bytes = await file.arrayBuffer()
      const looked = await loadPreview(bytes)
      chosenRef.current = null
      setChosen(null)
      setPhoto({ name: file.name, bytes, ...looked })
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  function setWhiteBalance(wb: WhiteBalance | null): void {
    const basis = basisRef.current
    if (!basis) return
    try {
      const next = wb && { wb, camera: whiteBalanceTransform(basis.dcp, basis.neutral, wb.temperature, wb.tint) }
      chosenRef.current = next
      setChosen(next)
      rendererRef.current?.setCamera(next?.camera ?? basis.asShotCamera)
    } catch (e) {
      setError(messageOf(e))
    }
  }

  function setArea(next: Crop | null): void {
    const renderer = rendererRef.current
    const image = previewRef.current
    try {
      // While an export runs there is no preview: the rebuilt one takes the area.
      if (renderer && image) renderer.setCrop(next ?? image.crop)
      areaRef.current = next
      setAreaState(next)
    } catch (e) {
      setError(messageOf(e))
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

  async function exportPhoto(
    recipe: RenderRecipe,
    lookTitle: string | null,
    hooks?: { beforeDecode?: () => void; afterRestore?: () => void },
    shape?: ExportShape,
  ): Promise<void> {
    if (!photo) return
    setBusy('export')
    setProgress(0)
    setError(null)
    setExported(null)
    setToShare(null)
    try {
      // Frees the half-size image, its GPU copy and the preview's WebGL context before the full-size decode, so that
      // two contexts never coexist: memory is the limit on the phone. destroy() loses the context, so the preview is
      // rebuilt afterwards on a fresh canvas.
      previewRef.current = null
      rendererRef.current?.destroy()
      rendererRef.current = null
      flushSync(() => {
        setPreview(null)
        setCanvasKey((k) => k + 1)
      })
      hooks?.beforeDecode?.()
      const blob = await exportJpeg(photo.bytes, recipe, chosenRef.current?.camera ?? photo.camera, {
        onProgress: setProgress,
        source: photo.source,
        ...(shape && { frame: shape.frame, caption: shape.caption }),
      })
      const file = new File([blob], exportFileName(photo.name, lookTitle, shape?.frame.format), { type: 'image/jpeg' })
      setExported(file.name)
      await deliver(file)
    } catch (e) {
      setError(`Esportazione non riuscita. ${messageOf(e)}`)
    }
    try {
      await loadPreview(photo.bytes, { ...photo, camera: chosenRef.current?.camera ?? photo.camera }, photo.source)
      draw(recipe)
      hooks?.afterRestore?.()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(null)
    }
  }

  async function shareAgain(): Promise<void> {
    const file = toShare
    setToShare(null)
    if (file) await deliver(file)
  }

  return {
    photo,
    preview,
    busy,
    progress,
    error,
    exported,
    whiteBalance: chosen?.wb ?? null,
    camera: chosen?.camera ?? photo?.camera ?? null,
    area,
    toShare,
    canvasKey,
    canvasRef,
    open,
    setWhiteBalance,
    setArea,
    draw,
    exportJpeg: exportPhoto,
    shareAgain,
    onRestored: (cb) => {
      restoredRef.current = cb
    },
  }
}
