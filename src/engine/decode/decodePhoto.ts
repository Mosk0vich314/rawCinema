// The one entry point for opening a photo: a RAW through LibRaw, a developed picture (a JPEG, or any still image the
// browser reads) or the JPEG preview inside a DNG through the browser (spec, "One decode entry point").

import { beyondCeiling, routePhoto, type DevelopedSpace, type ReductionReason } from '../../domain/photo/developed'
import { jpegSize } from '../../domain/photo/jpegSize'
import { readTiffInfo } from '../../domain/photo/tiff'
import { DecodeError, decodeRaw, type RawImage } from './decoder'
import { decodeDeveloped } from './developed'

/** 'preview': the developed picture taken from inside a DNG. */
export type PhotoSource = 'raw' | 'developed' | 'preview'

export interface DecodedPhoto extends RawImage {
  /** The colour space a developed picture was converted to; null for 'raw'. */
  space: DevelopedSpace | null
  /** Upright size a full-size decode of this source gives, after reduction; null for 'raw'. */
  full: { width: number; height: number } | null
  /** Why the picture was reduced (reducedBy above 1); null when it was not, and for 'raw'. */
  reduction: ReductionReason | null
}

/**
 * Without source, the path follows the file's first bytes (routePhoto); a RAW attempt that throws falls back to the
 * developed path or the preview where the route allows it, and when both fail the RAW attempt's error is thrown. With
 * source, that path alone is taken, so that a later decode of the same photo (the export) cannot come from another
 * source than the first. bytes stay intact.
 */
export async function decodePhoto(bytes: ArrayBuffer, opts: { half: boolean; source?: PhotoSource }): Promise<DecodedPhoto> {
  const { half } = opts
  const raw = async (): Promise<DecodedPhoto> => ({ ...(await decodeRaw(bytes.slice(0), { half })), space: null, full: null, reduction: null })
  const developed = () =>
    developedPath(() => {
      const size = jpegSize(bytes)
      refuseBeyondCeiling(size)
      return decodeDeveloped(new Blob([bytes]), { half, size })
    })
  const preview = () => developedPath(() => previewOf(bytes, half))
  const rawThen = async (fallback: () => Promise<DecodedPhoto>): Promise<DecodedPhoto> => {
    try {
      return await raw()
    } catch (rawError) {
      try {
        return await fallback()
      } catch {
        throw rawError
      }
    }
  }

  switch (opts.source ?? routePhoto(bytes)) {
    case 'raw':
      return raw()
    case 'developed':
      return developed()
    case 'preview':
      return preview()
    case 'raw-then-preview':
      return rawThen(preview)
    case 'raw-then-developed':
      return rawThen(developed)
  }
}

/** A JPEG that declares more pixels than the ceiling is refused before the browser is asked to decode it. */
function refuseBeyondCeiling(size: { width: number; height: number } | null): void {
  if (size && beyondCeiling(size)) throw new DecodeError(`the picture is too large: ${size.width}x${size.height} pixels`)
}

/** Every failure of the developed path is a DecodeError. */
async function developedPath(decode: () => Promise<DecodedPhoto>): Promise<DecodedPhoto> {
  try {
    return await decode()
  } catch (e) {
    if (e instanceof DecodeError) throw e
    throw new DecodeError(`could not decode the picture: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
  }
}

/** The JPEG preview of a DNG, turned by the DNG's Orientation unless the preview carries an Orientation of its own. */
async function previewOf(bytes: ArrayBuffer, half: boolean): Promise<DecodedPhoto> {
  const info = readTiffInfo(bytes)
  if (!info?.preview) throw new DecodeError('the file holds no JPEG preview the app can read')
  const { offset, length } = info.preview
  const piece = bytes.slice(offset, offset + length)
  const size = jpegSize(piece)
  refuseBeyondCeiling(size)
  const photo = await decodeDeveloped(new Blob([piece]), { half, orientation: info.orientation, size })
  return { ...photo, source: 'preview' }
}
