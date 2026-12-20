import { act, cleanup, render } from '@testing-library/react'
import { contextStub } from './canvas.testutil'
import { DatabaseBlocked, db } from '../../data/db'
import { resetDb } from '../../data/db.testutil'
import { toFile } from '../../data/files.testutil'
import { NO_LOOK } from '../../data/lookRecipes'
import { NEUTRAL_FRAME, type FrameChoice } from '../../domain/frame/frame'
import { buildDcp, profileTags } from '../../domain/dcp/dcp.testutil'
import { DecodeError } from '../../engine/decode/decoder'
import { decodePhoto, type DecodedPhoto } from '../../engine/decode/decodePhoto'
import { exportJpeg } from '../../engine/export/exportJpeg'
import { createRenderer, type Renderer } from '../../engine/gl/renderer'
import { messageOf, usePhotoSession, type PhotoSession } from './usePhotoSession'

vi.mock('../../engine/decode/decodePhoto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../engine/decode/decodePhoto')>()),
  decodePhoto: vi.fn(),
}))
vi.mock('../../engine/gl/renderer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../engine/gl/renderer')>()),
  createRenderer: vi.fn(),
}))
vi.mock('../../engine/export/exportJpeg', () => ({ exportJpeg: vi.fn() }))

const MODEL = 'Sony ILCE-6700'

const image = (): DecodedPhoto => ({
  width: 8,
  height: 6,
  data: new Uint16Array(8 * 6 * 3),
  neutral: [0.5, 1, 0.4],
  crop: { left: 1, top: 1, width: 4, height: 3 },
  model: MODEL,
  lens: '',
  iso: 100,
  rgbCam: null,
  source: 'raw',
  reducedBy: 1,
  space: null,
  full: null,
  reduction: null,
})

const DEVELOPED_NOTE = 'Foto già sviluppata (JPEG): i look sono pensati per i RAW, qui la resa è indicativa.'
const PREVIEW_NOTE =
  "Questo DNG non si può ancora decodificare: uso l'anteprima JPEG che contiene. I look sono pensati per i RAW, qui la resa è indicativa."

/** What the decoder gives for a JPEG: no camera, no neutral, the colour space it was converted to. */
const developedImage = (over: Partial<DecodedPhoto> = {}): DecodedPhoto => ({
  ...image(),
  model: '',
  neutral: [1, 1, 1],
  source: 'developed',
  space: 'display-p3',
  full: { width: 8, height: 6 },
  reduction: null,
  ...over,
})

let renderer: { [K in keyof Renderer]: ReturnType<typeof vi.fn> }
let session: PhotoSession

function Harness() {
  session = usePhotoSession()
  return <canvas key={session.canvasKey} ref={session.canvasRef} />
}

const storeCamera = () =>
  db.putCamera({ model: MODEL, profileName: 'Adobe Standard', bytes: buildDcp(profileTags({ 50708: MODEL, 50936: 'Adobe Standard' })) })
const openPhoto = (name = 'foto-prova.ARW') => act(async () => session.open(toFile(name, 'raw bytes')))
const lastCamera = () => renderer.setCamera.mock.lastCall?.[0] as { temperature: number; tint: number } | null

