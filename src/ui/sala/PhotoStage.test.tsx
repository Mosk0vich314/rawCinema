import { act, fireEvent, render, screen } from '@testing-library/react'
import { NO_LOOK } from '../../data/lookRecipes'
import type { RenderRecipe } from '../../domain/recipe/layer'
import type { DecodedPhoto } from '../../engine/decode/decodePhoto'
import { contextStub } from './canvas.testutil'
import { DIP_MS, DRY_MS, PhotoStage } from './PhotoStage'
import type { PhotoSession } from './usePhotoSession'

// Distinct recipes by identity: the stage compares them with ===.
const recipe = (): RenderRecipe => ({ ...NO_LOOK.recipe })

const preview = { crop: { left: 0, top: 0, width: 4, height: 3 } } as DecodedPhoto

let calls: string[]
let session: PhotoSession
let drawImage: ReturnType<typeof vi.fn>

function fakeSession(): PhotoSession {
  return {
    photo: null,
    preview,
    busy: null,
    progress: 0,
    error: null,
    exported: null,
    whiteBalance: null,
    camera: null,
    toShare: null,
    canvasKey: 0,
    canvasRef: { current: null },
    open: vi.fn(),
    setWhiteBalance: vi.fn(),
    draw: vi.fn(),
    exportJpeg: vi.fn(),
    shareAgain: vi.fn(),
    onRestored: vi.fn(),
    area: null,
    setArea: vi.fn(),
  }
}

const names = new Map<RenderRecipe, string>()
function named(name: string): RenderRecipe {
  const r = recipe()
  names.set(r, name)
  return r
}

/** The dip follows the look: each named recipe stands for a look of its own. */
const key = (r: RenderRecipe) => names.get(r)!

const original = named('original')
const first = named('first')
const second = named('second')
const third = named('third')

const dips = () => document.querySelectorAll('.sala-dip')

beforeEach(() => {
  vi.useFakeTimers()
  calls = []
  session = fakeSession()
  vi.mocked(session.draw).mockImplementation((r) => {
    calls.push(`draw ${names.get(r)}`)
  })
  drawImage = vi.fn(() => calls.push('copy'))
  // jsdom has no 2D canvas: the copy of the photo goes to a stub.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => contextStub(drawImage),
  )
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  // matchMedia is absent from jsdom; a test that adds it removes it again.
  delete (window as { matchMedia?: unknown }).matchMedia
})

