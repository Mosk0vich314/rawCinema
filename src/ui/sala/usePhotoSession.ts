// Opening, previewing, exporting and sharing one RAW photo, shared by the screens that show it. The hook owns the
// photo, its half-size preview and the preview's WebGL renderer; the screen owns the canvas element (through
// canvasRef and canvasKey) and decides which recipe to draw.

import { useRef, useState } from 'react'
import type { RefObject } from 'react'
import { flushSync } from 'react-dom'
import { db } from '../../data/db'
import { cameraTransform, type CameraTransform } from '../../domain/dcp/cameraTransform'
import { parseDcp } from '../../domain/dcp/parseDcp'
import type { RenderRecipe } from '../../domain/recipe/layer'
import { decodeRaw, type RawImage } from '../../engine/decode/decoder'
import { exportJpeg } from '../../engine/export/exportJpeg'
import { exportFileName } from '../../engine/export/tiles'
import { createRenderer, type Renderer } from '../../engine/gl/renderer'
import { libRawCameraTransform } from '../../engine/gl/libRawCamera'

const DECODE_FAILED = 'Non riesco ad aprire questo file. Scegli un file RAW della fotocamera.'
const NO_WEBGL = 'Questo browser non supporta la grafica necessaria (WebGL2).'
const GPU_LOST = 'Il browser ha interrotto la grafica (memoria del telefono esaurita?). Chiudi altre app e riprova.'

export interface Photo {
  name: string
  /** The file as read; every decode gets a copy, because the decoder hands its input to a worker. */
  bytes: ArrayBuffer
  camera: CameraTransform | null
  /** Why the camera profile is not used, or null. */
  cameraNote: string | null
}

export interface PhotoSession {
  photo: Photo | null
  /** The half-size decode on screen; null before a photo and while an export runs. */
  preview: RawImage | null
  busy: 'open' | 'export' | null
  progress: number
  error: string | null
  exported: string | null
  /** A JPEG the share sheet refused to open without a fresh tap. */
  toShare: File | null
  /** A new key mounts a new canvas (the old context is lost on purpose before an export). */
  canvasKey: number
  canvasRef: RefObject<HTMLCanvasElement | null>
  open(file: File): Promise<void>
  /** Draws the framing with this recipe at the canvas's width; no-op without a photo. */
  draw(recipe: RenderRecipe): void
  /** beforeDecode runs after the preview is destroyed and before the full-size decode; afterRestore once the preview is back. */
  exportJpeg(
    recipe: RenderRecipe,
    lookTitle: string | null,
    hooks?: { beforeDecode?: () => void; afterRestore?: () => void },
  ): Promise<void>
  shareAgain(): Promise<void>
  /** Called when the preview's WebGL context comes back; the caller redraws its own current recipe. */
  onRestored(cb: () => void): void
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

export function messageOf(e: unknown): string {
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

export function usePhotoSession(): PhotoSession {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const rendererRef = useRef<Renderer | null>(null)
  /** The half-size image on screen; null while the full-size export runs. */
  const previewRef = useRef<RawImage | null>(null)
  const restoredRef = useRef<() => void>(() => {})
  const [photo, setPhoto] = useState<Photo | null>(null)
  const [preview, setPreview] = useState<RawImage | null>(null)
  const [busy, setBusy] = useState<'open' | 'export' | null>(null)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [canvasKey, setCanvasKey] = useState(0)
  const [exported, setExported] = useState<string | null>(null)
  const [toShare, setToShare] = useState<File | null>(null)

  /** Renders the camera's framing of the half-size image at the width of the screen. */
  function draw(recipe: RenderRecipe): void {
    const renderer = rendererRef.current
    const image = previewRef.current
    if (!renderer || !image) return
    try {
      renderer.setRecipe(recipe)
      const { left, top, width, height } = image.crop
      const cssWidth = canvasRef.current?.clientWidth || window.innerWidth || width
      const outWidth = Math.max(1, Math.min(width, Math.round(cssWidth * (window.devicePixelRatio || 1))))
      const outHeight = Math.max(1, Math.round((outWidth * height) / width))
      renderer.render({ x: left, y: top, width, height, outWidth, outHeight })
    } catch (e) {
      setError(messageOf(e))
    }
  }

  /** Decodes the photo at half size and puts it on screen; the camera transform is looked up unless given. */
  async function loadPreview(bytes: ArrayBuffer, known?: Pick<Photo, 'camera' | 'cameraNote'>): Promise<Pick<Photo, 'camera' | 'cameraNote'>> {
    let renderer = rendererRef.current
    if (!renderer) {
      renderer = createRenderer(canvasRef.current!)
      renderer.onContextRestored(() => restoredRef.current())
      rendererRef.current = renderer
    }
    const image = await decodeRaw(bytes.slice(0), { half: true })
    const camera = known ?? (await cameraFor(image))
    renderer.setImage(image)
    renderer.setCamera(camera.camera)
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

  async function exportPhoto(
    recipe: RenderRecipe,
    lookTitle: string | null,
    hooks?: { beforeDecode?: () => void; afterRestore?: () => void },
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
      const blob = await exportJpeg(photo.bytes, recipe, photo.camera, { onProgress: setProgress })
      const file = new File([blob], exportFileName(photo.name, lookTitle), { type: 'image/jpeg' })
      setExported(file.name)
      await deliver(file)
    } catch (e) {
      setError(`Esportazione non riuscita. ${messageOf(e)}`)
    }
    try {
      await loadPreview(photo.bytes, photo)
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
    toShare,
    canvasKey,
    canvasRef,
    open,
    draw,
    exportJpeg: exportPhoto,
    shareAgain,
    onRestored: (cb) => {
      restoredRef.current = cb
    },
  }
}
