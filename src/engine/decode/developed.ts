// Decodes a developed picture (a JPEG, the JPEG preview of a DNG, or any still image the browser reads) into what the
// engine takes from a RAW: upright, linear 16-bit RGB, 3 values per pixel. The browser decodes the file and converts
// its colours, whatever profile it embeds, into Display P3 (or sRGB where that is all its canvas gives); the 8-bit
// values are linearised through the sRGB curve band by band, so that no second full-size 8-bit copy exists beside the
// bitmap and the result. Transparent pixels are flattened onto white.

import { reductionFactor, reductionReason, SRGB_TO_LINEAR16, type DevelopedSpace, type ReductionReason } from '../../domain/photo/developed'
import { jpegOrientation } from '../../domain/photo/jpegOrientation'
import { DecodeError } from './decoder'
import type { DecodedPhoto } from './decodePhoto'

/** Rows read back per band; the band canvas is only this tall. */
const BAND_ROWS = 512

interface Size {
  width: number
  height: number
}

/** A bitmap of the picture at the output size, still to be turned by orientation when it is drawn. */
interface Prepared {
  bitmap: ImageBitmap
  orientation: number
  reducedBy: number
  reduction: ReductionReason | null
  /** Upright size at full size, after reduction. */
  full: Size
  /** Upright size of the result. */
  out: Size
}

/**
 * orientation: the EXIF code of the container (a DNG's Orientation, for its preview), applied only when the encoded
 * image carries no EXIF Orientation of its own; when it does, the browser applies the image's own and the option is
 * ignored (Chromium applies a JPEG's EXIF Orientation whatever createImageBitmap is told). Omitted: the file's own.
 * size: the stored (not oriented) size of the encoded image when it is known before decoding (a JPEG's frame header).
 * It needs a document (the main thread): the upright size of a picture with its own orientation is read from an image
 * element, and workers have none.
 */