beforeEach(async () => {
  await resetDb()
  renderer = {
    setImage: vi.fn(),
    setCamera: vi.fn(),
    setRecipe: vi.fn(),
    render: vi.fn(),
    readPixels: vi.fn(),
    isContextLost: vi.fn(() => false),
    onContextRestored: vi.fn(),
    destroy: vi.fn(),
    setCrop: vi.fn(),
  }
  vi.mocked(createRenderer).mockReset().mockImplementation(() => renderer as unknown as Renderer)
  vi.mocked(decodePhoto).mockReset().mockImplementation(async () => image())
  vi.mocked(exportJpeg).mockReset().mockImplementation(async () => new Blob(['jpeg'], { type: 'image/jpeg' }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(contextStub(vi.fn()))
  // The finished JPEG goes to the share sheet, not to a download (jsdom cannot navigate).
  Object.assign(navigator, { canShare: vi.fn(() => true), share: vi.fn().mockResolvedValue(undefined) })
  render(<Harness />)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, 'canShare')
  Reflect.deleteProperty(navigator, 'share')
})

describe('usePhotoSession white balance', () => {
  it('gives the renderer the camera for the chosen white balance and reports it as the camera in use', async () => {
    await storeCamera()
    await openPhoto()
    expect(session.photo?.asShot).toEqual({ temperature: expect.any(Number), tint: expect.any(Number) })
    expect(session.whiteBalance).toBeNull()
    const asShot = lastCamera()
    expect(asShot).toBe(session.camera)

    act(() => session.setWhiteBalance({ temperature: 3000, tint: 10 }))
    expect(session.whiteBalance).toEqual({ temperature: 3000, tint: 10 })
    expect(lastCamera()).toMatchObject({ temperature: 3000, tint: 10 })
    expect(session.camera).toBe(lastCamera())

    act(() => session.setWhiteBalance(null))
    expect(session.whiteBalance).toBeNull()
    expect(lastCamera()).toBe(asShot)
    expect(session.camera).toBe(asShot)
  })

  it('goes back to the as-shot camera when another photo is opened', async () => {
    await storeCamera()
    await openPhoto()
    act(() => session.setWhiteBalance({ temperature: 3000, tint: 0 }))
    await openPhoto('altra-prova.ARW')
    expect(session.whiteBalance).toBeNull()
    expect(lastCamera()?.temperature).not.toBe(3000)
    expect(session.camera).toBe(lastCamera())
  })

  it('keeps the open photo\'s camera profile basis when opening another photo fails', async () => {
    await storeCamera()
    await openPhoto()
    act(() => session.setWhiteBalance({ temperature: 3000, tint: 0 }))
    const before = lastCamera()
    act(() => session.setWhiteBalance(null))
    vi.mocked(decodePhoto).mockImplementationOnce(async () => ({ ...image(), neutral: [0.3, 1, 0.9] }))
    renderer.setImage.mockImplementationOnce(() => {
      throw new Error('no memory for the texture')
    })
    await openPhoto('altra-prova.ARW')
    expect(session.error).toContain('no memory for the texture')
    expect(session.photo?.name).toBe('foto-prova.ARW')
    act(() => session.setWhiteBalance({ temperature: 3000, tint: 0 }))
    expect(lastCamera()).toEqual(before)
  })

  it('exports with the chosen white balance and draws the preview with it again afterwards', async () => {
    await storeCamera()
    await openPhoto()
    act(() => session.setWhiteBalance({ temperature: 3000, tint: 0 }))
    await act(async () => session.exportJpeg(NO_LOOK.recipe, null))
    expect(vi.mocked(exportJpeg).mock.calls[0][2]).toMatchObject({ temperature: 3000, tint: 0 })
    expect(lastCamera()).toMatchObject({ temperature: 3000, tint: 0 })
    expect(session.whiteBalance).toEqual({ temperature: 3000, tint: 0 })
  })

  it('has no as-shot value and ignores a white balance without a camera profile', async () => {
    await openPhoto()
    expect(session.photo?.asShot).toBeNull()
    const calls = renderer.setCamera.mock.calls.length
    act(() => session.setWhiteBalance({ temperature: 3000, tint: 0 }))
    expect(session.whiteBalance).toBeNull()
    expect(session.camera).toBeNull()
    expect(renderer.setCamera.mock.calls).toHaveLength(calls)
  })
})

describe('usePhotoSession developed photos', () => {
  it('opens a developed photo with the developed camera, no camera profile and the developed note', async () => {
    const getCamera = vi.spyOn(db, 'getCamera')
    vi.mocked(decodePhoto).mockImplementation(async () => developedImage())
    await openPhoto('foto.jpg')
    expect(getCamera).not.toHaveBeenCalled()
    expect(lastCamera()).toMatchObject({ developed: true })
    expect(session.camera).toBe(lastCamera())
    expect(session.photo).toMatchObject({ source: 'developed', asShot: null, cameraNote: DEVELOPED_NOTE })
    // The camera of a Display P3 picture is not that of an sRGB one.
    const p3 = lastCamera() as unknown as { cameraToProPhoto: number[] }
    vi.mocked(decodePhoto).mockImplementation(async () => developedImage({ space: 'srgb' }))
    await openPhoto('altra.jpg')
    expect((lastCamera() as unknown as { cameraToProPhoto: number[] }).cameraToProPhoto).not.toEqual(p3.cameraToProPhoto)
  })

  it('takes sRGB for a developed photo that names no space', async () => {
    vi.mocked(decodePhoto).mockImplementation(async () => developedImage({ space: null }))
    await openPhoto('foto.jpg')
    expect(session.photo?.camera).toMatchObject({ developed: true })
  })

  it('has no white balance to choose for a developed photo', async () => {
    vi.mocked(decodePhoto).mockImplementation(async () => developedImage())
    await openPhoto('foto.jpg')
    const calls = renderer.setCamera.mock.calls.length
    act(() => session.setWhiteBalance({ temperature: 3000, tint: 0 }))
    expect(session.whiteBalance).toBeNull()
    expect(renderer.setCamera.mock.calls).toHaveLength(calls)
  })

  it('says that the preview of a DNG is used', async () => {
    vi.mocked(decodePhoto).mockImplementation(async () => developedImage({ source: 'preview' }))
    await openPhoto('foto.dng')
    expect(session.photo).toMatchObject({ source: 'preview', asShot: null, cameraNote: PREVIEW_NOTE })
    expect(lastCamera()).toMatchObject({ developed: true })
  })

  it('adds the full-size reduced dimensions to the note of a photo above 60 megapixels', async () => {
    // Opened at half size of the reduced picture: 2500x1500 on screen, 5000x3000 at full size.
    vi.mocked(decodePhoto).mockImplementation(async () =>
      developedImage({ reducedBy: 2, reduction: 'megapixels', width: 2500, height: 1500, full: { width: 5000, height: 3000 } }),
    )
    await openPhoto('grande.jpg')
    expect(session.photo?.cameraNote).toBe(
      `${DEVELOPED_NOTE} La foto supera i 60 megapixel: è stata ridotta a 5000x3000.`,
    )
  })

  it('says that a photo too wide for the graphics was reduced, not that it has too many megapixels', async () => {
    vi.mocked(decodePhoto).mockImplementation(async () =>
      developedImage({ reducedBy: 2, reduction: 'side', width: 4250, height: 875, full: { width: 8500, height: 1750 } }),
    )
    await openPhoto('larga.jpg')
    expect(session.photo?.cameraNote).toBe(`${DEVELOPED_NOTE} La foto è troppo larga per la grafica: è stata ridotta a 8500x1750.`)
  })

  it('does not add the reduced note when the photo was not reduced', async () => {
    vi.mocked(decodePhoto).mockImplementation(async () => developedImage({ reducedBy: 1 }))
    await openPhoto('foto.jpg')
    expect(session.photo?.cameraNote).toBe(DEVELOPED_NOTE)
  })

  it('lets the decoder choose the source on a first open, and gives a RAW the source raw', async () => {
    await openPhoto()
    expect(vi.mocked(decodePhoto).mock.calls[0]).toEqual([expect.any(ArrayBuffer), { half: true, source: undefined }])
    expect(session.photo?.source).toBe('raw')
  })

  it('exports from the source on screen and rebuilds the preview from that source', async () => {
    vi.mocked(decodePhoto).mockImplementation(async () => developedImage({ source: 'preview' }))
    await openPhoto('foto.dng')
    await act(async () => session.exportJpeg(NO_LOOK.recipe, null))
    expect(vi.mocked(exportJpeg).mock.calls[0][3]).toMatchObject({ source: 'preview' })
    expect(vi.mocked(decodePhoto)).toHaveBeenCalledTimes(2)
    expect(vi.mocked(decodePhoto).mock.calls[1][1]).toEqual({ half: true, source: 'preview' })
    expect(session.photo?.cameraNote).toBe(PREVIEW_NOTE)
    expect(lastCamera()).toMatchObject({ developed: true })
  })

  it('exports a RAW with the source raw', async () => {
    await openPhoto()
    await act(async () => session.exportJpeg(NO_LOOK.recipe, null))
    expect(vi.mocked(exportJpeg).mock.calls[0][3]).toMatchObject({ source: 'raw' })
    expect(vi.mocked(decodePhoto).mock.calls[1][1]).toEqual({ half: true, source: 'raw' })
  })

  it('passes a shape to the export and its format to the file name', async () => {
    await openPhoto('DSC1.ARW')
    const frame: FrameChoice = { ...NEUTRAL_FRAME, format: '2.39:1', bars: true, caption: true }
    await act(async () => session.exportJpeg(NO_LOOK.recipe, 'Look', undefined, { frame, caption: 'LOOK · 1962' }))
    expect(vi.mocked(exportJpeg).mock.calls[0][3]).toEqual({
      onProgress: expect.any(Function),
      source: 'raw',
      frame,
      caption: 'LOOK · 1962',
    })
    expect(session.exported).toBe('DSC1-Look 2.39.jpg')
  })

  it('exports without a shape as before', async () => {
    await openPhoto('DSC1.ARW')
    await act(async () => session.exportJpeg(NO_LOOK.recipe, 'Look'))
    expect(vi.mocked(exportJpeg).mock.calls[0][3]).toEqual({ onProgress: expect.any(Function), source: 'raw' })
    expect(session.exported).toBe('DSC1-Look.jpg')
  })
})

describe('usePhotoSession area', () => {
  // The preview of image() is 8 x 6 with the framing { left: 1, top: 1, width: 4, height: 3 }; jsdom gives the canvas
  // no width, so draw renders at the window's width, capped at the area's own width.
  const AREA = { left: 2, top: 1, width: 4, height: 2 }
  const lastView = () => renderer.render.mock.lastCall?.[0]

  it('draws the area set, with the vignette centred on it, and the framing again once it is cleared', async () => {
    await openPhoto()
    expect(session.area).toBeNull()
    act(() => session.setArea(AREA))
    expect(session.area).toEqual(AREA)
    expect(renderer.setCrop).toHaveBeenLastCalledWith(AREA)
    act(() => session.draw(NO_LOOK.recipe))
    expect(lastView()).toEqual({ x: 2, y: 1, width: 4, height: 2, outWidth: 4, outHeight: 2 })

    act(() => session.setArea(null))
    expect(session.area).toBeNull()
    expect(renderer.setCrop).toHaveBeenLastCalledWith(image().crop)
    act(() => session.draw(NO_LOOK.recipe))
    expect(lastView()).toEqual({ x: 1, y: 1, width: 4, height: 3, outWidth: 4, outHeight: 3 })
  })

  it('starts another photo on its own framing', async () => {
    await openPhoto()
    act(() => session.setArea(AREA))
    await openPhoto('altra-prova.ARW')
    expect(session.area).toBeNull()
    act(() => session.draw(NO_LOOK.recipe))
    expect(lastView()).toMatchObject({ x: 1, y: 1, width: 4, height: 3 })
  })

  it('keeps the area on the preview rebuilt after an export, set before it is drawn', async () => {
    await openPhoto()
    act(() => session.setArea(AREA))
    await act(async () => session.exportJpeg(NO_LOOK.recipe, null))
    expect(session.area).toEqual(AREA)
    const order = (fn: ReturnType<typeof vi.fn>) => fn.mock.invocationCallOrder.at(-1)!
    expect(renderer.setCrop).toHaveBeenLastCalledWith(AREA)
    expect(order(renderer.setImage)).toBeLessThan(order(renderer.setCrop))
    expect(order(renderer.setCrop)).toBeLessThan(order(renderer.render))
    expect(lastView()).toMatchObject({ x: 2, y: 1, width: 4, height: 2 })
  })

  it('reports a crop the renderer refuses and keeps the area it had', async () => {
    await openPhoto()
    renderer.setCrop.mockImplementationOnce(() => {
      throw new Error('crop outside the image')
    })
    act(() => session.setArea({ left: 6, top: 0, width: 4, height: 2 }))
    expect(session.error).toContain('crop outside the image')
    expect(session.area).toBeNull()
  })
})

describe('messageOf', () => {
  it('tells the user to close the other windows when the database upgrade is blocked', () => {
    expect(messageOf(new DatabaseBlocked())).toBe('Chiudi le altre finestre di rawCinema e riapri')
  })

  it('names a RAW or a JPEG when a file cannot be opened', () => {
    expect(messageOf(new DecodeError('x'))).toBe('Non riesco ad aprire questo file. Scegli un RAW della fotocamera o una JPEG.')
  })
})
