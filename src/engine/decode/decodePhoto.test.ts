// The single decode entry point: which decoder each kind of file reaches, when the developed path is a fallback, and
// that a given source is taken alone. The two decoders are stand-ins; the files are synthetic (tiff.testutil.ts).
import { buildDngLike } from '../../domain/photo/tiff.testutil'
import { DecodeError, decodeRaw, type RawImage } from './decoder'
import { decodePhoto, type DecodedPhoto } from './decodePhoto'
import { decodeDeveloped } from './developed'

vi.mock('./decoder', async (importOriginal) => ({ ...(await importOriginal<typeof import('./decoder')>()), decodeRaw: vi.fn() }))
vi.mock('./developed', () => ({ decodeDeveloped: vi.fn() }))

const raw = (): RawImage => ({
  width: 2,
  height: 1,
  data: new Uint16Array(6),
  neutral: [0.5, 1, 0.4],
  crop: { left: 0, top: 0, width: 2, height: 1 },
  model: 'Synthetic',
  lens: '',
  iso: 100,
  rgbCam: null,
  source: 'raw',
  reducedBy: 1,
})

const developed = (): DecodedPhoto => ({
  ...raw(),
  neutral: [1, 1, 1],
  model: '',
  iso: 0,
  source: 'developed',
  space: 'display-p3',
  full: { width: 2, height: 1 },
})

/** SOI, a baseline frame header of 80x40 with three components, EOI. */
function jpeg(): ArrayBuffer {
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 40, 0, 80, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]).buffer
}

/** Bytes that are neither a JPEG nor a TIFF (a PNG signature, say). */
const unknown = () => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).buffer

const blobBytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer())
const developedCall = () => vi.mocked(decodeDeveloped).mock.calls[0]

beforeEach(() => {
  vi.mocked(decodeRaw).mockReset().mockImplementation(async () => raw())
  vi.mocked(decodeDeveloped).mockReset().mockImplementation(async () => developed())
})

describe('decodePhoto without a source', () => {
  it('sends a JPEG to the developed path with its frame-header size, and never to LibRaw', async () => {
    const bytes = jpeg()
    const photo = await decodePhoto(bytes, { half: true })
    expect(decodeRaw).not.toHaveBeenCalled()
    const [blob, opts] = developedCall()
    expect(await blobBytes(blob)).toEqual(new Uint8Array(bytes))
    expect(opts).toEqual({ half: true, size: { width: 80, height: 40 } })
    expect(photo.source).toBe('developed')
  })

  it('sends a TIFF that is not a DNG to LibRaw alone; its error is not followed by a fallback', async () => {
    const { buffer } = buildDngLike({ dng: false, previews: [{ width: 80, height: 40 }] })
    const photo = await decodePhoto(buffer, { half: false })
    expect(decodeRaw).toHaveBeenCalledWith(expect.any(ArrayBuffer), { half: false })
    expect(photo).toMatchObject({ source: 'raw', reducedBy: 1, space: null, full: null })

    const error = new DecodeError('not a RAW file LibRaw can decode')
    vi.mocked(decodeRaw).mockRejectedValueOnce(error)
    await expect(decodePhoto(buffer, { half: false })).rejects.toBe(error)
    expect(decodeDeveloped).not.toHaveBeenCalled()
  })

  it('opens a DNG with a preview through LibRaw while LibRaw decodes it', async () => {
    const { buffer } = buildDngLike({ rawCompression: 7, previews: [{ width: 80, height: 40 }] })
    const photo = await decodePhoto(buffer, { half: true })
    expect(photo.source).toBe('raw')
    expect(decodeDeveloped).not.toHaveBeenCalled()
  })

  it('falls back to the preview of a DNG only when LibRaw throws', async () => {
    const { buffer, previews } = buildDngLike({ rawCompression: 7, orientation: 8, previews: [{ width: 80, height: 40 }] })
    vi.mocked(decodeRaw).mockRejectedValueOnce(new DecodeError('LibRaw returned no image'))
    const photo = await decodePhoto(buffer, { half: true })
    const [blob, opts] = developedCall()
    expect(await blobBytes(blob)).toEqual(new Uint8Array(buffer, previews[0].offset, previews[0].length))
    expect(opts).toMatchObject({ half: true, orientation: 8 })
    expect(photo.source).toBe('preview')
  })

  it('goes straight to the preview of a DNG whose raw data is JPEG XL, without LibRaw', async () => {
    const { buffer } = buildDngLike({ rawCompression: 52546, previews: [{ width: 80, height: 40 }] })
    const photo = await decodePhoto(buffer, { half: false })
    expect(decodeRaw).not.toHaveBeenCalled()
    expect(decodeDeveloped).toHaveBeenCalledTimes(1)
    expect(photo.source).toBe('preview')
  })

  it('tries LibRaw first on an unknown file and the developed path only when LibRaw throws', async () => {
    const photo = await decodePhoto(unknown(), { half: true })
    expect(photo.source).toBe('raw')
    expect(decodeDeveloped).not.toHaveBeenCalled()

    vi.mocked(decodeRaw).mockRejectedValueOnce(new DecodeError('not a RAW file LibRaw can decode'))
    const fallback = await decodePhoto(unknown(), { half: true })
    expect(fallback.source).toBe('developed')
    const [blob, opts] = developedCall()
    expect(await blobBytes(blob)).toEqual(new Uint8Array(unknown()))
    expect(opts).toEqual({ half: true, size: null })
  })

  it('throws the error of the RAW attempt when both paths fail', async () => {
    const rawError = new DecodeError('not a RAW file LibRaw can decode')
    vi.mocked(decodeDeveloped).mockRejectedValue(new DecodeError('the browser cannot read this picture'))

    vi.mocked(decodeRaw).mockRejectedValueOnce(rawError)
    await expect(decodePhoto(unknown(), { half: true })).rejects.toBe(rawError)

    const { buffer } = buildDngLike({ rawCompression: 7, previews: [{ width: 80, height: 40 }] })
    vi.mocked(decodeRaw).mockRejectedValueOnce(rawError)
    await expect(decodePhoto(buffer, { half: true })).rejects.toBe(rawError)
    expect(decodeDeveloped).toHaveBeenCalledTimes(2)
  })

  it("leaves the caller's bytes intact: LibRaw gets a copy", async () => {
    const bytes = unknown()
    await decodePhoto(bytes, { half: true })
    const given = vi.mocked(decodeRaw).mock.calls[0][0]
    expect(given).not.toBe(bytes)
    expect(new Uint8Array(given)).toEqual(new Uint8Array(bytes))
    expect(bytes.byteLength).toBe(12)
  })
})

