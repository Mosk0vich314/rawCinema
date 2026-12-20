import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { contextStub } from './canvas.testutil'
import { db, type StoredProfile } from '../../data/db'
import { resetDb } from '../../data/db.testutil'
import { toFile } from '../../data/files.testutil'
import { createLookRecipes, NO_LOOK } from '../../data/lookRecipes'
import { draftOf, editValue } from '../../domain/banco/draft'
import { buildDcp, profileTags } from '../../domain/dcp/dcp.testutil'
import { OWN_GROUP, type Look } from '../../domain/look/look'
import type { RenderRecipe } from '../../domain/recipe/layer'
import { scaleRecipe, stackRecipes } from '../../domain/recipe/variants'
import { DecodeError } from '../../engine/decode/decoder'
import { decodePhoto, type DecodedPhoto } from '../../engine/decode/decodePhoto'
import { exportJpeg } from '../../engine/export/exportJpeg'
import { ContextLost, createRenderer, RendererUnavailable, type Renderer } from '../../engine/gl/renderer'
import { createStripRenderer, type StripRenderer, type StripTimings } from '../../engine/thumb/stripRenderer'
import { resetRememberedSection } from '../banco/Banco'
import { REST_MS, Sala } from './Sala'
import { snapToMountedFrames } from './strip.testutil'
import { STRIP_OVER_REST_MS } from './useOver'

vi.mock('../../engine/decode/decodePhoto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../engine/decode/decodePhoto')>()),
  decodePhoto: vi.fn(),
}))
vi.mock('../../engine/gl/renderer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../engine/gl/renderer')>()),
  createRenderer: vi.fn(),
}))
vi.mock('../../engine/export/exportJpeg', () => ({ exportJpeg: vi.fn() }))
vi.mock('../../engine/thumb/stripRenderer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../engine/thumb/stripRenderer')>()),
  createStripRenderer: vi.fn(),
}))

const OPEN = 'Foto da aprire'
const MISSING = 'Profilo pellicola mancante: il look è reso senza la sua pellicola.'
const DECODE = 'Non riesco ad aprire questo file. Scegli un RAW della fotocamera o una JPEG.'
const DEVELOPED_NOTE = 'Foto già sviluppata (JPEG): i look sono pensati per i RAW, qui la resa è indicativa.'
const WEBGL = 'Questo browser non supporta la grafica necessaria (WebGL2).'
const MODEL = 'Sony ILCE-6700'
const NO_CAMERA_AT_ALL = `Manca il profilo Adobe per ${MODEL}: i colori di base sono sbagliati finché non importi il profilo della fotocamera.`
const LIBRAW_MATRIX = `Manca il profilo Adobe per ${MODEL}: i colori di base usano la matrice generica di LibRaw e sono solo approssimati.`
const GPU_LOST = 'Il browser ha interrotto la grafica (memoria del telefono esaurita?). Chiudi altre app e riprova.'
const REEL_KEY = 'rawcinema.reel'
/** Strip frames are 84 CSS px high and as wide as the framing's aspect (4:3 here), 6 px apart. */
const FRAME_WIDTH = 112
const PITCH = FRAME_WIDTH + 6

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

/** Every look gets its own exposure, so that the recipes of two looks always differ. */
let exposure = 0

function look(id: string, title: string, year: number | null, profileUuid: string | null = null, group?: string): Look {
  exposure += 0.25
  return {
    id,
    origin: 'imported',
    modifiedInApp: false,
    title,
    year,
    cinematographer: '',
    director: '',
    description: '',
    ...(group === undefined ? {} : { group }),
    profileUuid,
    profileName: profileUuid ? 'Pellicola' : '',
    profileAmount: 1,
    settings: { values: { Exposure2012: exposure }, flags: {}, curves: {} },
    importedAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
  }
}

const profile = (uuid: string, tableEncoded: string | null): StoredProfile => ({
  uuid,
  name: 'Pellicola',
  group: 'Gruppo',
  settings: { values: {}, flags: {}, curves: {} },
  tableEncoded,
})

const recipeOf = async (l: Look | null): Promise<RenderRecipe> => (await createLookRecipes().get(l)).recipe

const TIMINGS: StripTimings = { firstFrameMs: 123, visibleMs: 456, reelMs: null, frames: 3, frameWidth: 112, frameHeight: 84, contextLosses: 0 }

type FakeStrip = { [K in keyof StripRenderer]: ReturnType<typeof vi.fn> } & {
  /** What the strip renderer reports frames to. */
  listener: ((index: number, bitmap: ImageBitmap | null) => void) | null
}

let renderer: { [K in keyof Renderer]: ReturnType<typeof vi.fn> }
let strips: FakeStrip[]
/** What happened to strip renderers and the export, in order. */
let events: string[]

function fakeStrip(): FakeStrip {
  const strip: FakeStrip = {
    listener: null,
    setPhoto: vi.fn(),
    setReel: vi.fn(),
    setCentre: vi.fn(),
    setOver: vi.fn(),
    onFrame: vi.fn((cb) => {
      strip.listener = cb
    }),
    timings: vi.fn(() => TIMINGS),
    destroy: vi.fn(() => events.push('strip destroy')),
  }
  strips.push(strip)
  events.push('strip create')
  return strip
}

beforeEach(async () => {
  await resetDb()
  localStorage.clear()
  // The banco opens on the section last shown; every test starts on the default one.
  resetRememberedSection()
  events = []
  strips = []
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
  vi.mocked(createRenderer)
    .mockReset()
    .mockImplementation((canvas) => {
      // The real renderer needs a mounted canvas from the first photo on.
      if (!(canvas instanceof HTMLCanvasElement) || !canvas.isConnected) throw new TypeError('createRenderer needs a mounted canvas')
      return renderer as unknown as Renderer
    })
  vi.mocked(createStripRenderer).mockReset().mockImplementation(() => fakeStrip() as unknown as StripRenderer)
  vi.mocked(decodePhoto).mockReset().mockImplementation(async () => image())
  vi.mocked(exportJpeg).mockReset().mockImplementation(async () => {
    events.push('export')
    return new Blob(['jpeg'], { type: 'image/jpeg' })
  })
  // jsdom has no 2D canvas (the dip copies the photo, frames draw their bitmaps) and no Element.scrollTo.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(contextStub(vi.fn()))
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
    configurable: true,
    value(this: HTMLElement, options: ScrollToOptions) {
      this.scrollLeft = options.left ?? 0
      this.dispatchEvent(new Event('scroll'))
    },
  })
})

afterEach(() => {
  // Unmounts while the mocks still stand: effects of the last render may not have run yet, and they make a strip renderer.
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo
  Reflect.deleteProperty(navigator, 'canShare')
  Reflect.deleteProperty(navigator, 'share')
})

const exportButton = () => screen.getByRole('button', { name: 'Esporta' })
const openButton = () => screen.getByRole('button', { name: 'Apri una foto' })
const reelButton = () => screen.getByRole('button', { name: /bobina|^Bobina|Altri look/i })
const strip = () => screen.getByRole('listbox', { name: 'Pellicola dei look' })
const optionNames = () => within(strip()).getAllByRole('option').map((o) => o.getAttribute('aria-label'))
const cardTitle = () => within(screen.getByRole('region', { name: 'Scheda del look' })).getByRole('heading').textContent
const slider = () => screen.getByRole('slider', { name: 'Intensità' })
const drawn = () => renderer.setRecipe.mock.calls.map(([r]) => r as RenderRecipe)

const photosGiven = () => strips.reduce((n, s) => n + s.setPhoto.mock.calls.length, 0)

/** Opens a photo and waits until the effects of its arrival have run (the photo drawn, the strip renderer told). */
async function openPhoto(name = 'DSC01985.ARW') {
  const before = photosGiven()
  fireEvent.change(screen.getByLabelText(OPEN), { target: { files: [toFile(name, 'raw bytes')] } })
  await screen.findByRole('img', { name: `Foto: ${name}` })
  await waitFor(() => expect(photosGiven()).toBeGreaterThan(before))
}

/** Scrolls the strip until frame index is in the middle. */
function centreOn(index: number) {
  const list = strip()
  fireEvent.pointerDown(list) // a finger on the strip
  list.scrollLeft = index * PITCH
  fireEvent.scroll(list)
}

/** Waits until the look in the middle of the strip is the one on the photo. */
async function waitApplied() {
  await waitFor(() => expect(screen.getByRole('img', { name: /^Foto: / })).toHaveAttribute('aria-busy', 'false'))
}

/** Opens the moviola from the bottom bar and waits for its gates. */
async function openMoviola() {
  fireEvent.click(exportButton())
  await screen.findByRole('radiogroup', { name: 'Formato' })
}

/** Leaves the moviola through its top bar and waits for the strip. */
async function closeMoviola() {
  fireEvent.click(screen.getByRole('button', { name: 'Torna alla sala' }))
  await screen.findByRole('listbox', { name: 'Pellicola dei look' })
}

/** Exports through the moviola (opened first unless it is open): its "Esporta" does what the bottom bar's once did. */
async function exportPhoto() {
  if (!screen.queryByRole('radiogroup', { name: 'Formato' })) await openMoviola()
  await act(async () => fireEvent.click(exportButton()))
}

async function pickReel(name: string) {
  fireEvent.click(reelButton())
  const sheet = screen.getByRole('dialog', { name: 'Bobine' })
  fireEvent.click(within(sheet).getByRole('button', { name: new RegExp('^' + name) }))
}