describe('PhotoStage', () => {
  it('mounts the session canvas', () => {
    render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} />)
    expect(session.canvasRef.current).toBeInstanceOf(HTMLCanvasElement)
  })

  it('draws the first recipe without a dip', () => {
    render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} />)
    expect(calls).toEqual(['draw first'])
    expect(dips()).toHaveLength(0)
  })

  it('draws nothing before a photo is open', () => {
    render(<PhotoStage session={{ ...session, preview: null }} recipe={first} dipKey={key(first)} original={original} />)
    expect(session.draw).not.toHaveBeenCalled()
  })

  it('dips to a new recipe over a copy of the previous picture and removes the overlay once it has dried', () => {
    const { rerender } = render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} />)
    calls = []
    rerender(<PhotoStage session={session} recipe={second} dipKey={key(second)} original={original} />)
    // The drawing buffer is not preserved, so the previous picture is drawn again and copied in the same task.
    // The overlay's first frame is painted in that task too (more drawImage calls follow).
    expect(calls.slice(0, 3)).toEqual(['draw first', 'copy', 'draw second'])
    expect(drawImage).toHaveBeenCalledWith(session.canvasRef.current, 0, 0)
    expect(dips()).toHaveLength(1)
    act(() => vi.advanceTimersByTime(DIP_MS + DRY_MS - 1))
    expect(dips()).toHaveLength(1)
    act(() => vi.advanceTimersByTime(1))
    expect(dips()).toHaveLength(0)
  })

  it('starts again from the canvas when a recipe arrives during a dip', () => {
    const { rerender } = render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} />)
    rerender(<PhotoStage session={session} recipe={second} dipKey={key(second)} original={original} />)
    act(() => vi.advanceTimersByTime(DIP_MS / 2))
    calls = []
    rerender(<PhotoStage session={session} recipe={third} dipKey={key(third)} original={original} />)
    expect(calls.slice(0, 3)).toEqual(['draw second', 'copy', 'draw third'])
    expect(dips()).toHaveLength(1)
    // The first dip's timer no longer removes the new overlay.
    act(() => vi.advanceTimersByTime(DIP_MS / 2 + DRY_MS))
    expect(dips()).toHaveLength(1)
    act(() => vi.advanceTimersByTime(DIP_MS / 2))
    expect(dips()).toHaveLength(0)
  })

  it('draws a new recipe of the same look plainly, without a dip', () => {
    const { rerender } = render(<PhotoStage session={session} recipe={first} dipKey="look" original={original} />)
    calls = []
    // An Intensità change: the same look at another strength.
    rerender(<PhotoStage session={session} recipe={second} dipKey="look" original={original} />)
    expect(calls).toEqual(['draw second'])
    expect(dips()).toHaveLength(0)
    calls = []
    rerender(<PhotoStage session={session} recipe={third} dipKey="another look" original={original} />)
    expect(calls.slice(0, 3)).toEqual(['draw second', 'copy', 'draw third'])
    expect(dips()).toHaveLength(1)
  })

  it('replaces the picture without a dip when motion is reduced', () => {
    window.matchMedia = vi.fn((query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }) as MediaQueryList)
    const { rerender } = render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} />)
    calls = []
    rerender(<PhotoStage session={session} recipe={second} dipKey={key(second)} original={original} />)
    expect(calls).toEqual(['draw second'])
    expect(dips()).toHaveLength(0)
  })

  it('draws a new photo without a dip', () => {
    const { rerender } = render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} />)
    calls = []
    const another = { crop: { left: 0, top: 0, width: 3, height: 4 } } as DecodedPhoto
    rerender(<PhotoStage session={{ ...session, preview: another }} recipe={second} dipKey={key(second)} original={original} />)
    expect(calls).toEqual(['draw second'])
    expect(dips()).toHaveLength(0)
  })

  it('shows the original while the photo is pressed', () => {
    render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} />)
    const photo = session.canvasRef.current!
    calls = []
    fireEvent.pointerDown(photo)
    expect(calls).toEqual(['draw original'])
    expect(screen.getByText('Originale')).toBeInTheDocument()
    fireEvent.pointerUp(photo)
    expect(calls).toEqual(['draw original', 'draw first'])
    expect(screen.queryByText('Originale')).not.toBeInTheDocument()
    expect(dips()).toHaveLength(0)
  })

  it('shows what compare names while the photo is pressed, with its label', () => {
    const before = named('before')
    render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} compare={{ recipe: before, label: 'Prima' }} />)
    const photo = session.canvasRef.current!
    calls = []
    fireEvent.pointerDown(photo)
    expect(calls).toEqual(['draw before'])
    expect(screen.getByText('Prima')).toBeInTheDocument()
    expect(screen.queryByText('Originale')).not.toBeInTheDocument()
    const restored = vi.mocked(session.onRestored).mock.calls.at(-1)![0]
    calls = []
    act(() => restored())
    expect(calls).toEqual(['draw before'])
    fireEvent.pointerUp(photo)
    expect(calls).toEqual(['draw before', 'draw first'])
    expect(screen.queryByText('Prima')).not.toBeInTheDocument()
  })

  it('limits the photo to half the screen height unless told another height', () => {
    const { container, rerender } = render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} />)
    const box = container.querySelector<HTMLElement>('.sala-photo')!
    expect(box.style.getPropertyValue('--sala-photo-max')).toBe('50dvh')
    rerender(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} maxHeight="40dvh" />)
    expect(box.style.getPropertyValue('--sala-photo-max')).toBe('40dvh')
  })

  it('treats a cancelled press as a release', () => {
    render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} />)
    const photo = session.canvasRef.current!
    calls = []
    fireEvent.pointerDown(photo)
    fireEvent.pointerCancel(photo)
    expect(calls).toEqual(['draw original', 'draw first'])
    expect(screen.queryByText('Originale')).not.toBeInTheDocument()
    expect(dips()).toHaveLength(0)
  })

  it('draws a recipe that arrived during a press on release, without a dip', () => {
    const { rerender } = render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} />)
    const photo = session.canvasRef.current!
    fireEvent.pointerDown(photo)
    calls = []
    rerender(<PhotoStage session={session} recipe={second} dipKey={key(second)} original={original} />)
    expect(calls).toEqual([])
    fireEvent.pointerUp(photo)
    expect(calls).toEqual(['draw second'])
    expect(dips()).toHaveLength(0)
  })

  it('draws the current recipe again when the graphics context comes back', () => {
    const { rerender } = render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} />)
    rerender(<PhotoStage session={session} recipe={second} dipKey={key(first)} original={original} />)
    const restored = vi.mocked(session.onRestored).mock.calls.at(-1)![0]
    calls = []
    act(() => restored())
    expect(calls).toEqual(['draw second'])
  })

  it('draws the original again when the graphics context comes back while the photo is pressed', () => {
    render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} />)
    fireEvent.pointerDown(session.canvasRef.current!)
    const restored = vi.mocked(session.onRestored).mock.calls.at(-1)![0]
    calls = []
    act(() => restored())
    expect(calls).toEqual(['draw original'])
  })
})

