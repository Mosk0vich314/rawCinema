import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { db, type StoredProfile } from '../data/db'
import { resetDb } from '../data/db.testutil'
import { toFile } from '../data/files.testutil'
import { buildDcp, profileTags } from '../domain/dcp/dcp.testutil'
import type { Look } from '../domain/look/look'
import { DecodeError, decodeRaw, type RawImage } from '../engine/decode/decoder'
import { exportJpeg } from '../engine/export/exportJpeg'
import { ContextLost, createRenderer, RendererUnavailable, type Renderer } from '../engine/gl/renderer'
import { Workbench } from './Workbench'

vi.mock('../engine/decode/decoder', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../engine/decode/decoder')>()),
  decodeRaw: vi.fn(),
}))
vi.mock('../engine/gl/renderer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../engine/gl/renderer')>()),
  createRenderer: vi.fn(),
}))
vi.mock('../engine/export/exportJpeg', () => ({ exportJpeg: vi.fn() }))

const OPEN = 'File RAW da aprire'
const MISSING = 'Profilo pellicola mancante: il look è reso senza la sua pellicola.'
const DECODE = 'Non riesco ad aprire questo file. Scegli un file RAW della fotocamera.'
const WEBGL = 'Questo browser non supporta la grafica necessaria (WebGL2).'
const MODEL = 'Sony ILCE-6700'
const NO_CAMERA_AT_ALL = `Manca il profilo Adobe per ${MODEL}: i colori di base sono sbagliati finché non importi il profilo della fotocamera.`
const LIBRAW_MATRIX = `Manca il profilo Adobe per ${MODEL}: i colori di base usano la matrice generica di LibRaw e sono solo approssimati.`
const GPU_LOST = 'Il browser ha interrotto la grafica (memoria del telefono esaurita?). Chiudi altre app e riprova.'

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
})

function look(id: string, title: string, year: number | null, profileUuid: string | null = null): Look {
  return {
    id,
    origin: 'imported',
    modifiedInApp: false,
    title,
    year,
    cinematographer: '',
    director: '',
    description: '',
    profileUuid,
    profileName: profileUuid ? 'Pellicola' : '',
    profileAmount: 1,
    settings: { values: { Exposure2012: 0.5 }, flags: {}, curves: {} },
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

let renderer: { [K in keyof Renderer]: ReturnType<typeof vi.fn> }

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
  vi.mocked(createRenderer).mockReset().mockReturnValue(renderer as unknown as Renderer)
  vi.mocked(decodeRaw).mockReset().mockImplementation(async () => image())
  vi.mocked(exportJpeg).mockReset().mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'canShare')
  Reflect.deleteProperty(navigator, 'share')
})

const select = () => screen.getByRole('combobox', { name: 'Look' })
const exportButton = () => screen.getByRole('button', { name: 'Esporta JPEG' })

async function openPhoto(name = 'DSC01985.ARW') {
  fireEvent.change(screen.getByLabelText(OPEN), { target: { files: [toFile(name, 'raw bytes')] } })
  await screen.findByText(`Foto: ${name}`)
}

