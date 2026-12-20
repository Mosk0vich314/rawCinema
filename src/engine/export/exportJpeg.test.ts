import { contextStub } from '../../ui/sala/canvas.testutil'
import { NO_LOOK } from '../../data/lookRecipes'
import { decodePhoto, type DecodedPhoto } from '../decode/decodePhoto'
import { developedCamera } from '../../domain/photo/developed'
import { createRenderer, type Renderer, type SourceImage } from '../gl/renderer'
import { layoutFrame, NEUTRAL_FRAME, reducedImageOf, type FrameChoice } from '../../domain/frame/frame'
import { CAPTION_FONT, exportJpeg } from './exportJpeg'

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
  reduction: null,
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
    setCrop: vi.fn(),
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

/** A 2D context that records its calls and the canvas size at each call; measureText gives width per character. */
function recordingContext(charWidth = 10) {
  const calls: { name: string; args: unknown[]; fillStyle: unknown; font: unknown }[] = []
  const state: Record<string, unknown> = {}
  let canvas: HTMLCanvasElement | null = null
  const context = new Proxy(state, {
    get: (target, key) => {
      if (key === 'canvas') return canvas
      if (key === 'measureText') return (text: string) => ({ width: text.length * charWidth * (parseFloat(String(target.font)) / 10) })
      if (typeof key === 'string' && key in target) return target[key]
      return (...args: unknown[]) => calls.push({ name: String(key), args, fillStyle: target.fillStyle, font: target.font })
    },
    set: (target, key, value) => {
      target[key as string] = value
      return true
    },
  })
  const sizes: [number, number][] = []
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    canvas = this
    sizes.push([this.width, this.height])
    return context as unknown as CanvasRenderingContext2D
  } as never)
  return { calls, state, sizes }
}

const sized = (width: number, height: number, crop = { left: 0, top: 0, width, height }) => (): DecodedPhoto => ({
  ...image(),
  width,
  height,
  data: new Uint16Array(0),
  crop,
  full: { width, height },
})

/** The renderer's views, without the output size. */
const views = () => renderer.render.mock.calls.map(([v]) => v as { x: number; y: number; width: number; height: number; outWidth: number; outHeight: number })

describe('exportJpeg', () => {
  it('decodes the photo at full size through the source it is given, and leaves the bytes intact', async () => {
    const bytes = new ArrayBuffer(16)
    await exportJpeg(bytes, NO_LOOK.recipe, null, { source: 'preview' })
    expect(decodePhoto).toHaveBeenCalledWith(bytes, { half: false, source: 'preview' })
    expect(bytes.byteLength).toBe(16)
    expect(renderer.render).toHaveBeenCalledWith(expect.objectContaining({ x: 1, y: 1, width: 4, height: 3 }))
  })

  it('returns the encoded JPEG, reports progress up to 1 and frees the renderer', async () => {
    const progress: number[] = []
    const blob = await exportJpeg(new ArrayBuffer(16), NO_LOOK.recipe, null, { onProgress: (f) => progress.push(f) })
    expect(blob.size).toBe(4) // what toBlob gave
    expect(progress[0]).toBe(0)
    expect(progress.at(-1)).toBe(1)
    expect(progress).toEqual([...progress].sort((a, b) => a - b))
    expect(renderer.setImage).toHaveBeenCalledWith(expect.objectContaining({ width: 8, height: 6 }), { keepData: false })
    expect(renderer.destroy).toHaveBeenCalled()
  })

  it("renders a developed picture whose decoded space is the one its camera was built for", async () => {
    const camera = developedCamera('srgb')
    await exportJpeg(new ArrayBuffer(16), NO_LOOK.recipe, camera, { source: 'developed' })
    expect(renderer.setCamera).toHaveBeenCalledWith(camera)
  })

  it('stops when the space of the full-size decode is not the space of the preview the camera was built for', async () => {
    await expect(exportJpeg(new ArrayBuffer(16), NO_LOOK.recipe, developedCamera('display-p3'))).rejects.toThrow(/display-p3/)
    expect(renderer.render).not.toHaveBeenCalled()
    vi.mocked(decodePhoto).mockImplementation(async () => ({ ...image(), source: 'raw', space: null }))
    await expect(exportJpeg(new ArrayBuffer(16), NO_LOOK.recipe, developedCamera('srgb'))).rejects.toThrow(/no colour space/)
  })
})

