// Decodes a RAW file with LibRaw (libraw-wasm), which runs in its own Web Worker: linear 16-bit camera RGB with the
// camera's white balance applied, demosaiced with AHD, rotated by the file's orientation.

import LibRaw from 'libraw-wasm'
import { neutralFromCamMul } from '../../domain/dcp/cameraTransform'
import type { PhotoSource } from './decodePhoto'
import { cropFromMetadata, outputSize, type Crop } from './orient'

export type { Crop } from './orient'

export interface RawImage {
  width: number
  height: number
  /** RGB, 3 values per pixel, linear, camera colour space, white balance applied. */
  data: Uint16Array
  neutral: [number, number, number]
  /** In this image's pixels, after orientation; the full frame when the camera gives none. */
  crop: Crop
  model: string
  lens: string
  iso: number
  /**
   * LibRaw's camera-to-sRGB matrix (rgb_cam, built from its own colour matrix for the model), 9 numbers row-major:
   * white-balanced camera RGB to linear sRGB (D65), each row summing to 1. null when LibRaw has none for the camera
   * (it then keeps the identity).
   */
  rgbCam: number[] | null
  /** Where the pixels come from; 'raw' from decodeRaw. */
  source: PhotoSource
  /** The whole factor the picture was reduced by before entering the engine; 1 from decodeRaw. */
  reducedBy: number
}

export class DecodeError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'DecodeError'
  }
}

const SETTINGS = {
  useCameraWb: true,
  outputColor: 0, // raw camera colour space
  outputBps: 16,
  noAutoBright: true,
  // Power 1, toe slope 1: linear. libraw-wasm 1.6.0 copies gamm into LibRaw's params.gamm only when the array holds all
  // six entries (its typings say two); a shorter array is ignored without error and LibRaw keeps its default BT.709
  // curve (0.45, 4.5). Entries 2 to 5 are outputs LibRaw computes itself.
  gamm: [1, 1, 0, 0, 0, 0] as unknown as [number, number],
  // Keep the camera's white level. LibRaw's default (0.75) replaces it by the frame's brightest value when that lies
  // above 75 % of it, brightening such a frame by up to 0.4 stops; below 0.00001 no adjustment is made (LibRaw
  // documentation, adjust_maximum_thr). libraw-wasm 1.6.0 reads it as adjustMaximumThr.
  adjustMaximumThr: 0,
  highlight: 0, // clip
  userQual: 3, // AHD
}

export async function decodeRaw(bytes: ArrayBuffer, opts: { half: boolean }): Promise<RawImage> {
  const raw = new LibRaw()
  // The library never settles its promises when the worker itself fails (for example its script does not load),
  // so the worker's error event rejects too. `worker` is not part of the typed API.
  const worker = (raw as unknown as { worker?: Worker }).worker
  const workerFailed = new Promise<never>((_, reject) => {
    worker?.addEventListener('error', (e) => reject(new Error(`decoder worker failed: ${e.message || 'unknown error'}`)))
  })
  workerFailed.catch(() => {})
  try {
    return await Promise.race([decode(raw, bytes, opts.half), workerFailed])
  } catch (e) {
    if (e instanceof DecodeError) throw e
    throw new DecodeError(`could not decode the RAW file: ${e instanceof Error ? e.message : String(e)}`, { cause: e })
  } finally {
    raw.dispose()
  }
}

/** The 3x3 part of LibRaw's 3x4 rgb_cam, or null when it is missing, not finite or the identity (no matrix known). */
export function rgbCamOf(rgbCam: number[][] | undefined): number[] | null {
  if (!rgbCam || rgbCam.length < 3) return null
  const m = rgbCam.slice(0, 3).flatMap((row) => row.slice(0, 3))
  if (m.length !== 9 || !m.every(Number.isFinite)) return null
  const identity = m.every((v, i) => Math.abs(v - (i % 4 === 0 ? 1 : 0)) < 1e-6)
  return identity ? null : m
}

async function decode(raw: LibRaw, bytes: ArrayBuffer, half: boolean): Promise<RawImage> {
  await raw.open(new Uint8Array(bytes), { ...SETTINGS, halfSize: half })
  const meta = await raw.metadata(true)
  // LibRaw's open() succeeds on files it cannot decode (a JPEG with EXIF, say) but finds no image size in them.
  if (!meta || !(meta.width > 0 && meta.height > 0)) throw new DecodeError('not a RAW file LibRaw can decode')
  const camMul = meta.color_data?.cam_mul
  if (!camMul) throw new DecodeError('the file has no camera white balance')
  const neutral = neutralFromCamMul(camMul)
  const crop = cropFromMetadata(meta, half)

  const img = await raw.imageData()
  if (!img) throw new DecodeError('LibRaw returned no image')
  if (img.colors !== 3 || img.bits !== 16 || !(img.data instanceof Uint16Array)) {
    throw new DecodeError(`unexpected LibRaw output: ${img.colors} colours, ${img.bits} bits`)
  }
  if (img.data.length !== img.width * img.height * 3) throw new DecodeError('LibRaw image data has the wrong length')
  // The crop is placed from the reported size and flip code; an output of another size would misplace it.
  const expected = outputSize(meta, half)
  if (img.width !== expected.width || img.height !== expected.height) {
    throw new DecodeError(`LibRaw output ${img.width}x${img.height} for flip ${meta.flip}, expected ${expected.width}x${expected.height}`)
  }
  if (crop.left + crop.width > img.width || crop.top + crop.height > img.height) {
    throw new DecodeError(`camera crop ${JSON.stringify(crop)} lies outside the ${img.width}x${img.height} image`)
  }

  return {
    width: img.width,
    height: img.height,
    data: img.data,
    neutral,
    crop,
    model: `${meta.camera_make} ${meta.camera_model}`.trim(),
    lens: meta.lens?.Lens || meta.lens?.makernotes?.Lens || '',
    iso: meta.iso_speed,
    rgbCam: rgbCamOf(meta.color_data?.rgb_cam),
    source: 'raw',
    reducedBy: 1,
  }
}