describe('PhotoStage in the moviola', () => {
  const frame = () => document.querySelector<HTMLElement>('.sala-frame')!

  // jsdom has no PointerEvent: fireEvent would make plain events without coordinates or pointer id.
  class PointerEventStub extends MouseEvent {
    pointerId: number
    pointerType: string
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init)
      this.pointerId = init.pointerId ?? 0
      this.pointerType = init.pointerType ?? ''
    }
  }
  const hadPointerEvent = 'PointerEvent' in window
  beforeAll(() => {
    if (!hadPointerEvent) Object.assign(window, { PointerEvent: PointerEventStub })
  })
  afterAll(() => {
    if (!hadPointerEvent) Reflect.deleteProperty(window, 'PointerEvent')
  })

  it('shows nothing on a press when the press is disabled', () => {
    render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} pressDisabled />)
    calls = []
    fireEvent.pointerDown(frame())
    fireEvent.pointerUp(frame())
    expect(calls).toEqual([])
    expect(screen.queryByText('Originale')).not.toBeInTheDocument()
  })

  it('reports the movement between pointer events with the photo\'s size until the pointer is lifted or cancelled', () => {
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 300, height: 200 } as DOMRect)
    const onDrag = vi.fn()
    render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} pressDisabled onDrag={onDrag} />)
    const size = { width: 300, height: 200 }
    for (const end of [fireEvent.pointerUp, fireEvent.pointerCancel]) {
      onDrag.mockClear()
      fireEvent.pointerDown(frame(), { pointerId: 1, clientX: 10, clientY: 20 })
      fireEvent.pointerMove(frame(), { pointerId: 1, clientX: 15, clientY: 22 })
      fireEvent.pointerMove(frame(), { pointerId: 1, clientX: 12, clientY: 30 })
      end(frame(), { pointerId: 1, clientX: 12, clientY: 30 })
      fireEvent.pointerMove(frame(), { pointerId: 1, clientX: 40, clientY: 40 })
      expect(onDrag.mock.calls).toEqual([
        [5, 2, size],
        [-3, 8, size],
      ])
    }
    rect.mockRestore()
  })

  it('keeps the drag with the first pointer when a second one comes down', () => {
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 300, height: 200 } as DOMRect)
    const onDrag = vi.fn()
    render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} pressDisabled onDrag={onDrag} />)
    fireEvent.pointerDown(frame(), { pointerId: 1, pointerType: 'touch', clientX: 10, clientY: 20 })
    fireEvent.pointerDown(frame(), { pointerId: 2, pointerType: 'touch', clientX: 100, clientY: 100 })
    fireEvent.pointerMove(frame(), { pointerId: 2, pointerType: 'touch', clientX: 110, clientY: 130 })
    expect(onDrag).not.toHaveBeenCalled()
    fireEvent.pointerMove(frame(), { pointerId: 1, pointerType: 'touch', clientX: 12, clientY: 26 })
    expect(onDrag.mock.calls).toEqual([[2, 6, { width: 300, height: 200 }]])
    // The second finger lifted does not end the first one's drag.
    fireEvent.pointerUp(frame(), { pointerId: 2, pointerType: 'touch', clientX: 110, clientY: 130 })
    fireEvent.pointerMove(frame(), { pointerId: 1, pointerType: 'touch', clientX: 12, clientY: 30 })
    expect(onDrag.mock.calls.at(-1)).toEqual([0, 4, { width: 300, height: 200 }])
    rect.mockRestore()
  })

  it('ignores a mouse button other than the primary one, for the drag and for the press', () => {
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 300, height: 200 } as DOMRect)
    const onDrag = vi.fn()
    const { rerender } = render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} onDrag={onDrag} />)
    calls = []
    for (const button of [1, 2]) {
      fireEvent.pointerDown(frame(), { pointerId: 1, pointerType: 'mouse', button, clientX: 10, clientY: 20 })
      fireEvent.pointerMove(frame(), { pointerId: 1, pointerType: 'mouse', button, clientX: 30, clientY: 40 })
      fireEvent.pointerUp(frame(), { pointerId: 1, pointerType: 'mouse', button, clientX: 30, clientY: 40 })
    }
    expect(onDrag).not.toHaveBeenCalled()
    expect(calls).toEqual([])
    // The primary button drags.
    rerender(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} pressDisabled onDrag={onDrag} />)
    fireEvent.pointerDown(frame(), { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 10, clientY: 20 })
    fireEvent.pointerMove(frame(), { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 30, clientY: 40 })
    expect(onDrag).toHaveBeenCalledTimes(1)
    rect.mockRestore()
  })

  it('reports no movement without a press first', () => {
    const onDrag = vi.fn()
    render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} onDrag={onDrag} />)
    fireEvent.pointerMove(frame(), { pointerId: 1, clientX: 15, clientY: 22 })
    expect(onDrag).not.toHaveBeenCalled()
  })

  it('lets the browser scroll only across the axis of the drag', () => {
    const { rerender } = render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} onDrag={vi.fn()} dragAxis="x" />)
    expect(frame().style.touchAction).toBe('pan-y')
    rerender(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} onDrag={vi.fn()} dragAxis="y" />)
    expect(frame().style.touchAction).toBe('pan-x')
    rerender(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} onDrag={vi.fn()} />)
    expect(frame().style.touchAction).toBe('none')
  })

  it('draws again at once, without a dip, when the area takes another shape, so no stretched picture shows', () => {
    const { rerender } = render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} />)
    calls = []
    rerender(<PhotoStage session={{ ...session, area: { left: 0, top: 0, width: 4, height: 2 } }} recipe={first} dipKey={key(first)} original={original} />)
    expect(calls).toEqual(['draw first'])
    expect(dips()).toHaveLength(0)
    expect(frame().style.getPropertyValue('--sala-aspect')).toBe('2')
    act(() => vi.advanceTimersToNextFrame())
    expect(calls).toEqual(['draw first'])
  })

  it('draws again once per animation frame when the area moves and keeps its shape', () => {
    const area = (top: number) => ({ left: 0, top, width: 4, height: 2 })
    const { rerender } = render(<PhotoStage session={{ ...session, area: area(0) }} recipe={first} dipKey={key(first)} original={original} />)
    calls = []
    rerender(<PhotoStage session={{ ...session, area: area(1) }} recipe={first} dipKey={key(first)} original={original} />)
    rerender(<PhotoStage session={{ ...session, area: area(0) }} recipe={first} dipKey={key(first)} original={original} />)
    expect(calls).toEqual([])
    act(() => vi.advanceTimersToNextFrame())
    expect(calls).toEqual(['draw first'])
    expect(dips()).toHaveLength(0)
    act(() => vi.advanceTimersToNextFrame())
    expect(calls).toEqual(['draw first'])
  })
})