describe('exportJpeg with a frame', () => {
  const bars: FrameChoice = { ...NEUTRAL_FRAME, format: '2.39:1', bars: true }

  it('keeps a 400x300 file for 2.39:1 with bars, renders exactly the source and fills the bars with black', async () => {
    vi.mocked(decodePhoto).mockImplementation(async () => sized(400, 300)())
    const { calls, sizes } = recordingContext()
    await exportJpeg(new ArrayBuffer(16), NO_LOOK.recipe, null, { frame: bars })
    const layout = layoutFrame(sized(400, 300)(), bars, false)
    expect(sizes).toEqual([[400, 300]])
    expect(renderer.setImage).toHaveBeenCalledWith(expect.objectContaining({ crop: layout.source }), { keepData: false })
    const { left, top, width, height } = layout.source
    expect(views()).toEqual([{ x: left, y: top, width, height, outWidth: 400, outHeight: height }])
    const fill = calls.find((c) => c.name === 'fillRect')!
    expect(fill.args).toEqual([0, 0, 400, 300])
    expect(fill.fillStyle).toBe('#000')
    const put = calls.find((c) => c.name === 'putImageData')!
    expect(put.args.slice(1)).toEqual([layout.picture.x, layout.picture.y])
    expect(calls.findIndex((c) => c.name === 'fillRect')).toBeLessThan(calls.findIndex((c) => c.name === 'putImageData'))
  })

  it('gives the same views and canvas size with the neutral choice as with no frame', async () => {
    vi.mocked(decodePhoto).mockImplementation(async () => sized(5000, 3000, { left: 10, top: 20, width: 4500, height: 2900 })())
    const { calls, sizes } = recordingContext()
    await exportJpeg(new ArrayBuffer(16), NO_LOOK.recipe, null)
    const plain = { views: views(), image: renderer.setImage.mock.calls[0], sizes: [...sizes], calls: calls.map((c) => c.name) }
    renderer.render.mockClear()
    renderer.setImage.mockClear()
    sizes.length = 0
    calls.length = 0
    await exportJpeg(new ArrayBuffer(16), NO_LOOK.recipe, null, { frame: NEUTRAL_FRAME, caption: 'TITOLO · 1962' })
    expect(plain.views).toHaveLength(6)
    expect(views()).toEqual(plain.views)
    expect(plain.sizes).toEqual([[4500, 2900]])
    expect(sizes).toEqual(plain.sizes)
    expect(renderer.setImage.mock.calls[0]).toEqual(plain.image)
    expect(plain.calls).toEqual(Array(6).fill('putImageData'))
    expect(calls.map((c) => c.name)).toEqual(plain.calls)
  })

  it('renders a reduced file from an area-averaged copy of the whole image, in whole-pixel tiles', async () => {
    // 4800x1200 at 2.39:1 with bars, long edge 3840: scale 0.8, a picture 2294x960 between side bars of 774 and
    // 772 pixels (it starts on an even column), two tiles.
    const flat = (): DecodedPhoto => ({ ...sized(4800, 1200)(), data: new Uint16Array(4800 * 1200 * 3).fill(1000) })
    vi.mocked(decodePhoto).mockImplementation(async () => flat())
    const frame: FrameChoice = { ...bars, size: 3840 }
    const { calls, sizes } = recordingContext()
    await exportJpeg(new ArrayBuffer(16), NO_LOOK.recipe, null, { frame })
    const layout = layoutFrame(flat(), frame, false)
    const { picture } = layout
    expect(layout.scale).toBeCloseTo(0.8, 12)
    expect(picture).toEqual({ x: 774, y: 0, width: 2294, height: 960 })
    expect(sizes).toEqual([[3840, 960]])
    const reduced = reducedImageOf(flat(), layout)
    expect(reduced).toEqual({ width: 3840, height: 960, crop: { left: 773, top: 0, width: 2294, height: 960 } })
    const [given, options] = renderer.setImage.mock.calls[0] as [SourceImage, unknown]
    expect(options).toEqual({ keepData: false })
    expect([given.width, given.height, given.crop]).toEqual([3840, 960, reduced.crop])
    expect(given.data).toHaveLength(3840 * 960 * 3)
    expect(new Set(given.data)).toEqual(new Set([1000]))
    expect(views()).toEqual([
      { x: 773, y: 0, width: 2048, height: 960, outWidth: 2048, outHeight: 960 },
      { x: 773 + 2048, y: 0, width: 246, height: 960, outWidth: 246, outHeight: 960 },
    ])
    expect(calls.filter((c) => c.name === 'putImageData').map((c) => c.args.slice(1))).toEqual([[774, 0], [774 + 2048, 0]])
    expect(calls.findIndex((c) => c.name === 'fillRect')).toBeLessThan(calls.findIndex((c) => c.name === 'putImageData'))
  })

  it('draws the caption after the last tile, centred in its bar, in the caption colour', async () => {
    vi.mocked(decodePhoto).mockImplementation(async () => sized(1600, 1200)())
    const frame: FrameChoice = { ...bars, caption: true }
    const { calls } = recordingContext()
    await exportJpeg(new ArrayBuffer(16), NO_LOOK.recipe, null, { frame, caption: 'PROVA · 1962' })
    const { caption } = layoutFrame(sized(1600, 1200)(), frame, true)
    const text = calls.find((c) => c.name === 'fillText')!
    expect(text.args).toEqual(['PROVA · 1962', caption!.centreX, caption!.centreY])
    expect(text.fillStyle).toBe('#d8d4cc')
    expect(text.font).toBe(`${caption!.textHeight}px ${CAPTION_FONT}`)
    expect(CAPTION_FONT).toBe('Georgia, "Noto Serif", "Times New Roman", serif')
    expect(calls.map((c) => c.name).lastIndexOf('putImageData')).toBeLessThan(calls.indexOf(text))
  })

  it('draws a letter-spaced caption half a space to the right, so that its ink is centred', async () => {
    vi.mocked(decodePhoto).mockImplementation(async () => sized(1600, 1200)())
    const frame: FrameChoice = { ...bars, caption: true }
    const { calls, state } = recordingContext()
    state.letterSpacing = '0px' // a context that supports the space between letters
    await exportJpeg(new ArrayBuffer(16), NO_LOOK.recipe, null, { frame, caption: 'PROVA · 1962' })
    const { caption } = layoutFrame(sized(1600, 1200)(), frame, true)
    const text = calls.find((c) => c.name === 'fillText')!
    expect(state.letterSpacing).toBe(`${0.22 * caption!.textHeight}px`)
    expect(text.args[1]).toBeCloseTo(caption!.centreX + (0.22 * caption!.textHeight) / 2, 9)
    expect(text.args[2]).toBe(caption!.centreY)
  })

  it('shrinks the font of a caption wider than its room, and draws none without a text', async () => {
    vi.mocked(decodePhoto).mockImplementation(async () => sized(1600, 1200)())
    const frame: FrameChoice = { ...bars, caption: true }
    const long = 'A'.repeat(200)
    const { calls, state } = recordingContext()
    await exportJpeg(new ArrayBuffer(16), NO_LOOK.recipe, null, { frame, caption: long })
    const { caption } = layoutFrame(sized(1600, 1200)(), frame, true)
    const size = parseFloat(String(calls.find((c) => c.name === 'fillText')!.font))
    expect(size).toBeLessThan(caption!.textHeight)
    expect(long.length * 10 * (size / 10)).toBeLessThanOrEqual(caption!.maxWidth + 1e-6)
    expect(state.textAlign).toBe('center')
    expect(state.textBaseline).toBe('middle')
    calls.length = 0
    await exportJpeg(new ArrayBuffer(16), NO_LOOK.recipe, null, { frame, caption: null })
    expect(calls.some((c) => c.name === 'fillText')).toBe(false)
  })
})