describe('decodePhoto with a source', () => {
  it("'raw' on a JPEG calls LibRaw alone, and its error is not followed by a fallback", async () => {
    const error = new DecodeError('not a RAW file LibRaw can decode')
    vi.mocked(decodeRaw).mockRejectedValueOnce(error)
    await expect(decodePhoto(jpeg(), { half: false, source: 'raw' })).rejects.toBe(error)
    expect(decodeRaw).toHaveBeenCalledTimes(1)
    expect(decodeDeveloped).not.toHaveBeenCalled()
  })

  it("'developed' decodes the whole file in the browser, also a TIFF", async () => {
    const { buffer } = buildDngLike({ dng: false, previews: [] })
    const photo = await decodePhoto(buffer, { half: false, source: 'developed' })
    expect(decodeRaw).not.toHaveBeenCalled()
    const [blob, opts] = developedCall()
    expect(await blobBytes(blob)).toEqual(new Uint8Array(buffer))
    expect(opts).toEqual({ half: false, size: null })
    expect(photo.source).toBe('developed')
  })

  it("'developed' turns any failure into a DecodeError", async () => {
    vi.mocked(decodeDeveloped).mockRejectedValueOnce(new TypeError('createImageBitmap failed'))
    await expect(decodePhoto(jpeg(), { half: false, source: 'developed' })).rejects.toBeInstanceOf(DecodeError)
  })

  it("'preview' passes the TIFF's orientation and exactly the preview's bytes, even where LibRaw could decode", async () => {
    const { buffer, previews } = buildDngLike({ rawCompression: 7, orientation: 6, previews: [{ width: 80, height: 40, length: 120 }] })
    const photo = await decodePhoto(buffer, { half: true, source: 'preview' })
    expect(decodeRaw).not.toHaveBeenCalled()
    const [blob, opts] = developedCall()
    expect(await blobBytes(blob)).toEqual(new Uint8Array(buffer, previews[0].offset, 120))
    expect(opts).toEqual({ half: true, orientation: 6, size: null })
    expect(photo.source).toBe('preview')
  })

  it("'preview' throws DecodeError on a TIFF without a preview and on a file that is not a TIFF", async () => {
    const { buffer } = buildDngLike({ rawCompression: 7, previews: [] })
    await expect(decodePhoto(buffer, { half: true, source: 'preview' })).rejects.toBeInstanceOf(DecodeError)
    await expect(decodePhoto(jpeg(), { half: true, source: 'preview' })).rejects.toBeInstanceOf(DecodeError)
    expect(decodeRaw).not.toHaveBeenCalled()
    expect(decodeDeveloped).not.toHaveBeenCalled()
  })
})
