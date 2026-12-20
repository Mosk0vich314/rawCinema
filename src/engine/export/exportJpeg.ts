// Full-resolution JPEG export. The photo is decoded again at full size (the preview works at half size), through the
// same path the preview took (a RAW, a developed picture or a DNG's preview: opts.source), and the area the frame keeps
// (the camera's framing by default, see layoutFrame) is rendered in tiles of at most EXPORT_TILE output pixels: the
// renderer sizes its float targets to what it renders, so no float target ever covers the whole image. Each tile is
// read back and copied into a 2D canvas of the file's size, at the picture's place (black bars around it when the
// frame asks for them, the caption drawn last), which the browser encodes as JPEG. The blurred luminance maps of the
// local controls are built by the renderer from a reduced render of the whole image (long edge at most
// FINE_MAP_LONG_EDGE), once, and serve every tile alike.
//
// Every render is at scale 1: one image pixel per output pixel. For a reduced size the whole decoded image is first
// area-averaged on the CPU to the file's scale (the renderer samples its source without a filter, which at a reduction
// would skip most pixels and alias fine detail), and the kept area is mapped into that reduced copy (reducedImageOf).
// Reducing the whole image, not the kept area alone, keeps the local-contrast maps and the grain, which the renderer
// sizes to the whole image, in the same proportion to the picture as in a full-size export.

import type { CameraTransform } from '../../domain/dcp/cameraTransform'
import { layoutFrame, NEUTRAL_FRAME, reducedImageOf, type FrameChoice, type FrameLayout } from '../../domain/frame/frame'
import type { RenderRecipe } from '../../domain/recipe/layer'
import { decodePhoto, type DecodedPhoto, type PhotoSource } from '../decode/decodePhoto'
import type { Crop } from '../decode/orient'
import { ContextLost, createRenderer, type Renderer, type SourceImage } from '../gl/renderer'
import { reduceImage } from '../thumb/reduce'
import { planTiles } from './tiles'

/** Long edge of the square tiles: two RGBA16F targets and one RGBA8 target of this size are about 80 MB. */
export const EXPORT_TILE = 2048

/** Share of the progress reached once the decode is done and once every tile is rendered. */
const DECODED = 0.4
const RENDERED = 0.9

/** The caption: colour and the space between letters as a share of the font size. */
const CAPTION_COLOUR = '#d8d4cc'
const CAPTION_SPACING = 0.22
/** The caption's typeface: the app's serif, the same stack as the CSS variable --sala-serif in src/ui/sala/sala.css. */
export const CAPTION_FONT = 'Georgia, "Noto Serif", "Times New Roman", serif'

export interface ExportOptions {
  /** JPEG quality, 0 to 1; 0.95 by default. */
  quality?: number
  /** Called with the fraction done, 0 to 1. */
  onProgress?: (fraction: number) => void
  /** The path the photo on screen was decoded through; without it the file's first bytes decide. */
  source?: PhotoSource
  /** The cinema shape of the file; the camera's framing at full size by default. */
  frame?: FrameChoice
  /** The caption's text, already composed; drawn only when the frame asks for a caption. */
  caption?: string | null
}

/** Lets the page repaint (progress) between steps that block the main thread. */
const nextFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/**
 * The caption on one line, centred on its place: the font shrinks until the text fits the caption's width. The space
 * between letters is set where the 2D context supports it; the browser then adds it after the last letter too, so the
 * text is drawn half a space to the right to centre its ink.
 */