describe('Workbench', () => {
  it('lists the stored looks by year, then title, after "Nessun look", and disables export until a photo is open', async () => {
    await db.putLooks([look('a', 'Matrix', 1999), look('b', 'Titolo', 1972), look('c', 'Altro', 1972), look('d', 'Senza anno', null, 'p'), look('e', 'Fade +1', null)])
    render(<Workbench />)
    expect(screen.getByRole('button', { name: 'Apri foto' })).toBeEnabled()
    expect(exportButton()).toBeDisabled()
    await screen.findByRole('option', { name: '1999 · Matrix' })
    const options = within(select()).getAllByRole('option').map((o) => o.textContent)
    // 'Fade +1' names no film profile and has no year: a correction, not a look.
    expect(options).toEqual(['Nessun look', '1972 · Altro', '1972 · Titolo', '1999 · Matrix', 'Senza anno'])
    await openPhoto()
    expect(exportButton()).toBeEnabled()
  })

  it('opens a photo at half size and renders its framing', async () => {
    render(<Workbench />)
    await openPhoto()
    expect(decodeRaw).toHaveBeenCalledWith(expect.any(ArrayBuffer), { half: true })
    expect(renderer.setImage).toHaveBeenCalledWith(expect.objectContaining({ width: 8, height: 6 }))
    expect(renderer.render).toHaveBeenLastCalledWith(expect.objectContaining({ x: 1, y: 1, width: 4, height: 3 }))
  })

  it("uses the stored camera profile of the photo's camera and says when there is none", async () => {
    render(<Workbench />)
    await openPhoto()
    expect(renderer.setCamera).toHaveBeenLastCalledWith(null)
    expect(screen.getByText(NO_CAMERA_AT_ALL)).toBeInTheDocument()

    await db.putCamera({ model: MODEL, profileName: 'Adobe Standard', bytes: buildDcp(profileTags({ 50708: MODEL, 50936: 'Adobe Standard' })) })
    await openPhoto('DSC02047.ARW')
    expect(renderer.setCamera).toHaveBeenLastCalledWith(expect.objectContaining({ cameraToProPhoto: expect.any(Array) }))
    expect(screen.queryByText(/Manca il profilo Adobe/)).not.toBeInTheDocument()
  })

  it("falls back to LibRaw's matrix for the camera when no camera profile is stored, and says the colours are approximate", async () => {
    const rgbCam = [1.7, -0.6, -0.1, -0.2, 1.5, -0.3, 0.05, -0.45, 1.4]
    vi.mocked(decodeRaw).mockImplementation(async () => ({ ...image(), rgbCam }))
    render(<Workbench />)
    await openPhoto()
    expect(renderer.setCamera).toHaveBeenLastCalledWith(expect.objectContaining({ cameraToProPhoto: expect.any(Array), hueSat: new Float32Array(0) }))
    expect(screen.getByText(LIBRAW_MATRIX)).toBeInTheDocument()
  })

  it("says that the camera profile's own tone curve is not applied", async () => {
    const bytes = buildDcp(profileTags({ 50708: MODEL, 50936: 'Adobe Standard', 50940: [0, 0, 0.5, 0.6, 1, 1] }))
    await db.putCamera({ model: MODEL, profileName: 'Adobe Standard', bytes })
    render(<Workbench />)
    await openPhoto()
    expect(screen.getByText(`Il profilo Adobe per ${MODEL} ha una sua curva tonale, che l'app non applica ancora: usa la curva standard di Adobe.`)).toBeInTheDocument()
  })

  it('says plainly when the look\'s film profile is missing', async () => {
    await db.putLooks([look('a', 'Titolo', 1972, 'P1')])
    render(<Workbench />)
    await screen.findByRole('option', { name: '1972 · Titolo' })
    fireEvent.change(select(), { target: { value: 'a' } })
    expect(await screen.findByText(MISSING)).toBeInTheDocument()
  })

  it('shows a readable message for a look whose film profile has a corrupt table and keeps working', async () => {
    await db.putProfiles([profile('P1', '!!! not a table !!!')])
    await db.putLooks([look('a', 'Titolo', 1972, 'P1'), look('b', 'Altro', 1980)])
    render(<Workbench />)
    await openPhoto()
    await screen.findByRole('option', { name: '1972 · Titolo' })
    fireEvent.change(select(), { target: { value: 'a' } })
    expect(await screen.findByText(/tabella colori del profilo pellicola è illeggibile/)).toBeInTheDocument()
    fireEvent.change(select(), { target: { value: 'b' } })
    await waitFor(() => expect(screen.queryByText(/illeggibile/)).not.toBeInTheDocument())
    expect(exportButton()).toBeEnabled()
  })

  it('shows the decoding failure and keeps the open button usable', async () => {
    vi.mocked(decodeRaw).mockRejectedValueOnce(new DecodeError('not a RAW file LibRaw can decode'))
    render(<Workbench />)
    fireEvent.change(screen.getByLabelText(OPEN), { target: { files: [toFile('foto.jpg', 'jpeg')] } })
    expect(await screen.findByText(DECODE)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Apri foto' })).toBeEnabled()
    expect(exportButton()).toBeDisabled()
    await openPhoto()
    expect(screen.queryByText(DECODE)).not.toBeInTheDocument()
  })

  it('says when the browser lacks WebGL2', async () => {
    vi.mocked(createRenderer).mockImplementation(() => {
      throw new RendererUnavailable('WebGL2 is not available')
    })
    render(<Workbench />)
    fireEvent.change(screen.getByLabelText(OPEN), { target: { files: [toFile('DSC01985.ARW', 'raw')] } })
    expect(await screen.findByText(WEBGL)).toBeInTheDocument()
  })

  it('exports at full size with the chosen look and shares the JPEG when the browser can share files', async () => {
    await db.putLooks([look('a', 'Titolo: Finto', 1972)])
    const share = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { canShare: vi.fn(() => true), share })
    render(<Workbench />)
    await openPhoto()
    await screen.findByRole('option', { name: '1972 · Titolo: Finto' })
    fireEvent.change(select(), { target: { value: 'a' } })
    await act(async () => fireEvent.click(exportButton()))
    await screen.findByText('JPEG pronto: DSC01985-Titolo Finto.jpg')
    expect(exportJpeg).toHaveBeenCalledWith(expect.any(ArrayBuffer), expect.objectContaining({ layers: [expect.anything()] }), null, expect.anything())
    expect(share).toHaveBeenCalledTimes(1)
    const [{ files }] = share.mock.calls[0] as [{ files: File[] }]
    expect(files.map((f) => [f.name, f.type])).toEqual([['DSC01985-Titolo Finto.jpg', 'image/jpeg']])
    // The half-size image was released before the export and the preview reopened after it.
    expect(renderer.destroy).toHaveBeenCalled()
    expect(decodeRaw).toHaveBeenCalledTimes(2)
  })

  it('says in Italian that the export failed when the graphics context is lost, and reopens the preview', async () => {
    vi.mocked(exportJpeg).mockRejectedValue(new ContextLost('the WebGL context was lost during the export'))
    render(<Workbench />)
    await openPhoto()
    await act(async () => fireEvent.click(exportButton()))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe(`Esportazione non riuscita. ${GPU_LOST}`)
    expect(screen.queryByText(/JPEG pronto/)).toBeNull()
    expect(decodeRaw).toHaveBeenCalledTimes(2)
    expect(exportButton()).toBeEnabled()
  })

  it('releases the preview and its graphics context before the full-size decode and rebuilds it on a new canvas', async () => {
    const order: string[] = []
    renderer.destroy.mockImplementation(() => order.push('destroy'))
    vi.mocked(exportJpeg).mockImplementation(async () => {
      order.push('export')
      return new Blob(['jpeg'], { type: 'image/jpeg' })
    })
    render(<Workbench />)
    await openPhoto()
    await act(async () => fireEvent.click(exportButton()))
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
    render(<Workbench onHolding={onHolding} />)
    expect(onHolding).toHaveBeenLastCalledWith(false)
    await openPhoto()
    expect(onHolding).toHaveBeenLastCalledWith(true)
  })

  it('downloads the JPEG when the browser cannot share files', async () => {
    const createObjectURL = vi.fn(() => 'blob:jpeg')
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }))
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    render(<Workbench />)
    await openPhoto()
    await act(async () => fireEvent.click(exportButton()))
    await screen.findByText('JPEG pronto: DSC01985.jpg')
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(click).toHaveBeenCalledTimes(1)
    const anchor = click.mock.contexts[0] as HTMLAnchorElement
    expect(anchor.download).toBe('DSC01985.jpg')
    expect(anchor.href).toBe('blob:jpeg')
    click.mockRestore()
  })

  it('offers a share button when sharing right after the export is refused for lack of a fresh tap', async () => {
    const share = vi.fn().mockRejectedValueOnce(new DOMException('no activation', 'NotAllowedError')).mockResolvedValue(undefined)
    Object.assign(navigator, { canShare: vi.fn(() => true), share })
    render(<Workbench />)
    await openPhoto()
    await act(async () => fireEvent.click(exportButton()))
    const again = await screen.findByRole('button', { name: 'Condividi il JPEG' })
    await act(async () => fireEvent.click(again))
    expect(share).toHaveBeenCalledTimes(2)
  })
})
