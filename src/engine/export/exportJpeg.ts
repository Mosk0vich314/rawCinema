// Full-resolution JPEG export. The RAW file is decoded again at full size (the preview works at half size), and the
// camera's framing is rendered in tiles of at most EXPORT_TILE pixels: the renderer sizes its float targets to what
// it renders, so no float target ever covers the whole image. Each tile is read back and copied into a 2D canvas of
// the framing's size, which the browser encodes as JPEG. The blurred luminance maps of the local controls are built
// by the renderer from a reduced render of the whole image (long edge at most FINE_MAP_LONG_EDGE), once, and serve
// every tile alike.

import type { CameraTransform } from '../../domain/dcp/cameraTransform'
import type { RenderRecipe } from '../../domain/recipe/layer'
import { decodeRaw } from '../decode/decoder'
import { ContextLost, createRenderer } from '../gl/renderer'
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
}

/** Lets the page repaint (progress) between steps that block the main thread. */
const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/**
 * The camera's framing of the RAW file at full resolution through the recipe, as a JPEG. bytes is left intact (the
 * decoder receives a copy).
 */
export async function exportJpeg(bytes: ArrayBuffer, recipe: RenderRecipe, camera: CameraTransform | null, opts: ExportOptions = {}): Promise<Blob> {
  const quality = opts.quality ?? 0.95
  const progress = opts.onProgress ?? (() => {})
  progress(0)
  const image = await decodeRaw(bytes.slice(0), { half: false })
  progress(DECODED)
  await nextFrame()

  const { crop } = image
  const output = document.createElement('canvas')
  output.width = crop.width
  output.height = crop.height
  const context = output.getContext('2d')
  if (!context) throw new Error('no 2D canvas for the export')

  const glCanvas = document.createElement('canvas')
  const renderer = createRenderer(glCanvas)
  try {
    renderer.setImage(image)
    renderer.setCamera(camera)
    renderer.setRecipe(recipe)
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
  } finally {
    renderer.destroy()
    // Frees the GPU memory now instead of whenever the canvas is collected.
    glCanvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext()
  }

  try {
    const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, 'image/jpeg', quality))
    if (!blob) throw new Error('the browser could not encode the JPEG')
    progress(1)
    return blob
  } finally {
    // Releases the canvas's pixels at once.
    output.width = 0
    output.height = 0
  }
}
