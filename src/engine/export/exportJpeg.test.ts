import { contextStub } from '../../ui/sala/canvas.testutil'
import { NO_LOOK } from '../../data/lookRecipes'
import { decodePhoto, type DecodedPhoto } from '../decode/decodePhoto'
import { createRenderer, type Renderer } from '../gl/renderer'
import { exportJpeg } from './exportJpeg'

vi.mock('../decode/decodePhoto', () => ({ decodePhoto: vi.fn() }))
vi.mock('../gl/renderer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../gl/renderer')>()),
  createRenderer: vi.fn(),
}))

const image = (): DecodedPhoto => ({
  width: 8,
  height: 6,
  data: new Uint16Array(8 * 6 * 3),
  neutral: [1, 1, 1],
  crop: { left: 1, top: 1, width: 4, height: 3 },
  model: '',
  lens: '',
  iso: 0,
  rgbCam: null,
  source: 'preview',
  reducedBy: 1,
  space: 'srgb',
  full: { width: 8, height: 6 },
})

let renderer: { [K in keyof Renderer]: ReturnType<typeof vi.fn> }

beforeEach(() => {
  renderer = {
    setImage: vi.fn(),
    setCamera: vi.fn(),
    setRecipe: vi.fn(),
    render: vi.fn(),
    readPixels: vi.fn(() => new Uint8Array(4 * 3 * 4)),
    isContextLost: vi.fn(() => false),
    onContextRestored: vi.fn(),
    destroy: vi.fn(),
  }
  vi.mocked(createRenderer).mockReset().mockImplementation(() => renderer as unknown as Renderer)
  vi.mocked(decodePhoto).mockReset().mockImplementation(async () => image())
  vi.stubGlobal(
    'ImageData',
    class {
      data: Uint8ClampedArray
      width: number
      height: number
      constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data
        this.width = width
        this.height = height
      }
    },
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(contextStub(vi.fn()))
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => callback(new Blob(['jpeg'])))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('exportJpeg', () => {
  it('decodes the photo at full size through the source it is given, and leaves the bytes intact', async () => {
    const bytes = new ArrayBuffer(16)
    await exportJpeg(bytes, NO_LOOK.recipe, null, { source: 'preview' })
    expect(decodePhoto).toHaveBeenCalledWith(bytes, { half: false, source: 'preview' })
    expect(bytes.byteLength).toBe(16)
    expect(renderer.render).toHaveBeenCalledWith(expect.objectContaining({ x: 1, y: 1, width: 4, height: 3 }))
  })

  it('lets the file decide the source when none is given', async () => {
    await exportJpeg(new ArrayBuffer(16), NO_LOOK.recipe, null)
    expect(vi.mocked(decodePhoto).mock.calls[0][1]).toEqual({ half: false, source: undefined })
  })
})