describe('Sala', () => {
  it('shows the library by itself while no look is stored', async () => {
    render(<Sala importPanel={<p>pannello di importazione</p>} />)
    const library = screen.getByRole('button', { name: 'Libreria' })
    await waitFor(() => expect(library).toBeDisabled())
    expect(screen.getByText('pannello di importazione')).toBeVisible()
    expect(screen.queryByRole('region', { name: 'In sala' })).toBeNull()
  })

  it('shows the reel in the card place before a photo is open, and the library when asked', async () => {
    await db.putLooks([look('a', 'Uno', 1970, null, 'Bobina di prova'), look('b', 'Due', 1980, null, 'Bobina di prova')])
    render(<Sala importPanel={<p>pannello di importazione</p>} />)
    const card = await screen.findByRole('region', { name: 'In sala' })
    expect(within(card).getByRole('heading')).toHaveTextContent('Bobina di prova')
    expect(within(card).getByText(/^2 look pronti\./)).toBeInTheDocument()
    expect(screen.getByText('pannello di importazione')).not.toBeVisible()
    const library = screen.getByRole('button', { name: 'Libreria' })
    expect(library).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(library)
    expect(library).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('pannello di importazione')).toBeVisible()
    expect(screen.queryByRole('region', { name: 'In sala' })).toBeNull()
    fireEvent.click(library)
    expect(screen.getByText('pannello di importazione')).not.toBeVisible()
  })

  it('shows the open button and the import panel until a photo is open, and enables export only with a photo', async () => {
    render(<Sala importPanel={<p>pannello di importazione</p>} />)
    expect(screen.getByRole('heading', { name: 'rawCinema' })).toBeInTheDocument()
    expect(openButton()).toBeEnabled()
    expect(screen.getByText('pannello di importazione')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Esporta' })).toBeNull()
    expect(screen.queryByRole('listbox')).toBeNull()
    await openPhoto()
    expect(screen.queryByText('pannello di importazione')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Apri una foto' })).toBeNull()
    expect(screen.getByRole('button', { name: "Apri un'altra foto" })).toBeEnabled()
    expect(exportButton()).toBeEnabled()
  })

  it('puts the looks of the first reel after "Originale", by year then title, corrections left out', async () => {
    await db.putLooks([look('a', 'Matrix', 1999), look('b', 'Titolo', 1972), look('c', 'Altro', 1972), look('d', 'Senza anno', null, 'p'), look('e', 'Fade +1', null)])
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Matrix' })
    // 'Fade +1' names no film profile and has no year: a correction, not a look.
    expect(optionNames()).toEqual(['Originale', 'Altro', 'Titolo', 'Matrix', 'Senza anno'])
    expect(reelButton()).toHaveAccessibleName('Altri look')
    expect(screen.getByRole('option', { name: 'Originale' })).toHaveAttribute('aria-selected', 'true')
    expect(cardTitle()).toBe('Originale')
  })

  it('with no looks shows only "Originale", disables the reel button and still exports', async () => {
    render(<Sala />)
    await openPhoto()
    expect(optionNames()).toEqual(['Originale'])
    expect(screen.getByRole('button', { name: 'Nessuna bobina' })).toBeDisabled()
    await exportPhoto()
    await screen.findByText('JPEG pronto: DSC01985.jpg')
    expect(exportJpeg).toHaveBeenCalledTimes(1)
    expect(vi.mocked(exportJpeg).mock.calls[0][1]).toEqual(NO_LOOK.recipe)
  })

  it('opens a photo at half size and renders its framing', async () => {
    render(<Sala />)
    await openPhoto()
    expect(decodePhoto).toHaveBeenCalledWith(expect.any(ArrayBuffer), { half: true, source: undefined })
    expect(renderer.setImage).toHaveBeenCalledWith(expect.objectContaining({ width: 8, height: 6 }))
    expect(renderer.render).toHaveBeenLastCalledWith(expect.objectContaining({ x: 1, y: 1, width: 4, height: 3 }))
  })

  it("uses the stored camera profile of the photo's camera and says on the card when there is none", async () => {
    render(<Sala />)
    await openPhoto()
    expect(renderer.setCamera).toHaveBeenLastCalledWith(null)
    expect(within(screen.getByRole('region', { name: 'Scheda del look' })).getByText(NO_CAMERA_AT_ALL)).toBeInTheDocument()

    await db.putCamera({ model: MODEL, profileName: 'Adobe Standard', bytes: buildDcp(profileTags({ 50708: MODEL, 50936: 'Adobe Standard' })) })
    await openPhoto('DSC02047.ARW')
    expect(renderer.setCamera).toHaveBeenLastCalledWith(expect.objectContaining({ cameraToProPhoto: expect.any(Array) }))
    expect(screen.queryByText(/Manca il profilo Adobe/)).not.toBeInTheDocument()
  })

  it('opens a developed photo without asking for a camera profile and says on the card that the look is indicative', async () => {
    vi.mocked(decodePhoto).mockImplementation(async () => ({
      ...image(),
      model: '',
      source: 'developed',
      space: 'srgb',
      full: { width: 8, height: 6 },
    }))
    render(<Sala />)
    await openPhoto('foto.jpg')
    expect(renderer.setCamera).toHaveBeenLastCalledWith(expect.objectContaining({ developed: true }))
    expect(within(screen.getByRole('region', { name: 'Scheda del look' })).getByText(DEVELOPED_NOTE)).toBeInTheDocument()
    expect(screen.queryByText(/Manca il profilo Adobe/)).not.toBeInTheDocument()
  })

  it("says in the banco's Luce section that a developed photo's white balance is decided in the file", async () => {
    vi.mocked(decodePhoto).mockImplementation(async () => ({
      ...image(),
      model: '',
      source: 'developed',
      space: 'srgb',
      full: { width: 8, height: 6 },
    }))
    render(<Sala />)
    await openPhoto('foto.jpg')
    await enterBanco()
    fireEvent.click(within(screen.getByRole('tablist', { name: 'Sezioni del banco' })).getByRole('tab', { name: 'Luce' }))
    expect(screen.getByText('Il bianco di una foto già sviluppata è deciso nel file')).toBeInTheDocument()
    expect(screen.queryByText('Serve il profilo della fotocamera')).not.toBeInTheDocument()
  })

  it('shows the start screen hint for a RAW or a JPEG', () => {
    render(<Sala />)
    expect(screen.getByText('dalla galleria: RAW o JPEG')).toBeInTheDocument()
  })

  it("falls back to LibRaw's matrix for the camera when no camera profile is stored, and says the colours are approximate", async () => {
    const rgbCam = [1.7, -0.6, -0.1, -0.2, 1.5, -0.3, 0.05, -0.45, 1.4]
    vi.mocked(decodePhoto).mockImplementation(async () => ({ ...image(), rgbCam }))
    render(<Sala />)
    await openPhoto()
    expect(renderer.setCamera).toHaveBeenLastCalledWith(expect.objectContaining({ cameraToProPhoto: expect.any(Array), hueSat: new Float32Array(0) }))
    expect(screen.getByText(LIBRAW_MATRIX)).toBeInTheDocument()
  })

  it("says that the camera profile's own tone curve is not applied", async () => {
    const bytes = buildDcp(profileTags({ 50708: MODEL, 50936: 'Adobe Standard', 50940: [0, 0, 0.5, 0.6, 1, 1] }))
    await db.putCamera({ model: MODEL, profileName: 'Adobe Standard', bytes })
    render(<Sala />)
    await openPhoto()
    expect(screen.getByText(`Il profilo Adobe per ${MODEL} ha una sua curva tonale, che l'app non applica ancora: usa la curva standard di Adobe.`)).toBeInTheDocument()
  })

  it("says plainly on the card when the look's film profile is missing", async () => {
    await db.putLooks([look('a', 'Titolo', 1972, 'P1')])
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Titolo' })
    centreOn(1)
    expect(await within(screen.getByRole('region', { name: 'Scheda del look' })).findByText(MISSING)).toBeInTheDocument()
  })

  it('shows a readable message for a look whose film profile has a corrupt table and keeps working', async () => {
    await db.putProfiles([profile('P1', '!!! not a table !!!')])
    await db.putLooks([look('a', 'Titolo', 1972, 'P1'), look('b', 'Altro', 1980)])
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Titolo' })
    centreOn(1)
    expect(await screen.findByText(/tabella colori del profilo pellicola è illeggibile/)).toBeInTheDocument()
    centreOn(2)
    await waitFor(() => expect(screen.queryByText(/illeggibile/)).not.toBeInTheDocument())
    expect(exportButton()).toBeEnabled()
  })

  it('shows the decoding failure and keeps the open button usable', async () => {
    vi.mocked(decodePhoto).mockRejectedValueOnce(new DecodeError('not a RAW file LibRaw can decode'))
    render(<Sala />)
    fireEvent.change(screen.getByLabelText(OPEN), { target: { files: [toFile('foto.jpg', 'jpeg')] } })
    expect(await screen.findByText(DECODE)).toBeInTheDocument()
    expect(openButton()).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Esporta' })).toBeNull()
    await openPhoto()
    expect(screen.queryByText(DECODE)).not.toBeInTheDocument()
  })

  it('says when the browser lacks WebGL2', async () => {
    vi.mocked(createRenderer).mockImplementation(() => {
      throw new RendererUnavailable('WebGL2 is not available')
    })
    render(<Sala />)
    fireEvent.change(screen.getByLabelText(OPEN), { target: { files: [toFile('DSC01985.ARW', 'raw')] } })
    expect(await screen.findByText(WEBGL)).toBeInTheDocument()
  })

  it('shows the centre frame on the card at once and draws its look only after the strip rests for REST_MS', async () => {
    const uno = look('a', 'Uno', 1970)
    await db.putLooks([uno, look('b', 'Due', 1980)])
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Uno' })
    const expected = await recipeOf(uno)
    // Fake timers only around the rest: the strip's clock, not the wall clock, decides.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      centreOn(1)
      expect(cardTitle()).toBe('Uno')
      act(() => vi.advanceTimersByTime(REST_MS - 1))
      await act(async () => {})
      expect(drawn()).not.toContainEqual(expected)
      act(() => vi.advanceTimersByTime(1))
    } finally {
      vi.useRealTimers()
    }
    await waitFor(() => expect(drawn()).toContainEqual(expected))
  })

  it('draws only the last of three frames passed over within REST_MS', async () => {
    const [uno, due, tre] = [look('a', 'Uno', 1970), look('b', 'Due', 1980), look('c', 'Tre', 1990)]
    await db.putLooks([uno, due, tre, look('d', 'Quattro', 2000)])
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Uno' })
    const recipes = await Promise.all([uno, due, tre].map(recipeOf))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      centreOn(1)
      act(() => vi.advanceTimersByTime(REST_MS - 1))
      centreOn(2)
      act(() => vi.advanceTimersByTime(REST_MS - 1))
      centreOn(3)
      expect(cardTitle()).toBe('Tre')
      // Well past the rest of every frame passed over: only the last one's timer is left to fire.
      act(() => vi.advanceTimersByTime(REST_MS * 3))
    } finally {
      vi.useRealTimers()
    }
    await waitFor(() => expect(drawn()).toContainEqual(recipes[2]))
    await waitApplied()
    expect(drawn()).not.toContainEqual(recipes[0])
    expect(drawn()).not.toContainEqual(recipes[1])
    expect(drawn().filter((r) => JSON.stringify(r) === JSON.stringify(recipes[2]))).toHaveLength(1)
  })

  it('draws the look at half strength with Intensità at 50, without a dip, and exports that recipe', async () => {
    const uno = look('a', 'Uno', 1970)
    await db.putLooks([uno])
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Uno' })
    centreOn(1)
    await waitApplied()
    const full = await recipeOf(uno)
    // The photo is marked as showing the look one render before the stage draws it: wait for the draw itself.
    await waitFor(() => expect(drawn()).toContainEqual(full))
    const half = scaleRecipe(full, 0.5)
    const before = drawn().length
    fireEvent.change(slider(), { target: { value: '50' } })
    // A dip would draw the previous picture again before the new one.
    expect(drawn().slice(before)).toEqual([half])
    expect(screen.getByText('50')).toBeInTheDocument()
    await exportPhoto()
    await screen.findByText('JPEG pronto: DSC01985-Uno.jpg')
    expect(vi.mocked(exportJpeg).mock.calls[0][1]).toEqual(half)
  })

  it('keeps the look when the picked reel holds it and ends on "Originale" with the base recipe when it does not', async () => {
    await db.putLooks([look('a', 'Uno', 1970, null, 'Bobina A'), look('b', 'Due', 1980, null, 'Bobina A'), look('c', 'Tre', 1990, null, 'Bobina B')])
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Due' })
    expect(reelButton()).toHaveAccessibleName('Bobina A')
    centreOn(2)
    await waitApplied()

    fireEvent.click(reelButton())
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(reelButton())

    await pickReel('Bobina A')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(reelButton())
    expect(screen.getByRole('option', { name: 'Due' })).toHaveAttribute('aria-selected', 'true')

    await pickReel('Bobina B')
    expect(reelButton()).toHaveAccessibleName('Bobina B')
    expect(optionNames()).toEqual(['Originale', 'Tre'])
    expect(screen.getByRole('option', { name: 'Originale' })).toHaveAttribute('aria-selected', 'true')
    expect(cardTitle()).toBe('Originale')
    await waitFor(() => expect(drawn().at(-1)).toEqual(NO_LOOK.recipe))
    await waitApplied()
    expect(localStorage.getItem(REEL_KEY)).toBe('Bobina B')
  })

  it('opens a reel that lacks the look on "Originale" when the strip rested far along a long reel', async () => {
    const reelA = Array.from({ length: 30 }, (_, i) => look('a' + i, 'A ' + (i + 1), 1901 + i, null, 'Bobina A'))
    const reelB = Array.from({ length: 16 }, (_, i) => look('b' + i, 'B ' + (i + 1), 1951 + i, null, 'Bobina B'))
    await db.putLooks([...reelA, ...reelB])
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'A 1' })
    // Chromium snaps the strip to a mounted frame (scroll-snap-type: x mandatory); the finger moves it a frame at a time.
    snapToMountedFrames(strip(), PITCH)
    for (let i = 1; i <= 25; i++) centreOn(i)
    await waitApplied()
    expect(cardTitle()).toBe('A 25')

    await pickReel('Bobina B')
    // The browser reports the jump with a scroll event after the render.
    fireEvent.scroll(strip())
    expect(strip().scrollLeft).toBe(0)
    expect(screen.getByRole('option', { name: 'Originale' })).toHaveAttribute('aria-selected', 'true')
    expect(cardTitle()).toBe('Originale')
    await waitFor(() => expect(drawn().at(-1)).toEqual(NO_LOOK.recipe))
    await waitApplied()
    expect(cardTitle()).toBe('Originale')
  })

  it('starts on the reel remembered by name', async () => {
    localStorage.setItem(REEL_KEY, 'Bobina B')
    await db.putLooks([look('a', 'Uno', 1970, null, 'Bobina A'), look('c', 'Tre', 1990, null, 'Bobina B')])
    render(<Sala />)
    await waitFor(() => expect(reelButton()).toHaveAccessibleName('Bobina B'))
    await openPhoto()
    expect(optionNames()).toEqual(['Originale', 'Tre'])
  })

  it('keeps the look on another photo and sets Intensità back to 100', async () => {
    const uno = look('a', 'Uno', 1970)
    await db.putLooks([uno, look('b', 'Due', 1980)])
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Uno' })
    centreOn(1)
    await waitApplied()
    fireEvent.change(slider(), { target: { value: '30' } })
    await openPhoto('DSC02047.ARW')
    expect(slider()).toHaveValue('100')
    expect(cardTitle()).toBe('Uno')
    expect(screen.getByRole('option', { name: 'Uno' })).toHaveAttribute('aria-selected', 'true')
    expect(drawn().at(-1)).toEqual(await recipeOf(uno))
    // One strip renderer, told the new photo and then the reel again.
    expect(strips).toHaveLength(1)
    expect(strips[0].setPhoto).toHaveBeenCalledTimes(2)
    expect(strips[0].setReel).toHaveBeenCalledTimes(2)
    expect(strips[0].setReel.mock.invocationCallOrder[1]).toBeGreaterThan(strips[0].setPhoto.mock.invocationCallOrder[1])
    expect(strips[0].setReel).toHaveBeenLastCalledWith([null, expect.objectContaining({ id: 'a' }), expect.objectContaining({ id: 'b' })], 1, expect.any(Number))
  })

  it("renders the strip from a reduced copy of the photo, follows the centre and shows each frame's bitmap", async () => {
    await db.putLooks([look('a', 'Uno', 1970)])
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Uno' })
    expect(createStripRenderer).toHaveBeenCalledTimes(1)
    const [s] = strips
    // jsdom's devicePixelRatio is 1: a frame is 112 x 84 device pixels.
    expect(s.setPhoto).toHaveBeenCalledWith(expect.objectContaining({ width: 112, height: 84 }), null)
    expect(s.setReel).toHaveBeenLastCalledWith([null, expect.objectContaining({ id: 'a' })], 0, expect.any(Number))
    expect(strip().style.getPropertyValue('--sala-strip-frame-w')).toBe('112px')
    expect(strip().style.getPropertyValue('--sala-strip-frame-h')).toBe('84px')
    centreOn(1)
    expect(s.setCentre).toHaveBeenLastCalledWith(1)
    const bitmap = { width: 112, height: 84, close: vi.fn() } as unknown as ImageBitmap
    act(() => s.listener!(1, bitmap))
    expect(screen.getByRole('option', { name: 'Uno' })).toHaveAttribute('data-rendered', 'true')
    act(() => s.listener!(1, null))
    expect(screen.getByRole('option', { name: 'Uno' })).toHaveAttribute('data-rendered', 'false')
  })

  it('destroys the strip renderer and its frames before the full-size export and makes a new one after it', async () => {
    await db.putLooks([look('a', 'Uno', 1970)])
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Uno' })
    act(() => strips[0].listener!(1, { width: 112, height: 84, close: vi.fn() } as unknown as ImageBitmap))
    await exportPhoto()
    await screen.findByText('JPEG pronto: DSC01985.jpg')
    expect(events).toEqual(['strip create', 'strip destroy', 'export', 'strip create'])
    expect(strips[1].setPhoto).toHaveBeenCalledWith(expect.objectContaining({ width: 112, height: 84 }), null)
    expect(strips[1].setReel).toHaveBeenCalledWith([null, expect.objectContaining({ id: 'a' })], 0, expect.any(Number))
    await closeMoviola()
    expect(screen.getByRole('option', { name: 'Uno' })).toHaveAttribute('data-rendered', 'false')
  })

  it('destroys the strip renderer when the screen goes away', async () => {
    const { unmount } = render(<Sala />)
    await openPhoto()
    unmount()
    expect(strips[0].destroy).toHaveBeenCalledTimes(1)
  })

  it('shows the strip timings when the heading is tapped, and hides them on a second tap', async () => {
    render(<Sala />)
    await openPhoto()
    const heading = screen.getByRole('button', { name: 'rawCinema' })
    expect(screen.queryByText('Primo fotogramma: 123 ms')).toBeNull()
    fireEvent.click(heading)
    expect(screen.getByText('Primo fotogramma: 123 ms')).toBeInTheDocument()
    expect(screen.getByText('Bobina intera: in corso')).toBeInTheDocument()
    expect(screen.getByText(/^Riduzione: \d+ ms$/)).toBeInTheDocument()
    fireEvent.click(heading)
    expect(screen.queryByText('Primo fotogramma: 123 ms')).toBeNull()
  })

  it('keeps counting context losses across the strip renderer made again after an export', async () => {
    render(<Sala />)
    await openPhoto()
    strips[0].timings.mockReturnValue({ ...TIMINGS, contextLosses: 2 })
    await exportPhoto()
    await screen.findByText('JPEG pronto: DSC01985.jpg')
    expect(strips).toHaveLength(2)
    strips[1].timings.mockReturnValue({ ...TIMINGS, contextLosses: 1 })
    await closeMoviola()
    fireEvent.click(screen.getByRole('button', { name: 'rawCinema' }))
    expect(screen.getByText('Grafica interrotta: 3 volte')).toBeInTheDocument()
  })

  it('clears the message of a look whose recipe could not be read once another look loads', async () => {
    vi.spyOn(db, 'getProfile').mockRejectedValue(new Error('lettura non riuscita'))
    await db.putLooks([look('a', 'Guasto', 1970, 'P1'), look('b', 'Buono', 1980)])
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Guasto' })
    centreOn(1)
    expect(await screen.findByRole('alert')).toHaveTextContent('Errore: lettura non riuscita')
    expect(screen.getByRole('img', { name: /^Foto: / })).toHaveAttribute('aria-busy', 'true')
    centreOn(2)
    await waitApplied()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('reloads the looks after an import', async () => {
    const { rerender } = render(<Sala libraryVersion={0} />)
    await openPhoto()
    expect(optionNames()).toEqual(['Originale'])
    await db.putLooks([look('a', 'Uno', 1970)])
    rerender(<Sala libraryVersion={1} />)
    await screen.findByRole('option', { name: 'Uno' })
    expect(strips[0].setReel).toHaveBeenLastCalledWith([null, expect.objectContaining({ id: 'a' })], 0, expect.any(Number))
  })

  it('exports at full size with the applied look and shares the JPEG when the browser can share files', async () => {
    await db.putLooks([look('a', 'Titolo: Finto', 1972)])
    const share = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { canShare: vi.fn(() => true), share })
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Titolo: Finto' })
    centreOn(1)
    await waitApplied()
    await exportPhoto()
    await screen.findByText('JPEG pronto: DSC01985-Titolo Finto.jpg')
    expect(exportJpeg).toHaveBeenCalledWith(expect.any(ArrayBuffer), expect.objectContaining({ layers: [expect.anything()] }), null, expect.anything())
    expect(share).toHaveBeenCalledTimes(1)
    const [{ files }] = share.mock.calls[0] as [{ files: File[] }]
    expect(files.map((f) => [f.name, f.type])).toEqual([['DSC01985-Titolo Finto.jpg', 'image/jpeg']])
    // The half-size image was released before the export and the preview reopened after it.
    expect(renderer.destroy).toHaveBeenCalled()
    expect(decodePhoto).toHaveBeenCalledTimes(2)
  })

  it('starts one export at a time', async () => {
    render(<Sala />)
    await openPhoto()
    await openMoviola()
    await act(async () => {
      fireEvent.click(exportButton())
      fireEvent.click(exportButton())
    })
    await screen.findByText('JPEG pronto: DSC01985.jpg')
    expect(exportJpeg).toHaveBeenCalledTimes(1)
    expect(decodePhoto).toHaveBeenCalledTimes(2)
  })

  it('says in Italian that the export failed when the graphics context is lost, and reopens the preview', async () => {
    vi.mocked(exportJpeg).mockRejectedValue(new ContextLost('the WebGL context was lost during the export'))
    render(<Sala />)
    await openPhoto()
    await exportPhoto()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(`Esportazione non riuscita. ${GPU_LOST}`)
    expect(screen.queryByText(/JPEG pronto/)).toBeNull()
    expect(decodePhoto).toHaveBeenCalledTimes(2)
    expect(exportButton()).toBeEnabled()
    // The strip is rebuilt as after a successful export.
    expect(strips).toHaveLength(2)
  })

  it('releases the preview and its graphics context before the full-size decode and rebuilds it on a new canvas', async () => {
    const order: string[] = []
    renderer.destroy.mockImplementation(() => order.push('destroy'))
    vi.mocked(exportJpeg).mockImplementation(async () => {
      order.push('export')
      return new Blob(['jpeg'], { type: 'image/jpeg' })
    })
    render(<Sala />)
    await openPhoto()
    await exportPhoto()
    await screen.findByText('JPEG pronto: DSC01985.jpg')
    expect(order).toEqual(['destroy', 'export'])
    const canvases = vi.mocked(createRenderer).mock.calls.map(([c]) => c)
    expect(canvases).toHaveLength(2)
    // destroy() loses the context, and a canvas whose context is lost cannot hold a new renderer.
    expect(canvases[1]).not.toBe(canvases[0])
    expect((canvases[1] as HTMLCanvasElement).isConnected).toBe(true)
  })

  it('tells the screen while it holds a photo, so that a new version does not reload it away', async () => {
    const onHolding = vi.fn()
    render(<Sala onHolding={onHolding} />)
    expect(onHolding).toHaveBeenLastCalledWith(false)
    await openPhoto()
    expect(onHolding).toHaveBeenLastCalledWith(true)
  })

  it('downloads the JPEG when the browser cannot share files', async () => {
    const createObjectURL = vi.fn(() => 'blob:jpeg')
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }))
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    render(<Sala />)
    await openPhoto()
    await exportPhoto()
    await screen.findByText('JPEG pronto: DSC01985.jpg')
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(click).toHaveBeenCalledTimes(1)
    const anchor = click.mock.contexts[0] as HTMLAnchorElement
    expect(anchor.download).toBe('DSC01985.jpg')
    expect(anchor.href).toBe('blob:jpeg')
  })

  it('offers a share button when sharing right after the export is refused for lack of a fresh tap', async () => {
    const share = vi.fn().mockRejectedValueOnce(new DOMException('no activation', 'NotAllowedError')).mockResolvedValue(undefined)
    Object.assign(navigator, { canShare: vi.fn(() => true), share })
    render(<Sala />)
    await openPhoto()
    await exportPhoto()
    const again = await screen.findByRole('button', { name: 'Condividi il JPEG' })
    await act(async () => fireEvent.click(again))
    expect(share).toHaveBeenCalledTimes(2)
  })
})

