import { act, cleanup, render } from '@testing-library/react'
import { contextStub } from './canvas.testutil'
import { DatabaseBlocked, db } from '../../data/db'
import { resetDb } from '../../data/db.testutil'
import { toFile } from '../../data/files.testutil'
import { NO_LOOK } from '../../data/lookRecipes'
import { buildDcp, profileTags } from '../../domain/dcp/dcp.testutil'
import { decodeRaw, type RawImage } from '../../engine/decode/decoder'
import { exportJpeg } from '../../engine/export/exportJpeg'
import { createRenderer, type Renderer } from '../../engine/gl/renderer'
import { messageOf, usePhotoSession, type PhotoSession } from './usePhotoSession'

vi.mock('../../engine/decode/decoder', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../engine/decode/decoder')>()),
  decodeRaw: vi.fn(),
}))
vi.mock('../../engine/gl/renderer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../engine/gl/renderer')>()),
  createRenderer: vi.fn(),
}))
vi.mock('../../engine/export/exportJpeg', () => ({ exportJpeg: vi.fn() }))

const MODEL = 'Sony ILCE-6700'

const image = (): RawImage => ({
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
  }
  vi.mocked(createRenderer).mockReset().mockImplementation(() => renderer as unknown as Renderer)
  vi.mocked(decodeRaw).mockReset().mockImplementation(async () => image())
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
    vi.mocked(decodeRaw).mockImplementationOnce(async () => ({ ...image(), neutral: [0.3, 1, 0.9] }))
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

describe('messageOf', () => {
  it('tells the user to close the other windows when the database upgrade is blocked', () => {
    expect(messageOf(new DatabaseBlocked())).toBe('Chiudi le altre finestre di rawCinema e riapri')
  })
})