function drawCaption(context: CanvasRenderingContext2D, caption: NonNullable<FrameLayout['caption']>, text: string): void {
  const spaced = 'letterSpacing' in context
  const setSize = (size: number) => {
    context.font = `${size}px ${CAPTION_FONT}`
    if (spaced) context.letterSpacing = `${CAPTION_SPACING * size}px`
  }
  const widthOf = () => {
    const m = context.measureText(text)
    // The ink can reach past the advance width (a glyph's overhang); the wider of the two must fit.
    const ink = (m.actualBoundingBoxLeft ?? 0) + (m.actualBoundingBoxRight ?? 0)
    return Math.max(m.width, Number.isFinite(ink) ? ink : 0)
  }
  context.fillStyle = CAPTION_COLOUR
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  let size = caption.textHeight
  setSize(size)
  const width = widthOf()
  if (width > caption.maxWidth) setSize((size = (caption.textHeight * caption.maxWidth) / width))
  context.fillText(text, caption.centreX + (spaced ? (CAPTION_SPACING * size) / 2 : 0), caption.centreY)
}

/**
 * The camera's framing of the photo (or the area the frame keeps, in its shape) at full resolution through the recipe,
 * as a JPEG. bytes is left intact (the decoder leaves its input alone). Pass the source the preview was decoded
 * through: an export never comes from another path than the photo on screen.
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

    const caption = opts.caption || null
    const layout = layoutFrame(image, opts.frame ?? NEUTRAL_FRAME, caption !== null)
    const { canvas: size, picture } = layout
    // What the renderer draws: the decode, or for a reduced file its copy at the file's scale (the full-size pixels
    // are dropped as soon as it exists). The kept area is given as the crop, so that the vignette is centred on it;
    // it has the picture's size, so the tiles below render it pixel for pixel.
    let drawn: (SourceImage & { crop: Crop }) | null
    if (layout.scale < 1) {
      const reduced = reducedImageOf(image, layout)
      drawn = { ...reduced, data: await reduceImage(image.data, image.width, image.height, reduced.width, reduced.height) }
    } else {
      drawn = { width: image.width, height: image.height, data: image.data, crop: layout.source }
    }
    image = null
    const crop = drawn.crop
    if (crop.width !== picture.width || crop.height !== picture.height) {
      throw new Error(`the kept area ${crop.width}x${crop.height} is not the picture's ${picture.width}x${picture.height}`)
    }
    renderer = createRenderer(document.createElement('canvas'))
    // Once on the GPU the pixels are not needed: the renderer keeps no reference to them and this function drops its
    // own, so they can be freed before the output canvas is allocated. A context lost during the export then simply
    // fails the export.
    renderer.setImage(drawn, { keepData: false })
    drawn = null
    renderer.setCamera(camera)
    renderer.setRecipe(recipe)

    output = document.createElement('canvas')
    output.width = size.width
    output.height = size.height
    const context = output.getContext('2d')
    if (!context) throw new Error('no 2D canvas for the export')
    if (picture.x > 0 || picture.y > 0 || picture.width < size.width || picture.height < size.height) {
      context.fillStyle = '#000'
      context.fillRect(0, 0, size.width, size.height)
    }
    // Tiles in output pixels, each rendering the same pixels of the kept area.
    const tiles = planTiles(picture.width, picture.height, EXPORT_TILE)
    for (const [i, tile] of tiles.entries()) {
      renderer.render({
        x: crop.left + tile.x,
        y: crop.top + tile.y,
        width: tile.width,
        height: tile.height,
        outWidth: tile.width,
        outHeight: tile.height,
      })
      const rgba = renderer.readPixels()
      const pixels = new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer, rgba.byteOffset, rgba.byteLength), tile.width, tile.height)
      context.putImageData(pixels, picture.x + tile.x, picture.y + tile.y)
      // A context lost after this tile's read-back would leave the next tiles unrendered; the export fails instead.
      if (renderer.isContextLost()) throw new ContextLost('the WebGL context was lost during the export')
      progress(DECODED + ((RENDERED - DECODED) * (i + 1)) / tiles.length)
      await nextFrame()
    }
    // Frees the GPU memory (and the context) before the encoding.
    renderer.destroy()
    renderer = null
    if (layout.caption && caption !== null) drawCaption(context, layout.caption, caption)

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