const bancoButton = () => screen.getByRole('button', { name: 'Banco' })
const exposureSlider = () => screen.getByRole('slider', { name: 'Tono Esposizione' })
const dips = () => document.querySelectorAll('.sala-dip')
const NOW = '2026-12-19T00:00:00.000Z'

/** Opens the banco once the stored drafts are read and waits for its sections. */
async function enterBanco() {
  await waitFor(() => expect(bancoButton()).toBeEnabled())
  fireEvent.click(bancoButton())
  await screen.findByRole('tablist', { name: 'Sezioni del banco' })
}

/** Opens a photo with the look in frame 1 on it, drawn. */
async function openOnLook(l: Look) {
  await openPhoto()
  await screen.findByRole('option', { name: l.title })
  centreOn(1)
  await waitApplied()
  const saved = await recipeOf(l)
  await waitFor(() => expect(drawn()).toContainEqual(saved))
  return saved
}

/** Moves Esposizione in the banco and waits for the photo to be drawn with it. */
async function moveExposure(value: number) {
  const before = drawn().length
  fireEvent.change(exposureSlider(), { target: { value: String(value) } })
  await waitFor(() => expect(drawn().length).toBeGreaterThan(before))
}

describe('Sala with the banco', () => {
  it('offers "Banco" only with a photo open', async () => {
    render(<Sala />)
    expect(screen.queryByRole('button', { name: 'Banco' })).toBeNull()
    await openPhoto()
    await waitFor(() => expect(bancoButton()).toBeEnabled())
  })

  it('replaces the strip, the card, Intensità and the bottom bar with the banco', async () => {
    render(<Sala />)
    await openPhoto()
    await enterBanco()
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Scheda del look' })).toBeNull()
    expect(screen.queryByRole('slider', { name: 'Intensità' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Esporta' })).toBeNull()
    expect(screen.queryByRole('button', { name: "Apri un'altra foto" })).toBeNull()
    expect(screen.getByRole('button', { name: '‹ Sala' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Foto: DSC01985.ARW' })).toBeVisible()
  })

  it('puts the banco top bar above the photo, and the sections below it', async () => {
    render(<Sala />)
    await openPhoto()
    await enterBanco()
    const back = screen.getByRole('button', { name: '‹ Sala' })
    const photo = screen.getByRole('img', { name: 'Foto: DSC01985.ARW' })
    const tabs = screen.getByRole('tablist', { name: 'Sezioni del banco' })
    expect(back.compareDocumentPosition(photo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Salva' }).compareDocumentPosition(photo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(photo.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('pushes a history entry on entering, and stores no draft when nothing changed', async () => {
    const push = vi.spyOn(history, 'pushState')
    const uno = look('a', 'Uno', 1970)
    await db.putLooks([uno])
    render(<Sala />)
    await openOnLook(uno)
    await enterBanco()
    expect(push).toHaveBeenCalledWith({ banco: true }, '')
    fireEvent.click(screen.getByRole('button', { name: '‹ Sala' }))
    await screen.findByRole('listbox', { name: 'Pellicola dei look' })
    expect(cardTitle()).toBe('Uno')
    await new Promise((r) => setTimeout(r, 450)) // longer than the delay of a draft write
    expect(await db.getDrafts()).toEqual([])
  })

  it('replaces a banco history entry left over from a discarded page', async () => {
    history.pushState({ banco: true }, '')
    render(<Sala />)
    expect(history.state).toBeNull()
  })

  it('does not go back a second time when the banco was left while a save was being written', async () => {
    render(<Sala />)
    await openPhoto()
    await enterBanco()
    await moveExposure(1)
    let finish: () => void = () => {}
    vi.spyOn(db, 'putLook').mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    const back = vi.spyOn(history, 'back')
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    const sheet = screen.getByRole('dialog', { name: 'Salva il look' })
    fireEvent.change(within(sheet).getByLabelText('Titolo'), { target: { value: 'Prova' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Salva come nuovo look' }))
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(screen.queryByRole('tablist')).toBeNull()
    await act(async () => finish())
    await screen.findByRole('option', { name: 'Prova' }).catch(() => {})
    expect(back).not.toHaveBeenCalled()
  })

  it('keeps the "Prima" comparison on the photo while the white balance moves under a press', async () => {
    await db.putCamera({ model: MODEL, profileName: 'Adobe Standard', bytes: buildDcp(profileTags({ 50708: MODEL, 50936: 'Adobe Standard' })) })
    const uno = look('a', 'Uno', 1970)
    await db.putLooks([uno])
    render(<Sala />)
    const saved = await openOnLook(uno)
    await enterBanco()
    await moveExposure(1.5)
    fireEvent.pointerDown(document.querySelector('.sala-canvas')!)
    expect(drawn().at(-1)).toEqual(saved)
    const draws = renderer.render.mock.calls.length
    fireEvent.change(screen.getByRole('slider', { name: 'Temperatura' }), { target: { value: '300' } })
    await waitFor(() => expect(renderer.render.mock.calls.length).toBeGreaterThan(draws))
    expect(drawn().at(-1)).toEqual(saved)
    expect(screen.getByText('Prima')).toBeInTheDocument()
  })

  it('draws a moved slider once, at full strength and without a dip', async () => {
    const uno = look('a', 'Uno', 1970)
    await db.putLooks([uno])
    render(<Sala />)
    await openOnLook(uno)
    fireEvent.change(slider(), { target: { value: '50' } })
    await enterBanco()
    const before = drawn().length
    fireEvent.change(exposureSlider(), { target: { value: '1.5' } })
    await waitFor(() => expect(drawn().length).toBe(before + 1))
    expect(drawn().at(-1)!.layers[0].exposure).toBe(1.5)
    expect(dips()).toHaveLength(0)
    // Nothing more arrives in the next frames.
    await new Promise((r) => setTimeout(r, 50))
    expect(drawn().length).toBe(before + 1)
  })

  it('coalesces slider moves within one animation frame into one draw', async () => {
    render(<Sala />)
    await openPhoto()
    await enterBanco()
    const before = drawn().length
    fireEvent.change(exposureSlider(), { target: { value: '0.5' } })
    fireEvent.change(exposureSlider(), { target: { value: '1' } })
    fireEvent.change(exposureSlider(), { target: { value: '1.5' } })
    await waitFor(() => expect(drawn().length).toBe(before + 1))
    expect(drawn().at(-1)!.layers[0].exposure).toBe(1.5)
    await new Promise((r) => setTimeout(r, 50))
    expect(drawn().length).toBe(before + 1)
  })

  it('marks the card "· modificato" after leaving with a change, and shows the strip again', async () => {
    const uno = look('a', 'Uno', 1970)
    await db.putLooks([uno])
    render(<Sala />)
    await openOnLook(uno)
    await enterBanco()
    await moveExposure(1.5)
    fireEvent.click(screen.getByRole('button', { name: '‹ Sala' }))
    await screen.findByRole('listbox', { name: 'Pellicola dei look' })
    expect(cardTitle()).toBe('Uno · modificato')
    expect(screen.getByRole('option', { name: 'Uno' })).toHaveAttribute('aria-selected', 'true')
  })

  it('drops on leaving a draft that equals its look', async () => {
    const uno: Look = { ...look('a', 'Uno', 1970), settings: { values: { Exposure2012: 0.5 }, flags: {}, curves: {} } }
    await db.putLooks([uno])
    render(<Sala />)
    await openOnLook(uno)
    await enterBanco()
    await moveExposure(1.5)
    await moveExposure(uno.settings.values.Exposure2012)
    fireEvent.click(screen.getByRole('button', { name: '‹ Sala' }))
    await screen.findByRole('listbox', { name: 'Pellicola dei look' })
    expect(cardTitle()).toBe('Uno')
    await waitFor(async () => expect(await db.getDrafts()).toEqual([]))
  })

  it('leaves the banco on the browser back gesture', async () => {
    render(<Sala />)
    await openPhoto()
    await enterBanco()
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(screen.getByRole('listbox', { name: 'Pellicola dei look' })).toBeInTheDocument()
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('marks "· modificato" and draws the edit of a draft stored before the screen started', async () => {
    const uno = look('a', 'Uno', 1970)
    await db.putLooks([uno])
    await db.putDraft(editValue(draftOf(uno, NOW), 'Exposure2012', 2, NOW))
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Uno' })
    centreOn(1)
    await waitApplied()
    expect(cardTitle()).toBe('Uno · modificato')
    await waitFor(() => expect(drawn().at(-1)!.layers[0].exposure).toBe(2))
  })

  it('exports the edited look', async () => {
    const uno = look('a', 'Uno', 1970)
    await db.putLooks([uno])
    await db.putDraft(editValue(draftOf(uno, NOW), 'Exposure2012', 2, NOW))
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Uno' })
    centreOn(1)
    await waitApplied()
    await waitFor(() => expect(drawn().at(-1)!.layers[0].exposure).toBe(2))
    await exportPhoto()
    await screen.findByText('JPEG pronto: DSC01985-Uno.jpg')
    expect(vi.mocked(exportJpeg).mock.calls[0][1].layers[0].exposure).toBe(2)
  })

  it('saves a new look from "Originale" into "I miei look", shows it on the strip and ends the draft', async () => {
    render(<Sala />)
    await openPhoto()
    await enterBanco()
    await moveExposure(1)
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    const sheet = screen.getByRole('dialog', { name: 'Salva il look' })
    fireEvent.change(within(sheet).getByLabelText('Titolo'), { target: { value: 'Prova' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Salva come nuovo look' }))
    const option = await screen.findByRole('option', { name: 'Prova' })
    expect(option).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(cardTitle()).toBe('Prova')
    expect(screen.getByRole('button', { name: OWN_GROUP })).toHaveAttribute('aria-haspopup', 'dialog')
    const [stored] = await db.getLooks()
    expect(stored).toMatchObject({ title: 'Prova', group: OWN_GROUP, origin: 'created', profileUuid: null })
    expect(stored.settings.values.Exposure2012).toBe(1)
    await waitFor(async () => expect(await db.getDrafts()).toEqual([]))
    await waitFor(() => expect(drawn().at(-1)!.layers[0].exposure).toBe(1))
  })

  it('updates the look it started from and stays on its frame', async () => {
    const uno = look('a', 'Uno', 1970)
    await db.putLooks([uno, look('b', 'Due', 1980)])
    render(<Sala />)
    await openOnLook(uno)
    await enterBanco()
    await moveExposure(1.5)
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Salva il look' })).getByRole('button', { name: 'Aggiorna «Uno»' }))
    await waitFor(async () => expect((await db.getLooks()).find((l) => l.id === 'a')?.settings.values.Exposure2012).toBe(1.5))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Uno' })).toBeInTheDocument()
    await waitFor(async () => expect(await db.getDrafts()).toEqual([]))
    fireEvent.click(screen.getByRole('button', { name: '‹ Sala' }))
    await screen.findByRole('listbox', { name: 'Pellicola dei look' })
    expect(cardTitle()).toBe('Uno')
    expect(screen.getByRole('option', { name: 'Uno' })).toHaveAttribute('aria-selected', 'true')
  })

  it('deletes a look created in the app and goes back to "Originale"', async () => {
    const mine: Look = { ...look('m', 'Mio', 1960, null, OWN_GROUP), origin: 'created' }
    await db.putLooks([mine, look('a', 'Uno', 1970, null, OWN_GROUP)])
    render(<Sala />)
    await openOnLook(mine)
    await enterBanco()
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    const sheet = screen.getByRole('dialog', { name: 'Salva il look' })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Elimina questo look' }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Elimina' }))
    await screen.findByRole('listbox', { name: 'Pellicola dei look' })
    await waitFor(() => expect(optionNames()).toEqual(['Originale', 'Uno']))
    expect(cardTitle()).toBe('Originale')
    expect((await db.getLooks()).map((l) => l.id)).toEqual(['a'])
  })

  it('says when a save fails and keeps the draft', async () => {
    render(<Sala />)
    await openPhoto()
    await enterBanco()
    await moveExposure(1)
    vi.spyOn(db, 'putLook').mockRejectedValue(new Error('disco pieno'))
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    const sheet = screen.getByRole('dialog', { name: 'Salva il look' })
    fireEvent.change(within(sheet).getByLabelText('Titolo'), { target: { value: 'Prova' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Salva come nuovo look' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Salvataggio non riuscito. Errore: disco pieno')
    expect(screen.getByRole('tablist')).toBeInTheDocument()
    // The title typed in the sheet waits in the draft, so the banco names it.
    expect(screen.getByRole('heading', { name: 'Prova · modificato' })).toBeInTheDocument()
    await waitFor(async () => expect((await db.getDrafts()).map((d) => d.settings.values.Exposure2012)).toEqual([1]))
  })

  it('shows the saved look, labelled "Prima", while the photo is pressed in the banco', async () => {
    const uno = look('a', 'Uno', 1970)
    await db.putLooks([uno])
    render(<Sala />)
    const saved = await openOnLook(uno)
    await enterBanco()
    await moveExposure(1.5)
    fireEvent.pointerDown(document.querySelector('.sala-canvas')!)
    expect(drawn().at(-1)).toEqual(saved)
    expect(screen.getByText('Prima')).toBeInTheDocument()
  })

  it('shows the saved look again after "Annulla tutto" is confirmed', async () => {
    const uno = look('a', 'Uno', 1970)
    await db.putLooks([uno])
    render(<Sala />)
    const saved = await openOnLook(uno)
    await enterBanco()
    await moveExposure(1.5)
    fireEvent.click(screen.getByRole('button', { name: 'Annulla tutto' }))
    fireEvent.click(within(screen.getByRole('group', { name: 'Conferma' })).getByRole('button', { name: 'Annulla tutto' }))
    await waitFor(() => expect(drawn().at(-1)).toEqual(saved))
    await waitFor(async () => expect(await db.getDrafts()).toEqual([]))
  })

  it('changes the white balance of the photo and gives the strip the new camera on leaving', async () => {
    await db.putCamera({ model: MODEL, profileName: 'Adobe Standard', bytes: buildDcp(profileTags({ 50708: MODEL, 50936: 'Adobe Standard' })) })
    render(<Sala />)
    await openPhoto()
    await enterBanco()
    const cameras = renderer.setCamera.mock.calls.length
    const draws = renderer.render.mock.calls.length
    fireEvent.change(screen.getByRole('slider', { name: 'Temperatura' }), { target: { value: '300' } })
    expect(renderer.setCamera.mock.calls.length).toBe(cameras + 1)
    await waitFor(() => expect(renderer.render.mock.calls.length).toBeGreaterThan(draws))
    const camera = renderer.setCamera.mock.calls.at(-1)![0]
    expect(strips[0].setPhoto).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: '‹ Sala' }))
    await screen.findByRole('listbox', { name: 'Pellicola dei look' })
    expect(strips[0].setPhoto).toHaveBeenCalledTimes(2)
    expect(strips[0].setPhoto).toHaveBeenLastCalledWith(expect.objectContaining({ width: 112, height: 84 }), camera)
  })

  it("reads a draft's film profile again after an import", async () => {
    const uno = look('a', 'Uno', 1970)
    await db.putLooks([uno])
    await db.putDraft({ ...draftOf(uno, NOW), profileUuid: 'P1', profileName: 'Pellicola' })
    const { rerender } = render(<Sala libraryVersion={0} />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Uno' })
    centreOn(1)
    await waitApplied()
    expect(await within(screen.getByRole('region', { name: 'Scheda del look' })).findByText(MISSING)).toBeInTheDocument()
    await db.putProfiles([profile('P1', null)])
    rerender(<Sala libraryVersion={1} />)
    await waitFor(() => expect(screen.queryByText(MISSING)).not.toBeInTheDocument())
  })
})

describe('Sala with the banco: the save sheet and the film profiles', () => {
  it('lists the imported film profiles in the Pellicola section', async () => {
    await db.putProfiles([profile('P1', null)])
    render(<Sala />)
    await openPhoto()
    await enterBanco()
    fireEvent.click(screen.getByRole('tab', { name: 'Pellicola' }))
    expect(await screen.findByText('Gruppo')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pellicola' })).toBeInTheDocument()
  })

  it('closes only the sheet on Escape and gives the focus back to "Salva"', async () => {
    render(<Sala />)
    await openPhoto()
    await enterBanco()
    const save = screen.getByRole('button', { name: 'Salva' })
    save.focus()
    fireEvent.click(save)
    const sheet = screen.getByRole('dialog', { name: 'Salva il look' })
    fireEvent.keyDown(within(sheet).getByLabelText('Titolo'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('tablist', { name: 'Sezioni del banco' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Salva' })).toHaveFocus()
  })

  it('gives the focus back to "Salva" after an update, which stays in the banco', async () => {
    const uno = look('a', 'Uno', 1970)
    await db.putLooks([uno])
    render(<Sala />)
    await openOnLook(uno)
    await enterBanco()
    await moveExposure(1.5)
    const save = screen.getByRole('button', { name: 'Salva' })
    save.focus()
    fireEvent.click(save)
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Salva il look' })).getByRole('button', { name: 'Aggiorna «Uno»' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Salva' })).toHaveFocus())
  })

  it('restores an updated imported look to its imported record and stays in the banco', async () => {
    const first = look('a', 'Uno', 1970)
    const updated: Look = { ...first, modifiedInApp: true, settings: { values: { Exposure2012: 3 }, flags: {}, curves: {} }, importedOriginal: first }
    await db.putLooks([updated])
    render(<Sala />)
    await openOnLook(updated)
    await enterBanco()
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    const sheet = screen.getByRole('dialog', { name: 'Salva il look' })
    fireEvent.click(within(sheet).getByRole('button', { name: "Ripristina l'originale" }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Ripristina' }))
    await waitFor(async () => expect((await db.getLooks())[0]).toMatchObject({ modifiedInApp: false, settings: first.settings }))
    expect(screen.getByRole('tablist', { name: 'Sezioni del banco' })).toBeInTheDocument()
    await waitFor(async () => expect(drawn().at(-1)).toEqual(await recipeOf(first)))
  })

  it('keeps the card text typed in the sheet when the sheet is closed with Escape or the backdrop', async () => {
    render(<Sala />)
    await openPhoto()
    await enterBanco()
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    let sheet = screen.getByRole('dialog', { name: 'Salva il look' })
    fireEvent.change(within(sheet).getByLabelText('Titolo'), { target: { value: 'Prova' } })
    fireEvent.keyDown(within(sheet).getByLabelText('Titolo'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByRole('heading', { name: 'Prova · modificato' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    sheet = screen.getByRole('dialog', { name: 'Salva il look' })
    expect(within(sheet).getByLabelText('Titolo')).toHaveValue('Prova')
    fireEvent.change(within(sheet).getByLabelText('Regia'), { target: { value: 'Regista' } })
    fireEvent.click(screen.getByTestId('banco-save-backdrop'))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    sheet = screen.getByRole('dialog', { name: 'Salva il look' })
    expect(within(sheet).getByLabelText('Titolo')).toHaveValue('Prova')
    expect(within(sheet).getByLabelText('Regia')).toHaveValue('Regista')
  })

  it('keeps the card text typed in the sheet after leaving the banco and coming back', async () => {
    const uno = look('a', 'Uno', 1970)
    await db.putLooks([uno])
    render(<Sala />)
    await openOnLook(uno)
    await enterBanco()
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    const sheet = screen.getByRole('dialog', { name: 'Salva il look' })
    fireEvent.change(within(sheet).getByLabelText('Note'), { target: { value: 'Una nota' } })
    fireEvent.keyDown(within(sheet).getByLabelText('Note'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: '‹ Sala' }))
    await screen.findByRole('listbox', { name: 'Pellicola dei look' })
    expect(cardTitle()).toBe('Uno · modificato')
    await waitFor(async () => expect((await db.getDrafts()).map((d) => d.card.description)).toEqual(['Una nota']))
    await enterBanco()
    expect(screen.getByRole('heading', { name: 'Uno · modificato' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    expect(within(screen.getByRole('dialog', { name: 'Salva il look' })).getByLabelText('Note')).toHaveValue('Una nota')
  })

  it('keeps the card text typed in the sheet when the save fails', async () => {
    render(<Sala />)
    await openPhoto()
    await enterBanco()
    await moveExposure(1)
    vi.spyOn(db, 'putLook').mockRejectedValue(new Error('disco pieno'))
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    let sheet = screen.getByRole('dialog', { name: 'Salva il look' })
    fireEvent.change(within(sheet).getByLabelText('Titolo'), { target: { value: 'Prova' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Salva come nuovo look' }))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    sheet = screen.getByRole('dialog', { name: 'Salva il look' })
    expect(within(sheet).getByLabelText('Titolo')).toHaveValue('Prova')
    await waitFor(async () => expect((await db.getDrafts()).map((d) => d.card.title)).toEqual(['Prova']))
  })
})

const shelfButton = () => screen.getByRole('button', { name: 'Scaffale' })
const label = () => screen.getByRole('region', { name: 'Etichetta della pellicola' })
const labelTitle = () => within(label()).getByRole('heading').textContent
const selectedOptions = () => within(strip()).queryAllByRole('option', { selected: true })

/** Opens the shelf and picks the box of this stock. */
function pickStock(title: string) {
  fireEvent.click(shelfButton())
  const sheet = screen.getByRole('dialog', { name: 'Scaffale delle pellicole' })
  fireEvent.click(within(sheet).getByRole('button', { name: title }))
}

/** One dated reel and one family of undated looks with a film profile (the shelf). */
function shelfLibrary() {
  const uno = look('a', 'Uno', 1970, null, 'Bobina di prova')
  const due = look('b', 'Due', 1980, null, 'Bobina di prova')
  const aurora = look('s1', 'Aurora 200', null, 'P1', 'Famiglia di prova')
  const mistral = look('s2', 'Mistral 400', null, 'P1', 'Famiglia di prova')
  return { uno, due, aurora, mistral, all: [uno, due, aurora, mistral] }
}

/** Opens a photo, waits for the reel's frames, and puts the stock on the photo, drawn. */
async function openOnStock(stock: Look) {
  await openPhoto()
  await screen.findByRole('option', { name: 'Uno' })
  pickStock(stock.title)
  await waitApplied()
  const saved = await recipeOf(stock)
  await waitFor(() => expect(drawn()).toContainEqual(saved))
  return saved
}

describe('Sala with the shelf', () => {
  it('offers "Scaffale" only with a photo open, and "Bobine" lists only the reel', async () => {
    await db.putLooks(shelfLibrary().all)
    render(<Sala />)
    await waitFor(() => expect(reelButton()).toHaveAccessibleName('Bobina di prova'))
    expect(screen.queryByRole('button', { name: 'Scaffale' })).toBeNull()
    await openPhoto()
    expect(shelfButton()).toHaveAttribute('aria-haspopup', 'dialog')
    expect(shelfButton()).toBeEnabled()
    fireEvent.click(reelButton())
    const sheet = screen.getByRole('dialog', { name: 'Bobine' })
    expect(within(sheet).getAllByRole('button').map((b) => b.querySelector('.sala-sheet-name')?.textContent)).toEqual(['Bobina di prova'])
  })

  it('starts on the first reel when the remembered reel is now a family, and remembers that reel instead', async () => {
    localStorage.setItem(REEL_KEY, 'Famiglia di prova')
    await db.putLooks(shelfLibrary().all)
    render(<Sala />)
    await waitFor(() => expect(reelButton()).toHaveAccessibleName('Bobina di prova'))
    await waitFor(() => expect(localStorage.getItem(REEL_KEY)).toBe('Bobina di prova'))
  })

  it('offers no "Scaffale" when the library holds no family', async () => {
    await db.putLooks([look('a', 'Uno', 1970, null, 'Bobina di prova')])
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Uno' })
    expect(screen.queryByRole('button', { name: 'Scaffale' })).toBeNull()
  })

  it('puts a picked stock on the photo at once, shows its label and dims the strip', async () => {
    const { all, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Uno' })
    await waitApplied()
    const expected = await recipeOf(aurora)
    // A timer set while the stock is picked never fires (fake timers left behind are dropped): the stock goes on the
    // photo without the strip's rest.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      pickStock('Aurora 200')
    } finally {
      vi.useRealTimers()
    }
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(shelfButton()).toHaveFocus()
    await waitFor(() => expect(drawn()).toContainEqual(expected))
    await waitApplied()
    expect(labelTitle()).toBe('Aurora 200')
    expect(within(label()).getByText('Famiglia di prova')).toBeInTheDocument()
    // The film profile is not imported: the label says so, as the card would.
    expect(within(label()).getByText(MISSING)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Scheda del look' })).toBeNull()
    expect(strip()).toHaveClass('sala-strip-dimmed')
    expect(selectedOptions()).toHaveLength(0)
  })

  it('gives the focus back to "Scaffale" when the sheet is closed', async () => {
    await db.putLooks(shelfLibrary().all)
    render(<Sala />)
    await openPhoto()
    fireEvent.click(await screen.findByRole('button', { name: 'Scaffale' }))
    const sheet = screen.getByRole('dialog', { name: 'Scaffale delle pellicole' })
    expect(within(sheet).getByRole('button', { name: 'Aurora 200' })).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(shelfButton()).toHaveFocus()
  })

  it('takes the stock off when the strip moves to another frame, and draws that frame after the rest', async () => {
    const { all, uno, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    await openOnStock(aurora)
    const expected = await recipeOf(uno)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      centreOn(1)
      expect(cardTitle()).toBe('Uno')
      expect(screen.queryByRole('region', { name: 'Etichetta della pellicola' })).toBeNull()
      expect(strip()).not.toHaveClass('sala-strip-dimmed')
      expect(screen.getByRole('option', { name: 'Uno' })).toHaveAttribute('aria-selected', 'true')
      act(() => vi.advanceTimersByTime(REST_MS - 1))
      await act(async () => {})
      expect(drawn()).not.toContainEqual(expected)
      act(() => vi.advanceTimersByTime(1))
    } finally {
      vi.useRealTimers()
    }
    await waitFor(() => expect(drawn().at(-1)).toEqual(expected))
    await waitApplied()
  })

  it('takes the stock off when the centre frame is tapped, and draws that frame', async () => {
    const { all, uno, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Uno' })
    centreOn(1)
    await waitApplied()
    pickStock('Aurora 200')
    await waitApplied()
    await waitFor(async () => expect(drawn().at(-1)).toEqual(await recipeOf(aurora)))
    fireEvent.click(screen.getByRole('option', { name: 'Uno' }))
    expect(cardTitle()).toBe('Uno')
    expect(screen.getByRole('option', { name: 'Uno' })).toHaveAttribute('aria-selected', 'true')
    await waitFor(async () => expect(drawn().at(-1)).toEqual(await recipeOf(uno)))
    await waitApplied()
  })

  it('takes the stock off when another reel is picked, and centres that reel on "Originale"', async () => {
    const { all } = shelfLibrary()
    await db.putLooks([...all, look('c', 'Tre', 1990, null, 'Seconda bobina')])
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Uno' })
    centreOn(1)
    await waitApplied()
    pickStock('Aurora 200')
    await waitApplied()
    await pickReel('Seconda bobina')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(reelButton()).toHaveAccessibleName('Seconda bobina')
    expect(cardTitle()).toBe('Originale')
    expect(screen.getByRole('option', { name: 'Originale' })).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => expect(drawn().at(-1)).toEqual(NO_LOOK.recipe))
    await waitApplied()
  })

  it('takes the stock off and keeps the strip where it was when the reel already shown is picked', async () => {
    const { all, uno } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Uno' })
    centreOn(1)
    await waitApplied()
    pickStock('Aurora 200')
    await waitApplied()
    const expected = await recipeOf(uno)
    await pickReel('Bobina di prova')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByRole('region', { name: 'Etichetta della pellicola' })).toBeNull()
    expect(cardTitle()).toBe('Uno')
    expect(screen.getByRole('option', { name: 'Uno' })).toHaveAttribute('aria-selected', 'true')
    expect(strip().scrollLeft).toBe(PITCH)
    await waitFor(() => expect(drawn().at(-1)).toEqual(expected))
    await waitApplied()
  })

  it('disables "Scaffale" while the photo session is busy', async () => {
    await db.putLooks(shelfLibrary().all)
    let finish: (blob: Blob) => void = () => {}
    vi.mocked(exportJpeg).mockImplementation(() => new Promise<Blob>((resolve) => (finish = resolve)))
    // jsdom cannot follow the download link of the JPEG.
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Uno' })
    expect(shelfButton()).toBeEnabled()
    await exportPhoto()
    await waitFor(() => expect(exportJpeg).toHaveBeenCalled())
    // Leaving the moviola while the export runs.
    await closeMoviola()
    expect(shelfButton()).toBeDisabled()
    await act(async () => finish(new Blob(['jpeg'], { type: 'image/jpeg' })))
    await screen.findByText('JPEG pronto: DSC01985.jpg')
    expect(shelfButton()).toBeEnabled()
  })

  it("exports the stock's recipe under its title, scaled by Intensità", async () => {
    const { all, aurora } = shelfLibrary()
    await db.putLooks(all)
    // jsdom cannot follow the download link of the JPEG.
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    render(<Sala />)
    const full = await openOnStock(aurora)
    await exportPhoto()
    await screen.findByText('JPEG pronto: DSC01985-Aurora 200.jpg')
    expect(vi.mocked(exportJpeg).mock.calls[0][1]).toEqual(full)
    await closeMoviola()
    fireEvent.change(slider(), { target: { value: '50' } })
    await exportPhoto()
    await waitFor(() => expect(exportJpeg).toHaveBeenCalledTimes(2))
    expect(vi.mocked(exportJpeg).mock.calls[1][1]).toEqual(scaleRecipe(full, 0.5))
    await closeMoviola()
    expect(labelTitle()).toBe('Aurora 200')
  })

  it('edits the stock in the banco and saves it as a new look of "I miei look", leaving the family on the shelf', async () => {
    const { all, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    await openOnStock(aurora)
    await enterBanco()
    expect(screen.getByRole('heading', { name: 'Aurora 200' })).toBeInTheDocument()
    await moveExposure(1.5)
    fireEvent.click(screen.getByRole('button', { name: '‹ Sala' }))
    await screen.findByRole('listbox', { name: 'Pellicola dei look' })
    expect(labelTitle()).toBe('Aurora 200 · modificato')
    expect(selectedOptions()).toHaveLength(0)

    await enterBanco()
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    const sheet = screen.getByRole('dialog', { name: 'Salva il look' })
    fireEvent.change(within(sheet).getByLabelText('Titolo'), { target: { value: 'Prova' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Salva come nuovo look' }))
    const option = await screen.findByRole('option', { name: 'Prova' })
    expect(option).toHaveAttribute('aria-selected', 'true')
    expect(cardTitle()).toBe('Prova')
    expect(screen.queryByRole('region', { name: 'Etichetta della pellicola' })).toBeNull()
    expect(screen.getByRole('button', { name: OWN_GROUP })).toHaveAttribute('aria-haspopup', 'dialog')
    const stored = (await db.getLooks()).find((l) => l.title === 'Prova')
    expect(stored).toMatchObject({ group: OWN_GROUP, origin: 'created', profileUuid: 'P1' })
    expect(stored!.settings.values.Exposure2012).toBe(1.5)

    fireEvent.click(shelfButton())
    const shelf = screen.getByRole('dialog', { name: 'Scaffale delle pellicole' })
    expect(within(shelf).getAllByRole('button').map((b) => b.textContent)).toEqual(['Aurora 200', 'Mistral 400'])
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: OWN_GROUP }))
    const reels = screen.getByRole('dialog', { name: 'Bobine' })
    expect(within(reels).getAllByRole('button').map((b) => b.querySelector('.sala-sheet-name')?.textContent)).toEqual(['Bobina di prova', OWN_GROUP])
  })

  it('keeps the stock, as stored again, after an import that still holds it, and applies the centre frame after one that does not', async () => {
    const { all, uno, aurora } = shelfLibrary()
    await db.putLooks(all)
    const { rerender } = render(<Sala libraryVersion={0} />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Uno' })
    centreOn(1)
    await waitApplied()
    pickStock('Aurora 200')
    await waitApplied()

    await db.putLook({ ...aurora, description: 'Grana fine' })
    rerender(<Sala libraryVersion={1} />)
    expect(await within(label()).findByText('Grana fine')).toBeInTheDocument()
    expect(labelTitle()).toBe('Aurora 200')
    expect(selectedOptions()).toHaveLength(0)
    expect(strip().scrollLeft).toBe(PITCH)

    await db.deleteLook(aurora.id)
    rerender(<Sala libraryVersion={2} />)
    await screen.findByRole('region', { name: 'Scheda del look' })
    expect(screen.queryByRole('region', { name: 'Etichetta della pellicola' })).toBeNull()
    expect(cardTitle()).toBe('Uno')
    expect(screen.getByRole('option', { name: 'Uno' })).toHaveAttribute('aria-selected', 'true')
    expect(strip().scrollLeft).toBe(PITCH)
    await waitFor(async () => expect(drawn().at(-1)).toEqual(await recipeOf(uno)))
    await waitApplied()
  })

  it('clamps the kept centre to the reel when an import drops the stock and shortens the reel', async () => {
    const { all, due, aurora } = shelfLibrary()
    await db.putLooks(all)
    const { rerender } = render(<Sala libraryVersion={0} />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Due' })
    centreOn(2)
    await waitApplied()
    pickStock('Aurora 200')
    await waitApplied()
    await db.deleteLook(aurora.id)
    await db.deleteLook(due.id)
    rerender(<Sala libraryVersion={1} />)
    await screen.findByRole('region', { name: 'Scheda del look' })
    expect(cardTitle()).toBe('Uno')
    await waitApplied()
  })

  it('keeps the stock under its label and its family on the shelf after "Aggiorna" with a year typed', async () => {
    const { all, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    await openOnStock(aurora)
    await enterBanco()
    await moveExposure(1.5)
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    const sheet = screen.getByRole('dialog', { name: 'Salva il look' })
    fireEvent.change(within(sheet).getByLabelText('Anno'), { target: { value: '1990' } })
    fireEvent.change(within(sheet).getByLabelText('Note'), { target: { value: 'Grana nuova' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Aggiorna «Aurora 200»' }))
    await waitFor(async () =>
      expect((await db.getLooks()).find((l) => l.id === aurora.id)).toMatchObject({ year: 1990, modifiedInApp: true, description: 'Grana nuova' }),
    )
    // Settles after the screen's own reading of the looks that follows the write.
    await act(async () => {
      await db.getLooks()
    })
    expect(screen.getByRole('tablist', { name: 'Sezioni del banco' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Aurora 200' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '‹ Sala' }))
    await screen.findByRole('listbox', { name: 'Pellicola dei look' })
    expect(await within(label()).findByText('Grana nuova')).toBeInTheDocument()
    expect(labelTitle()).toBe('Aurora 200')
    expect(selectedOptions()).toHaveLength(0)
    fireEvent.click(shelfButton())
    const shelf = screen.getByRole('dialog', { name: 'Scaffale delle pellicole' })
    expect(within(shelf).getAllByRole('button').map((b) => b.textContent)).toEqual(['Aurora 200', 'Mistral 400'])
    expect(within(shelf).getByRole('button', { name: 'Aurora 200' })).toHaveAttribute('aria-current', 'true')
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(reelButton())
    const reels = screen.getByRole('dialog', { name: 'Bobine' })
    expect(within(reels).getAllByRole('button').map((b) => b.querySelector('.sala-sheet-name')?.textContent)).toEqual(['Bobina di prova'])
  })

  it('keeps the label and shows the stored copy after "Ripristina l\'originale" on a modified stock', async () => {
    const { uno, due, aurora, mistral } = shelfLibrary()
    const modified: Look = { ...aurora, year: 1990, modifiedInApp: true, settings: { values: { Exposure2012: 3 }, flags: {}, curves: {} }, importedOriginal: aurora }
    await db.putLooks([uno, due, modified, mistral])
    render(<Sala />)
    await openOnStock(modified)
    await enterBanco()
    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    const sheet = screen.getByRole('dialog', { name: 'Salva il look' })
    fireEvent.click(within(sheet).getByRole('button', { name: "Ripristina l'originale" }))
    fireEvent.click(within(sheet).getByRole('button', { name: 'Ripristina' }))
    await waitFor(async () =>
      expect((await db.getLooks()).find((l) => l.id === aurora.id)).toMatchObject({ modifiedInApp: false, year: null, settings: aurora.settings }),
    )
    await waitFor(async () => expect(drawn().at(-1)).toEqual(await recipeOf(aurora)))
    expect(screen.getByRole('tablist', { name: 'Sezioni del banco' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Aurora 200' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '‹ Sala' }))
    await screen.findByRole('listbox', { name: 'Pellicola dei look' })
    expect(labelTitle()).toBe('Aurora 200')
    expect(selectedOptions()).toHaveLength(0)
    await waitApplied()
    expect(drawn().at(-1)).toEqual(await recipeOf(aurora))
  })

  it('shows a stock on its reel, applied, when an import turns its family into a reel', async () => {
    const { all, aurora } = shelfLibrary()
    await db.putLooks(all)
    const { rerender } = render(<Sala libraryVersion={0} />)
    await openOnStock(aurora)
    const dated: Look = { ...aurora, year: 1995 }
    await db.putLook(dated)
    rerender(<Sala libraryVersion={1} />)
    await screen.findByRole('button', { name: 'Famiglia di prova' })
    expect(screen.queryByRole('region', { name: 'Etichetta della pellicola' })).toBeNull()
    expect(cardTitle()).toBe('Aurora 200')
    expect(screen.getByRole('option', { name: 'Aurora 200' })).toHaveAttribute('aria-selected', 'true')
    await waitFor(async () => expect(drawn().at(-1)).toEqual(await recipeOf(dated)))
    await waitApplied()
  })

  it('keeps the stock on another photo', async () => {
    const { all, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    const saved = await openOnStock(aurora)
    await openPhoto('DSC02047.ARW')
    expect(labelTitle()).toBe('Aurora 200')
    expect(drawn().at(-1)).toEqual(saved)
  })

  it('with a family and no reel: no forced library, "Nessuna bobina", and the shelf works', async () => {
    const { aurora, mistral } = shelfLibrary()
    await db.putLooks([aurora, mistral])
    const getLooks = vi.spyOn(db, 'getLooks')
    render(<Sala importPanel={<p>pannello di importazione</p>} />)
    await waitFor(() => expect(getLooks).toHaveBeenCalled())
    // Settles after the screen's own reading of the looks.
    await act(async () => {
      await getLooks.mock.results[0].value
    })
    expect(screen.getByRole('button', { name: 'Libreria' })).toBeEnabled()
    expect(screen.getByText('pannello di importazione')).not.toBeVisible()
    expect(screen.getByRole('button', { name: 'Nessuna bobina' })).toBeDisabled()
    await openPhoto()
    pickStock('Mistral 400')
    await waitApplied()
    expect(labelTitle()).toBe('Mistral 400')
    await waitFor(async () => expect(drawn().at(-1)).toEqual(await recipeOf(mistral)))
  })
})

describe('Sala with a stock on top', () => {
  const chipText = /^sopra: /
  const chipButton = () => screen.getByRole('button', { name: 'Togli la pellicola sopra' })
  const overSlider = () => screen.getByRole('slider', { name: 'Intensità pellicola' })
  const shelfSheet = () => screen.getByRole('dialog', { name: 'Scaffale delle pellicole' })
  const stackSwitch = () => within(shelfSheet()).getByRole('switch', { name: 'Sopra il look attuale' })
  const photoImg = () => screen.getByRole('img', { name: /^Foto: / })
  const card = () => screen.getByRole('region', { name: 'Scheda del look' })
  const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

  /** Opens the shelf, turns the switch on if it is off, and picks the box of this stock. */
  function stackStock(title: string) {
    fireEvent.click(shelfButton())
    if (stackSwitch().getAttribute('aria-checked') !== 'true') fireEvent.click(stackSwitch())
    fireEvent.click(within(shelfSheet()).getByRole('button', { name: title }))
  }

  /** Opens a photo with the look in frame 1 on it and puts the stock on top, drawn; the two saved recipes. */
  async function openWithOver(under: Look, stock: Look) {
    const base = await openOnLook(under)
    const top = await recipeOf(stock)
    stackStock(stock.title)
    await waitFor(() => expect(drawn().at(-1)).toEqual(stackRecipes(base, top, 1)))
    await waitApplied()
    return { base, top }
  }

  it('starts with the switch off, and keeps it on after the sheet is closed and opened again', async () => {
    await db.putLooks(shelfLibrary().all)
    render(<Sala />)
    await openPhoto()
    await screen.findByRole('option', { name: 'Uno' })
    fireEvent.click(shelfButton())
    expect(stackSwitch()).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(stackSwitch())
    expect(stackSwitch()).toHaveAttribute('aria-checked', 'true')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(shelfButton())
    expect(stackSwitch()).toHaveAttribute('aria-checked', 'true')
  })

  it('puts a stock picked with the switch on over the look: the chip above the card, the strip lit, "Intensità pellicola" at 100', async () => {
    const { all, uno, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    const base = await openOnLook(uno)
    // The look underneath stays at full strength.
    const expected = stackRecipes(base, await recipeOf(aurora), 1)
    fireEvent.change(slider(), { target: { value: '60' } })
    stackStock('Aurora 200')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(shelfButton()).toHaveFocus()
    const chip = screen.getByText(chipText)
    expect(chip).toHaveTextContent('sopra: Aurora 200')
    expect(follows(chip, card())).toBe(true)
    expect(cardTitle()).toBe('Uno')
    expect(screen.queryByRole('region', { name: 'Etichetta della pellicola' })).toBeNull()
    expect(strip()).not.toHaveClass('sala-strip-dimmed')
    expect(screen.getByRole('option', { name: 'Uno' })).toHaveAttribute('aria-selected', 'true')
    expect(overSlider()).toHaveValue('100')
    expect(screen.queryByRole('slider', { name: 'Intensità' })).toBeNull()
    await waitFor(() => expect(drawn().at(-1)).toEqual(expected))
    await waitApplied()
  })

  it('mixes the stock over the look with Intensità, down to the look alone at 0', async () => {
    const { all, uno, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    const { base, top } = await openWithOver(uno, aurora)
    fireEvent.change(overSlider(), { target: { value: '40' } })
    await waitFor(() => expect(drawn().at(-1)).toEqual(stackRecipes(base, top, 0.4)))
    fireEvent.change(overSlider(), { target: { value: '0' } })
    await waitFor(() => expect(drawn().at(-1)).toEqual(base))
  })

  it('keeps the stock on top when the strip moves, and draws the new look under it after the rest', async () => {
    const { all, uno, due, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    const { top } = await openWithOver(uno, aurora)
    const under = await recipeOf(due)
    centreOn(2)
    expect(cardTitle()).toBe('Due')
    await waitFor(() => expect(drawn().at(-1)).toEqual(stackRecipes(under, top, 1)))
    await waitApplied()
    expect(screen.getByText(chipText)).toHaveTextContent('sopra: Aurora 200')
    expect(strip()).not.toHaveClass('sala-strip-dimmed')
  })

  it("takes the stock off with the chip's button: the slider is Intensità again, at 100, on the look alone", async () => {
    const { all, uno, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    const { base } = await openWithOver(uno, aurora)
    fireEvent.change(overSlider(), { target: { value: '40' } })
    fireEvent.click(chipButton())
    expect(screen.queryByText(chipText)).toBeNull()
    expect(slider()).toHaveValue('100')
    expect(screen.queryByRole('slider', { name: 'Intensità pellicola' })).toBeNull()
    await waitFor(() => expect(drawn().at(-1)).toEqual(base))
    await waitApplied()
  })

  it('gives the strip renderer the stock at once, Intensità only once it rests, and null when the stock comes off', async () => {
    const { all, uno, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    const { top } = await openWithOver(uno, aurora)
    const fake = strips[0]
    await waitFor(() => expect(fake.setOver).toHaveBeenCalledTimes(1))
    expect(fake.setOver).toHaveBeenLastCalledWith({ recipe: top, amount: 1 })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      fireEvent.change(overSlider(), { target: { value: '70' } })
      act(() => vi.advanceTimersByTime(STRIP_OVER_REST_MS - 1))
      fireEvent.change(overSlider(), { target: { value: '40' } })
      act(() => vi.advanceTimersByTime(STRIP_OVER_REST_MS - 1))
      expect(fake.setOver).toHaveBeenCalledTimes(1)
      act(() => vi.advanceTimersByTime(1))
      expect(fake.setOver).toHaveBeenCalledTimes(2)
      expect(fake.setOver).toHaveBeenLastCalledWith({ recipe: top, amount: 0.4 })
    } finally {
      vi.useRealTimers()
    }
    fireEvent.click(chipButton())
    await waitFor(() => expect(fake.setOver).toHaveBeenLastCalledWith(null))
    expect(fake.setOver).toHaveBeenCalledTimes(3)
  })

  it('does nothing, and keeps the sheet open, when the stock already on the photo is picked with the switch on', async () => {
    const { all, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    const saved = await openOnStock(aurora)
    const before = drawn().length
    fireEvent.click(shelfButton())
    fireEvent.click(stackSwitch())
    fireEvent.click(within(shelfSheet()).getByRole('button', { name: 'Aurora 200' }))
    await act(async () => {})
    expect(shelfSheet()).toBeInTheDocument()
    expect(screen.queryByText(chipText)).toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(labelTitle()).toBe('Aurora 200')
    expect(slider()).toHaveValue('100')
    expect(drawn()).toHaveLength(before)
    expect(drawn().at(-1)).toEqual(saved)
  })

  it('puts a second stock over a stock that replaced the look: the label stays, the chip above it', async () => {
    const { all, aurora, mistral } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    const first = await openOnStock(aurora)
    const expected = stackRecipes(first, await recipeOf(mistral), 1)
    stackStock('Mistral 400')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(labelTitle()).toBe('Aurora 200')
    const chip = screen.getByText(chipText)
    expect(chip).toHaveTextContent('sopra: Mistral 400')
    expect(follows(chip, label())).toBe(true)
    // The stock that replaced the look still dims the strip, as before.
    expect(strip()).toHaveClass('sala-strip-dimmed')
    await waitFor(() => expect(drawn().at(-1)).toEqual(expected))
    await waitApplied()
    // Both stocks miss their film profile: the note shows once.
    expect(within(label()).getAllByText(MISSING)).toHaveLength(1)
  })

  it('replaces the look and takes the stock on top off when a box is picked with the switch off', async () => {
    const { all, uno, aurora, mistral } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    await openWithOver(uno, aurora)
    const expected = await recipeOf(mistral)
    fireEvent.change(overSlider(), { target: { value: '40' } })
    fireEvent.click(shelfButton())
    fireEvent.click(stackSwitch())
    fireEvent.click(within(shelfSheet()).getByRole('button', { name: 'Mistral 400' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText(chipText)).toBeNull()
    expect(labelTitle()).toBe('Mistral 400')
    expect(slider()).toHaveValue('100')
    await waitFor(() => expect(drawn().at(-1)).toEqual(expected))
    await waitApplied()
  })

  it('marks the box of the stock on top as current with the switch on, and the replacing stock with it off', async () => {
    const { all, uno, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    await openWithOver(uno, aurora)
    fireEvent.click(shelfButton())
    expect(within(shelfSheet()).getByRole('button', { name: 'Aurora 200' })).toHaveAttribute('aria-current', 'true')
    expect(within(shelfSheet()).getByRole('button', { name: 'Mistral 400' })).not.toHaveAttribute('aria-current')
    fireEvent.click(stackSwitch())
    expect(within(shelfSheet()).getByRole('button', { name: 'Aurora 200' })).not.toHaveAttribute('aria-current')
  })

  it('exports the look with the stock on top at Intensità, named after both, and the stock alone on "Originale"', async () => {
    const { all, uno, aurora } = shelfLibrary()
    await db.putLooks(all)
    // jsdom cannot follow the download link of the JPEG.
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    render(<Sala />)
    const { base, top } = await openWithOver(uno, aurora)
    fireEvent.change(overSlider(), { target: { value: '40' } })
    await exportPhoto()
    await screen.findByText('JPEG pronto: DSC01985-Uno + Aurora 200.jpg')
    expect(vi.mocked(exportJpeg).mock.calls[0][1]).toEqual(stackRecipes(base, top, 0.4))

    await closeMoviola()
    centreOn(0)
    await waitFor(() => expect(drawn().at(-1)).toEqual(stackRecipes(NO_LOOK.recipe, top, 0.4)))
    await waitApplied()
    await exportPhoto()
    await screen.findByText('JPEG pronto: DSC01985-Aurora 200.jpg')
    expect(vi.mocked(exportJpeg).mock.calls[1][1]).toEqual(stackRecipes(NO_LOOK.recipe, top, 0.4))
  })

  it('edits the look under the stock in the banco and saves the look alone, the stock staying on top', async () => {
    const { all, uno, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    const { base, top } = await openWithOver(uno, aurora)
    await enterBanco()
    expect(screen.getByRole('heading', { name: 'Uno + Aurora 200' })).toBeInTheDocument()
    await moveExposure(1.5)
    const edited = { ...uno, settings: { values: { Exposure2012: 1.5 }, flags: {}, curves: {} } }
    await waitFor(async () => expect(drawn().at(-1)).toEqual(stackRecipes(await recipeOf(edited), top, 1)))
    fireEvent.pointerDown(document.querySelector('.sala-canvas')!)
    expect(drawn().at(-1)).toEqual(stackRecipes(base, top, 1))
    expect(screen.getByText('Prima')).toBeInTheDocument()
    fireEvent.pointerUp(document.querySelector('.sala-canvas')!)

    fireEvent.click(screen.getByRole('button', { name: 'Salva' }))
    const sheet = screen.getByRole('dialog', { name: 'Salva il look' })
    expect(within(sheet).getByText('La pellicola sopra non viene salvata nel look.')).toBeInTheDocument()
    fireEvent.change(within(sheet).getByLabelText('Titolo'), { target: { value: 'Prova' } })
    fireEvent.click(within(sheet).getByRole('button', { name: 'Salva come nuovo look' }))
    await screen.findByRole('option', { name: 'Prova' })
    const stored = (await db.getLooks()).find((l) => l.title === 'Prova')
    expect(stored).toMatchObject({ profileUuid: null, settings: edited.settings })
    expect(screen.getByText(chipText)).toHaveTextContent('sopra: Aurora 200')
    expect(cardTitle()).toBe('Prova')
    const expected = stackRecipes(await recipeOf(stored!), top, 1)
    await waitFor(() => expect(drawn().at(-1)).toEqual(expected))
  })

  it('keeps the stock on top, as stored again, after an import that holds it, and takes it off after one that deleted it', async () => {
    const { all, uno, aurora } = shelfLibrary()
    await db.putLooks(all)
    const { rerender } = render(<Sala libraryVersion={0} />)
    const { base } = await openWithOver(uno, aurora)
    await db.putLook({ ...aurora, title: 'Aurora 250' })
    rerender(<Sala libraryVersion={1} />)
    expect(await screen.findByText('sopra: Aurora 250')).toBeInTheDocument()

    fireEvent.change(overSlider(), { target: { value: '40' } })
    await db.deleteLook(aurora.id)
    rerender(<Sala libraryVersion={2} />)
    await waitFor(() => expect(screen.queryByText(chipText)).toBeNull())
    expect(slider()).toHaveValue('100')
    await waitFor(() => expect(drawn().at(-1)).toEqual(base))
    await waitApplied()
  })

  it('keeps the stock on top on another photo', async () => {
    const { all, uno, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    const { base, top } = await openWithOver(uno, aurora)
    fireEvent.change(overSlider(), { target: { value: '40' } })
    await openPhoto('DSC02047.ARW')
    expect(screen.getByText(chipText)).toHaveTextContent('sopra: Aurora 200')
    expect(overSlider()).toHaveValue('100')
    await waitFor(() => expect(drawn().at(-1)).toEqual(stackRecipes(base, top, 1)))
  })

  it("keeps the look alone on the photo, busy, until the stock's recipe arrives", async () => {
    const { all, uno, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    const base = await openOnLook(uno)
    const top = await recipeOf(aurora)
    let release: () => void = () => {}
    vi.spyOn(db, 'getProfile').mockImplementation(() => new Promise<StoredProfile | undefined>((resolve) => (release = () => resolve(undefined))))
    stackStock('Aurora 200')
    expect(screen.getByText(chipText)).toHaveTextContent('sopra: Aurora 200')
    await act(async () => {})
    expect(photoImg()).toHaveAttribute('aria-busy', 'true')
    expect(drawn().at(-1)).toEqual(base)
    await act(async () => release())
    await waitFor(() => expect(drawn().at(-1)).toEqual(stackRecipes(base, top, 1)))
    expect(photoImg()).toHaveAttribute('aria-busy', 'false')
  })

  it("keeps the stock before on top, busy, until the next stock's recipe arrives, and never tells the strip null between", async () => {
    const { all, uno, aurora, mistral } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    const { base, top } = await openWithOver(uno, aurora)
    const next = await recipeOf(mistral)
    const fake = strips[0]
    let release: () => void = () => {}
    vi.spyOn(db, 'getProfile').mockImplementation(() => new Promise<StoredProfile | undefined>((resolve) => (release = () => resolve(undefined))))
    stackStock('Mistral 400')
    expect(screen.getByText(chipText)).toHaveTextContent('sopra: Mistral 400')
    await act(async () => {})
    expect(photoImg()).toHaveAttribute('aria-busy', 'true')
    expect(drawn().at(-1)).toEqual(stackRecipes(base, top, 1))
    await act(async () => release())
    await waitFor(() => expect(drawn().at(-1)).toEqual(stackRecipes(base, next, 1)))
    expect(photoImg()).toHaveAttribute('aria-busy', 'false')
    expect(fake.setOver).not.toHaveBeenCalledWith(null)
    expect(fake.setOver).toHaveBeenLastCalledWith({ recipe: next, amount: 1 })
  })

  it("shows the stock's missing film profile under the card", async () => {
    const { all, uno } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    await openOnLook(uno)
    expect(within(card()).queryByText(MISSING)).toBeNull()
    stackStock('Aurora 200')
    expect(await within(card()).findByText(MISSING)).toBeInTheDocument()
  })

  it('gives the strip renderer made again after an export the stock on top before its reel', async () => {
    const { all, uno, aurora } = shelfLibrary()
    await db.putLooks(all)
    // jsdom cannot follow the download link of the JPEG.
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    render(<Sala />)
    const { top } = await openWithOver(uno, aurora)
    await exportPhoto()
    await screen.findByText('JPEG pronto: DSC01985-Uno + Aurora 200.jpg')
    await waitFor(() => expect(strips[1]?.setReel).toHaveBeenCalled())
    const made = strips[1]
    expect(made.setOver).toHaveBeenCalledWith({ recipe: top, amount: 1 })
    expect(made.setOver.mock.invocationCallOrder[0]).toBeLessThan(made.setReel.mock.invocationCallOrder[0])
  })

  it("shows only the notes of the stock the chip names: none while the next stock's recipe is read", async () => {
    const { all, uno, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    await openWithOver(uno, aurora)
    expect(within(card()).getByText(MISSING)).toBeInTheDocument()
    let release: () => void = () => {}
    vi.spyOn(db, 'getProfile').mockImplementation(() => new Promise<StoredProfile | undefined>((resolve) => (release = () => resolve(undefined))))
    stackStock('Mistral 400')
    await act(async () => {})
    expect(within(card()).queryByText(MISSING)).toBeNull()
    await act(async () => release())
    expect(await within(card()).findByText(MISSING)).toBeInTheDocument()
  })

  it("keeps the stock before at its amount, on the photo and the strip, until the next stock's recipe arrives", async () => {
    const { all, uno, aurora, mistral } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    const { base, top } = await openWithOver(uno, aurora)
    const next = await recipeOf(mistral)
    const fake = strips[0]
    fireEvent.change(overSlider(), { target: { value: '40' } })
    await waitFor(() => expect(fake.setOver).toHaveBeenLastCalledWith({ recipe: top, amount: 0.4 }))
    const drawnBefore = drawn().length
    const oversBefore = fake.setOver.mock.calls.length
    let release: () => void = () => {}
    vi.spyOn(db, 'getProfile').mockImplementation(() => new Promise<StoredProfile | undefined>((resolve) => (release = () => resolve(undefined))))
    stackStock('Mistral 400')
    // The slider already reads 100; what is drawn stays the stock before at 40, past the strip's rest.
    expect(overSlider()).toHaveValue('100')
    await act(() => new Promise((resolve) => setTimeout(resolve, STRIP_OVER_REST_MS + 50)))
    expect(drawn().slice(drawnBefore).every((r) => JSON.stringify(r) === JSON.stringify(stackRecipes(base, top, 0.4)))).toBe(true)
    expect(drawn().at(-1)).toEqual(stackRecipes(base, top, 0.4))
    expect(fake.setOver.mock.calls.slice(oversBefore)).toEqual([])
    await act(async () => release())
    await waitFor(() => expect(drawn().at(-1)).toEqual(stackRecipes(base, next, 1)))
    expect(fake.setOver.mock.calls.slice(oversBefore)).toEqual([[{ recipe: next, amount: 1 }]])
  })

  it("takes the stock off, Intensità back to 100, when its recipe cannot be read", async () => {
    const { all, uno } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    const base = await openOnLook(uno)
    let fail: () => void = () => {}
    vi.spyOn(db, 'getProfile').mockImplementation(() => new Promise<StoredProfile | undefined>((_, reject) => (fail = () => reject(new Error('lettura non riuscita')))))
    stackStock('Aurora 200')
    expect(screen.getByText(chipText)).toHaveTextContent('sopra: Aurora 200')
    fireEvent.change(overSlider(), { target: { value: '40' } })
    await act(async () => fail())
    expect(await screen.findByRole('alert')).toHaveTextContent('Errore: lettura non riuscita')
    expect(screen.queryByText(chipText)).toBeNull()
    expect(slider()).toHaveValue('100')
    expect(photoImg()).toHaveAttribute('aria-busy', 'false')
    expect(drawn().at(-1)).toEqual(base)
  })

  it('tells the strip the new amount at once when another photo is opened, before its reel, and not again', async () => {
    const { all, uno, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    const { top } = await openWithOver(uno, aurora)
    const fake = strips[0]
    fireEvent.change(overSlider(), { target: { value: '40' } })
    await waitFor(() => expect(fake.setOver).toHaveBeenLastCalledWith({ recipe: top, amount: 0.4 }))
    const oversBefore = fake.setOver.mock.calls.length
    const reelsBefore = fake.setReel.mock.calls.length
    await openPhoto('DSC02047.ARW')
    await act(() => new Promise((resolve) => setTimeout(resolve, STRIP_OVER_REST_MS + 50)))
    expect(fake.setOver.mock.calls.slice(oversBefore)).toEqual([[{ recipe: top, amount: 1 }]])
    expect(fake.setReel.mock.calls.length).toBeGreaterThan(reelsBefore)
    expect(fake.setOver.mock.invocationCallOrder[oversBefore]).toBeLessThan(fake.setReel.mock.invocationCallOrder[reelsBefore])
  })
})

/** A preview large enough for the formats' ratios to show: 400 x 300, its framing the whole image. */
const wideImage = (): DecodedPhoto => ({
  ...image(),
  width: 400,
  height: 300,
  data: new Uint16Array(400 * 300 * 3),
  crop: { left: 0, top: 0, width: 400, height: 300 },
})

describe('Sala with the moviola', () => {
  const FRAME_KEY = 'rawcinema.frame'
  const gate = (name: string) => within(screen.getByRole('radiogroup', { name: 'Formato' })).getByRole('radio', { name })
  const captionSwitch = () => screen.getByRole('switch', { name: 'Didascalia' })
  const lastCrop = () => renderer.setCrop.mock.calls.at(-1)?.[0] as { left: number; top: number; width: number; height: number }
  const aspectOnScreen = () => Number(document.querySelector<HTMLElement>('.sala-frame')!.style.getPropertyValue('--sala-aspect'))
  const exportOptions = (call = 0) => vi.mocked(exportJpeg).mock.calls[call][3] as Record<string, unknown>

  beforeEach(() => {
    vi.mocked(decodePhoto).mockImplementation(async () => wideImage())
    // jsdom cannot follow the download link of the JPEG.
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  })

  it('opens on "Esporta" without exporting, in place of the strip, the card, Intensità and the bottom bar', async () => {
    const push = vi.spyOn(history, 'pushState')
    render(<Sala />)
    await openPhoto()
    await openMoviola()
    expect(exportJpeg).not.toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith({ moviola: true }, '')
    expect(screen.getByRole('heading', { name: 'Fotogramma' })).toBeInTheDocument()
    expect(screen.queryByRole('listbox', { name: 'Pellicola dei look' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Scheda del look' })).toBeNull()
    expect(screen.queryByRole('slider', { name: 'Intensità' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Banco' })).toBeNull()
    expect(screen.queryByRole('button', { name: "Apri un'altra foto" })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Esporta' })).toHaveLength(1)

    await closeMoviola()
    expect(cardTitle()).toBe('Originale')
    expect(slider()).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Banco' })).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: 'Formato' })).toBeNull()

    await openMoviola()
    act(() => history.back())
    await screen.findByRole('listbox', { name: 'Pellicola dei look' })
    expect(screen.queryByRole('radiogroup', { name: 'Formato' })).toBeNull()
  })

  it('replaces a moviola history entry left over from a discarded page', async () => {
    history.pushState({ moviola: true }, '')
    render(<Sala />)
    expect(history.state).toBeNull()
    // The empty library has been read.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Libreria' })).toBeDisabled())
  })

  it('draws the area of the chosen format, and the camera framing again once closed', async () => {
    render(<Sala />)
    await openPhoto()
    await openMoviola()
    fireEvent.click(gate('2.39'))
    await waitFor(() => expect(lastCrop().width / lastCrop().height).toBeCloseTo(2.39, 1))
    expect(Math.abs(lastCrop().width / lastCrop().height / 2.39 - 1)).toBeLessThan(0.01)
    expect(aspectOnScreen()).toBeCloseTo(lastCrop().width / lastCrop().height, 6)
    await closeMoviola()
    expect(lastCrop()).toEqual(wideImage().crop)
    expect(aspectOnScreen()).toBeCloseTo(4 / 3, 6)
  })

  it('exports with nothing chosen exactly as the old button did, with no shape', async () => {
    const uno = look('a', 'Uno', 1970)
    await db.putLooks([uno])
    render(<Sala />)
    await openOnLook(uno)
    await exportPhoto()
    await screen.findByText('JPEG pronto: DSC01985-Uno.jpg')
    expect(exportJpeg).toHaveBeenCalledTimes(1)
    expect(Object.keys(exportOptions()).sort()).toEqual(['onProgress', 'source'])
    expect(vi.mocked(exportJpeg).mock.calls[0][1]).toEqual(await recipeOf(uno))
  })

  it('exports 2.39 with the caption of a dated look, stays open and brings the framed preview back', async () => {
    const uno = look('a', 'Uno', 1970)
    await db.putLooks([uno])
    render(<Sala />)
    await openOnLook(uno)
    await openMoviola()
    fireEvent.click(gate('2.39'))
    expect(captionSwitch()).toBeEnabled()
    fireEvent.click(captionSwitch())
    await waitFor(() => expect(lastCrop().height).toBeLessThan(300))
    const area = lastCrop()
    await exportPhoto()
    await screen.findByText('JPEG pronto: DSC01985-Uno 2.39.jpg')
    const options = exportOptions()
    expect((options.frame as { format: string }).format).toBe('2.39:1')
    expect(options.caption).toBe('UNO · 1970')
    // The moviola stays, with the export's status, and the preview made again draws the same area.
    expect(screen.getByRole('radiogroup', { name: 'Formato' })).toBeInTheDocument()
    expect(vi.mocked(createRenderer)).toHaveBeenCalledTimes(2)
    expect(lastCrop()).toEqual(area)
    expect(screen.getByTestId('frame-stage')).toBeInTheDocument()
  })

  it('disables "Didascalia" on "Originale" with no stock, with the hint', async () => {
    render(<Sala />)
    await openPhoto()
    await openMoviola()
    expect(captionSwitch()).toBeDisabled()
    expect(screen.getByText("Senza un look non c'è didascalia.")).toBeInTheDocument()
  })

  it('writes "LOOK + STOCK · YEAR" with a stock on top', async () => {
    const { all, uno, aurora } = shelfLibrary()
    await db.putLooks(all)
    render(<Sala />)
    await openOnLook(uno)
    fireEvent.click(shelfButton())
    const sheet = screen.getByRole('dialog', { name: 'Scaffale delle pellicole' })
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Sopra il look attuale' }))
    fireEvent.click(within(sheet).getByRole('button', { name: aurora.title }))
    await screen.findByText(/^sopra: /)
    await openMoviola()
    fireEvent.click(captionSwitch())
    await exportPhoto()
    await screen.findByText('JPEG pronto: DSC01985-Uno + Aurora 200.jpg')
    expect(exportOptions().caption).toBe('UNO + AURORA 200 · 1970')
  })

  it('closes when another photo is opened, on that photo\'s camera framing', async () => {
    render(<Sala />)
    await openPhoto()
    await openMoviola()
    fireEvent.click(gate('1:1'))
    await waitFor(() => expect(lastCrop().width).toBe(300))
    await openPhoto('DSC02000.ARW')
    await screen.findByRole('listbox', { name: 'Pellicola dei look' })
    expect(screen.queryByRole('radiogroup', { name: 'Formato' })).toBeNull()
    expect(lastCrop()).toEqual(wideImage().crop)
    expect(aspectOnScreen()).toBeCloseTo(4 / 3, 6)
  })

  it('takes the caption switch from the caption: a title of spaces alone gives none', async () => {
    await db.putLooks([look('a', '   ', 1970)])
    render(<Sala />)
    await openPhoto()
    await waitFor(() => expect(within(strip()).getAllByRole('option')).toHaveLength(2))
    centreOn(1)
    await waitApplied()
    await openMoviola()
    expect(captionSwitch()).toBeDisabled()
    expect(captionSwitch()).toHaveAttribute('aria-checked', 'false')
    expect(screen.getByText("Senza un look non c'è didascalia.")).toBeInTheDocument()
  })

  it('focuses "‹ Sala" when the moviola opens and the bottom bar\'s "Esporta" when it closes', async () => {
    render(<Sala />)
    await openPhoto()
    await openMoviola()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Torna alla sala' })))
    await closeMoviola()
    await waitFor(() => expect(document.activeElement).toBe(exportButton()))
    await openMoviola()
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Torna alla sala' })))
    act(() => history.back())
    await screen.findByRole('listbox', { name: 'Pellicola dei look' })
    await waitFor(() => expect(document.activeElement).toBe(exportButton()))
  })

  it('holds every control and the drag of the photo while an export runs', async () => {
    // jsdom has no PointerEvent: fireEvent would make plain events without coordinates or pointer id.
    class PointerEventStub extends MouseEvent {
      pointerId: number
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init)
        this.pointerId = init.pointerId ?? 0
      }
    }
    vi.stubGlobal('PointerEvent', PointerEventStub)
    let finish: (blob: Blob) => void = () => {}
    vi.mocked(exportJpeg).mockImplementation(() => new Promise<Blob>((resolve) => (finish = resolve)))
    render(<Sala />)
    await openPhoto()
    await openMoviola()
    fireEvent.click(gate('2.39'))
    const position = () => screen.getByRole('slider', { name: 'Posizione del taglio' })
    const photoFrame = () => document.querySelector<HTMLElement>('.sala-frame')!
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 400, height: 167 } as DOMRect)
    /** Drags the photo down by dy CSS pixels. */
    const dragDown = (dy: number) => {
      fireEvent.pointerDown(photoFrame(), { pointerId: 1, clientX: 50, clientY: 20 })
      fireEvent.pointerMove(photoFrame(), { pointerId: 1, clientX: 50, clientY: 20 + dy })
      fireEvent.pointerUp(photoFrame(), { pointerId: 1, clientX: 50, clientY: 20 + dy })
    }
    dragDown(10)
    const moved = Number((position() as HTMLInputElement).value)
    expect(moved).toBeLessThan(0)

    await exportPhoto()
    await waitFor(() => expect(exportJpeg).toHaveBeenCalled())
    dragDown(10)
    expect(Number((position() as HTMLInputElement).value)).toBe(moved)
    expect(position()).toBeDisabled()
    for (const radio of screen.getAllByRole('radio')) expect(radio).toBeDisabled()
    for (const toggle of screen.getAllByRole('switch')) expect(toggle).toBeDisabled()

    await act(async () => finish(new Blob(['jpeg'], { type: 'image/jpeg' })))
    await screen.findByText('JPEG pronto: DSC01985 2.39.jpg')
    expect(gate('2.39')).toBeEnabled()
    dragDown(10)
    expect(Number((position() as HTMLInputElement).value)).toBeLessThan(moved)
  })

  it('opens on the choice stored on the device, and on the last choice when opened again', async () => {
    localStorage.setItem(FRAME_KEY, JSON.stringify({ format: '2.39:1', bars: true, caption: false, size: 'full' }))
    render(<Sala />)
    await openPhoto()
    await openMoviola()
    expect(gate('2.39')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('switch', { name: 'Bande nere' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(gate('1:1'))
    await closeMoviola()
    await openMoviola()
    expect(gate('1:1')).toHaveAttribute('aria-checked', 'true')
    expect(JSON.parse(localStorage.getItem(FRAME_KEY)!)).toEqual({ format: '1:1', bars: true, caption: false, size: 'full' })
  })
})