export async function decodeDeveloped(
  encoded: Blob,
  opts: { half: boolean; orientation?: number; size?: Size | null },
): Promise<DecodedPhoto> {
  let prepared: Prepared | null = null
  try {
    const own = opts.orientation === undefined ? null : jpegOrientation(await encoded.arrayBuffer())
    prepared = await prepare(encoded, own === null ? opts : { ...opts, orientation: undefined })
    return await convert(prepared)
  } catch (e) {
    if (e instanceof DecodeError) throw e
    throw new DecodeError(`could not decode the picture: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
  } finally {
    prepared?.bitmap.close()
  }
}

/** Orientations 5 to 8 exchange width and height. */
const turns = (orientation: number) => orientation >= 5 && orientation <= 8
const swapped = (turned: boolean, s: Size): Size => (turned ? { width: s.height, height: s.width } : s)

function sizes(upright: Size, reducedBy: number, half: boolean): { full: Size; out: Size } {
  const full = { width: Math.ceil(upright.width / reducedBy), height: Math.ceil(upright.height / reducedBy) }
  return { full, out: half ? { width: Math.ceil(full.width / 2), height: Math.ceil(full.height / 2) } : full }
}

async function prepare(encoded: Blob, opts: { half: boolean; orientation?: number; size?: Size | null }): Promise<Prepared> {
  const given = opts.orientation
  const explicit = given !== undefined
  const orientation = explicit && given >= 1 && given <= 8 ? given : 1
  const turned = turns(orientation)

  // With the size known before decoding, a reduced picture is asked of the browser at its reduced size directly. The
  // browser's resize size is that of its upright output (observed in Chromium), so the upright size comes first: from
  // the given orientation, or from the browser, which applies the file's own.
  if (opts.size) {
    const reducedBy = reductionFactor(opts.size.width, opts.size.height)
    const reduction = reductionReason(opts.size.width, opts.size.height)
    if (reducedBy > 1 || opts.half) {
      const upright = explicit ? swapped(turned, opts.size) : await uprightSize(encoded)
      const { full, out } = sizes(upright, reducedBy, opts.half)
      const stored = swapped(turned, out)
      const bitmap = await createImageBitmap(encoded, { resizeWidth: stored.width, resizeHeight: stored.height, resizeQuality: 'high' })
      if (bitmap.width !== stored.width || bitmap.height !== stored.height) {
        const message = `the browser gave ${bitmap.width}x${bitmap.height} for ${stored.width}x${stored.height}`
        bitmap.close()
        throw new DecodeError(message)
      }
      return { bitmap, orientation, reducedBy, reduction, full, out }
    }
  }

  // Otherwise the picture is decoded at its own size, and reduced from that bitmap when needed.
  const original = await createImageBitmap(encoded)
  try {
    const upright = swapped(turned, { width: original.width, height: original.height })
    const measured = opts.size ?? upright
    const reducedBy = reductionFactor(measured.width, measured.height)
    const reduction = reductionReason(measured.width, measured.height)
    const { full, out } = sizes(upright, reducedBy, opts.half)
    const stored = swapped(turned, out)
    if (stored.width === original.width && stored.height === original.height) {
      return { bitmap: original, orientation, reducedBy, reduction, full, out }
    }
    const bitmap = await createImageBitmap(original, { resizeWidth: stored.width, resizeHeight: stored.height, resizeQuality: 'high' })
    original.close()
    return { bitmap, orientation, reducedBy, reduction, full, out }
  } catch (e) {
    original.close()
    throw e
  }
}

/**
 * Upright size of a picture as the browser shows it (its own orientation applied): the natural size of an image
 * element, known once the file has loaded; Chromium decodes the pixels only when they are drawn.
 */
async function uprightSize(encoded: Blob): Promise<Size> {
  const url = URL.createObjectURL(encoded)
  try {
    const image = new Image()
    const loaded = new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new DecodeError('the browser cannot read this picture'))
    })
    image.src = url
    await loaded
    return { width: image.naturalWidth, height: image.naturalHeight }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** The 2D transform that draws a stored image upright into width x height, for an EXIF orientation. */
function orientationTransform(orientation: number, width: number, height: number): Transform {
  switch (orientation) {
    case 2:
      return [-1, 0, 0, 1, width, 0]
    case 3:
      return [-1, 0, 0, -1, width, height]
    case 4:
      return [1, 0, 0, -1, 0, height]
    case 5:
      return [0, 1, 1, 0, 0, 0]
    case 6: // stored row 0 is the right-hand column, stored column 0 the top row
      return [0, 1, -1, 0, width, 0]
    case 7:
      return [0, -1, -1, 0, width, height]
    case 8: // stored row 0 is the left-hand column, stored column 0 the bottom row
      return [0, -1, 1, 0, 0, height]
    default:
      return [1, 0, 0, 1, 0, 0]
  }
}

type Transform = [number, number, number, number, number, number]

/**
 * The rectangle of the stored bitmap that the transform draws onto the upright rectangle (x, y, width, height): the
 * transform is a quarter turn or mirror with whole offsets, so its inverse is its transpose.
 */
function sourceRect([a, b, c, d, e, f]: Transform, x: number, y: number, width: number, height: number) {
  const back = (u: number, v: number) => [a * (u - e) + b * (v - f), c * (u - e) + d * (v - f)]
  const corners = [back(x, y), back(x + width, y + height)]
  const left = Math.min(corners[0][0], corners[1][0])
  const top = Math.min(corners[0][1], corners[1][1])
  return { left, top, width: Math.abs(corners[0][0] - corners[1][0]), height: Math.abs(corners[0][1] - corners[1][1]) }
}

const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

async function convert({ bitmap, orientation, reducedBy, reduction, full, out }: Prepared): Promise<DecodedPhoto> {
  const { width, height } = out
  if (!(width > 0 && height > 0)) throw new DecodeError('the picture has no pixels')
  const data = new Uint16Array(width * height * 3)
  const bandRows = Math.min(BAND_ROWS, height)
  const canvas = new OffscreenCanvas(width, bandRows)
  try {
    const context = canvas.getContext('2d', { colorSpace: 'display-p3', willReadFrequently: true })
    if (!context) throw new DecodeError('no 2D canvas to read the picture with')
    // The colour space the browser really gave; the TypeScript library does not declare getContextAttributes on an
    // OffscreenCanvas context, which Chromium has.
    const attributes = (context as { getContextAttributes?: () => CanvasRenderingContext2DSettings }).getContextAttributes?.()
    const space: DevelopedSpace = attributes?.colorSpace === 'display-p3' ? 'display-p3' : 'srgb'
    // Every draw maps pixels one to one (whole-pixel shifts and quarter turns): no filtering.
    context.imageSmoothingEnabled = false
    const transform = orientationTransform(orientation, width, height)
    for (let top = 0; top < height; top += bandRows) {
      if (top > 0) await nextTask()
      const rows = Math.min(bandRows, height - top)
      context.setTransform(1, 0, 0, 1, 0, 0)
      context.fillStyle = '#fff' // transparency is flattened onto white
      context.fillRect(0, 0, width, bandRows)
      context.translate(0, -top)
      context.transform(...transform)
      // Only the part of the bitmap that lands on this band, drawn where the whole bitmap would put it.
      const s = sourceRect(transform, 0, top, width, rows)
      context.drawImage(bitmap, s.left, s.top, s.width, s.height, s.left, s.top, s.width, s.height)
      const rgba = context.getImageData(0, 0, width, rows, { colorSpace: space }).data
      let o = top * width * 3
      for (let i = 0; i < rgba.length; i += 4) {
        data[o++] = SRGB_TO_LINEAR16[rgba[i]]
        data[o++] = SRGB_TO_LINEAR16[rgba[i + 1]]
        data[o++] = SRGB_TO_LINEAR16[rgba[i + 2]]
      }
    }
    return {
      width,
      height,
      data,
      neutral: [1, 1, 1],
      crop: { left: 0, top: 0, width, height },
      model: '',
      lens: '',
      iso: 0,
      rgbCam: null,
      source: 'developed',
      reducedBy,
      reduction,
      space,
      full,
    }
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}
