// Full-resolution JPEG export. The photo is decoded again at full size (the preview works at half size), through the
// same path the preview took (a RAW, a developed picture or a DNG's preview: opts.source), and the camera's framing
// is rendered in tiles of at most EXPORT_TILE pixels: the renderer sizes its float targets to what it renders, so no
// float target ever covers the whole image. Each tile is read back and copied into a 2D canvas of the framing's size,
// which the browser encodes as JPEG. The blurred luminance maps of the local controls are built by the renderer from
// a reduced render of the whole image (long edge at most FINE_MAP_LONG_EDGE), once, and serve every tile alike.

import type { CameraTransform } from '../../domain/dcp/cameraTransform'
import type { RenderRecipe } from '../../domain/recipe/layer'
import { decodePhoto, type DecodedPhoto, type PhotoSource } from '../decode/decodePhoto'
import { ContextLost, createRenderer, type Renderer } from '../gl/renderer'
import { planTiles } from './tiles'

/** Long edge of the square tiles: two RGBA16F targets and one RGBA8 target of this size are about 80 MB. */
export const EXPORT_TILE = 2048

/** Share of the progress reached once the decode is done and once every tile is rendered. */
const DECODED = 0.4
const RENDERED = 0.9

export interface ExportOptions {
  /** JPEG quality, 0 to 1; 0.95 by default. */
  quality?: number
  /** Called with the fraction done, 0 to 1. */
  onProgress?: (fraction: number) => void
  /** The path the photo on screen was decoded through; without it the file's first bytes decide. */
  source?: PhotoSource
}

/** Lets the page repaint (progress) between steps that block the main thread. */
const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/**
 * The camera's framing of the photo at full resolution through the recipe, as a JPEG. bytes is left intact (the
 * decoder leaves its input alone). Pass the source the preview was decoded through: an export never comes from another path
 * than the photo on screen.
 */
export async function exportJpeg(bytes: ArrayBuffer, recipe: RenderRecipe, camera: CameraTransform | null, opts: ExportOptions = {}): Promise<Blob> {
  const quality = opts.quality ?? 0.95
  const progress = opts.onProgress ?? (() => {})
  progress(0)
  let renderer: Renderer | null = null
  let output: HTMLCanvasElement | null = null
  try {
    let image: DecodedPhoto | null = await decodePhoto(bytes, { half: false, source: opts.source })
    // The matrix of a developed picture's camera was built for the space of the first decode (the preview's); a decode
    // that gives another space would be rendered with the wrong colours, so the export stops instead.
    if (camera?.developed && camera.space !== image.space) {
      throw new Error(`the export decoded the picture in ${image.space ?? 'no colour space'}, the preview in ${camera.space}`)
    }
    progress(DECODED)
    await nextFrame()

    const { crop } = image
    renderer = createRenderer(document.createElement('canvas'))
    // Once on the GPU the decoded pixels are not needed: the renderer keeps no reference to them and this function
    // drops its own, so they can be freed before the output canvas is allocated. A context lost during the export
    // then simply fails the export.
    renderer.setImage(image, { keepData: false })
    image = null
    renderer.setCamera(camera)
    renderer.setRecipe(recipe)

    output = document.createElement('canvas')
    output.width = crop.width
    output.height = crop.height
    const context = output.getContext('2d')
    if (!context) throw new Error('no 2D canvas for the export')
    const tiles = planTiles(crop.width, crop.height, EXPORT_TILE)
    for (const [i, tile] of tiles.entries()) {
      renderer.render({ x: crop.left + tile.x, y: crop.top + tile.y, width: tile.width, height: tile.height, outWidth: tile.width, outHeight: tile.height })
      const rgba = renderer.readPixels()
      context.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.byteLength), tile.width, tile.height), tile.x, tile.y)
      // A context lost after this tile's read-back would leave the next tiles unrendered; the export fails instead.
      if (renderer.isContextLost()) throw new ContextLost('the WebGL context was lost during the export')
      progress(DECODED + ((RENDERED - DECODED) * (i + 1)) / tiles.length)
      await nextFrame()
    }
    // Frees the GPU memory (and the context) before the encoding.
    renderer.destroy()
    renderer = null

    const canvas = output
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
    if (!blob) throw new Error('the browser could not encode the JPEG')
    progress(1)
    return blob
  } finally {
    renderer?.destroy()
    if (output) {
      // Releases the canvas's pixels at once, on every path.
      output.width = 0
      output.height = 0
    }
  }
}