describe('PhotoStage when the canvas is resized', () => {
  /** The observers made, with their callbacks and what they observe. */
  let observers: { callback: ResizeObserverCallback; targets: Element[]; disconnected: boolean }[]

  beforeEach(() => {
    observers = []
    class ResizeObserverStub {
      private record: { callback: ResizeObserverCallback; targets: Element[]; disconnected: boolean }
      constructor(callback: ResizeObserverCallback) {
        this.record = { callback, targets: [], disconnected: false }
        observers.push(this.record)
      }
      observe(target: Element) {
        this.record.targets.push(target)
      }
      unobserve() {}
      disconnect() {
        this.record.disconnected = true
      }
    }
    vi.stubGlobal('ResizeObserver', ResizeObserverStub)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  /** Reports a displayed size of the canvas to the live observer of the canvas. */
  function resize(width: number, height: number) {
    const live = observers.filter((o) => !o.disconnected && o.targets.includes(session.canvasRef.current!))
    expect(live).toHaveLength(1)
    const entry = { target: session.canvasRef.current!, contentRect: { width, height } } as unknown as ResizeObserverEntry
    act(() => live[0].callback([entry], {} as ResizeObserver))
  }

  it('draws again once per animation frame, without a dip, when the displayed size changes', () => {
    render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} />)
    calls = []
    // The first report is the size the canvas was drawn at.
    resize(300, 225)
    act(() => vi.advanceTimersToNextFrame())
    expect(calls).toEqual([])
    resize(400, 300)
    resize(412, 309)
    expect(calls).toEqual([])
    act(() => vi.advanceTimersToNextFrame())
    expect(calls).toEqual(['draw first'])
    expect(dips()).toHaveLength(0)
    // The same size again draws nothing.
    resize(412, 309)
    act(() => vi.advanceTimersToNextFrame())
    expect(calls).toEqual(['draw first'])
  })

  it('draws the comparison again while the photo is pressed', () => {
    render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} />)
    resize(300, 225)
    fireEvent.pointerDown(session.canvasRef.current!)
    calls = []
    resize(400, 300)
    act(() => vi.advanceTimersToNextFrame())
    expect(calls).toEqual(['draw original'])
  })

  it('observes a new canvas afresh and stops observing when unmounted', () => {
    const { rerender, unmount } = render(<PhotoStage session={session} recipe={first} dipKey={key(first)} original={original} />)
    const firstObserver = observers[0]
    rerender(<PhotoStage session={{ ...session, canvasKey: 1 }} recipe={first} dipKey={key(first)} original={original} />)
    expect(firstObserver.disconnected).toBe(true)
    expect(observers.at(-1)!.targets).toEqual([session.canvasRef.current])
    unmount()
    expect(observers.every((o) => o.disconnected)).toBe(true)
  })
})
