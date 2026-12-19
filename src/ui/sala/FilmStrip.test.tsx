import { act, fireEvent, render, screen, within } from '@testing-library/react'
import type { Look } from '../../domain/look/look'
import { FilmStrip } from './FilmStrip'
import { snapToMountedFrames } from './strip.testutil'

const WIDTH = 84
const HEIGHT = 63
// One frame takes its width and 6 CSS pixels of margin.
const PITCH = WIDTH + 6

function look(i: number): Look {
  return {
    id: 'look-' + i,
    origin: 'imported',
    modifiedInApp: false,
    title: 'Look ' + i,
    year: null,
    cinematographer: '',
    director: '',
    description: '',
    profileUuid: 'p',
    profileName: '',
    profileAmount: 1,
    settings: { values: {}, flags: {}, curves: {} },
    importedAt: '2026-12-18T00:00:00.000Z',
    updatedAt: '2026-12-18T00:00:00.000Z',
  }
}

/** Frame 0 is the original (null), the others are looks. */
function reel(count: number): (Look | null)[] {
  return Array.from({ length: count }, (_, i) => (i === 0 ? null : look(i)))
}

const bitmap = () => ({ width: 84, height: 63, close: vi.fn() }) as unknown as ImageBitmap

let drawImage: ReturnType<typeof vi.fn>

beforeEach(() => {
  drawImage = vi.fn()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
  // jsdom has no Element.scrollTo: a scroll jumps at once and fires its event, as a browser does at the end of one.
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
    configurable: true,
    value(this: HTMLElement, options: ScrollToOptions) {
      this.scrollLeft = options.left ?? 0
      this.dispatchEvent(new Event('scroll'))
    },
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo
})

function strip(props: Partial<Parameters<typeof FilmStrip>[0]> = {}) {
  const onCentre = vi.fn()
  const all = {
    frames: reel(40),
    bitmaps: new Map<number, ImageBitmap>(),
    centre: 20,
    onCentre,
    frameWidth: WIDTH,
    frameHeight: HEIGHT,
    ...props,
  }
  const view = render(<FilmStrip {...all} />)
  return { ...view, onCentre, all, list: screen.getByRole('listbox', { name: 'Pellicola dei look' }) }
}

/** The user scrolls the strip: a finger touches it, then the position moves. */
function scrollTo(list: HTMLElement, left: number) {
  fireEvent.pointerDown(list)
  list.scrollLeft = left
  fireEvent.scroll(list)
}

/** The browser moves the strip on its own (snapping, clamping) and reports it: no finger, no key. */
function browserMoves(list: HTMLElement, left: number) {
  list.scrollLeft = left
  fireEvent.scroll(list)
}

const selected = () => screen.getByRole('option', { selected: true })

describe('FilmStrip', () => {
  it('mounts only the frames within 12 of the centre', () => {
    strip()
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(25)
    expect(options[0]).toHaveAccessibleName('Look 8')
    expect(options[24]).toHaveAccessibleName('Look 32')
  })

  it('names the first frame Originale and marks the centre one as selected', () => {
    strip({ centre: 0 })
    expect(screen.getAllByRole('option')[0]).toHaveAccessibleName('Originale')
    expect(screen.getAllByRole('option', { selected: true })).toHaveLength(1)
    expect(screen.getByRole('option', { name: 'Originale' })).toHaveAttribute('aria-selected', 'true')
  })

  it('selects the centre frame and scrolls it to the middle when it mounts', () => {
    const { list } = strip()
    expect(screen.getByRole('option', { name: 'Look 20' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('option', { name: 'Look 21' })).toHaveAttribute('aria-selected', 'false')
    expect(list.scrollLeft).toBe(20 * PITCH)
  })

  it('calls onCentre when the frame nearest the middle changes while scrolling', () => {
    const { list, onCentre } = strip()
    scrollTo(list, 20 * PITCH + 10)
    expect(onCentre).not.toHaveBeenCalled()
    scrollTo(list, 23 * PITCH)
    expect(onCentre).toHaveBeenCalledTimes(1)
    expect(onCentre).toHaveBeenCalledWith(23)
    expect(screen.getByRole('option', { name: 'Look 23' })).toHaveAttribute('aria-selected', 'true')
    // The mounted window follows the centre.
    expect(screen.getAllByRole('option')[0]).toHaveAccessibleName('Look 11')
  })

  it('never reports a frame outside the strip', () => {
    const { list, onCentre } = strip({ centre: 0, frames: reel(3) })
    scrollTo(list, 50 * PITCH)
    expect(onCentre).toHaveBeenCalledWith(2)
    scrollTo(list, -5 * PITCH)
    expect(onCentre).toHaveBeenLastCalledWith(0)
  })

  it('moves one frame with ArrowRight and ArrowLeft', () => {
    const { list, onCentre } = strip()
    fireEvent.keyDown(list, { key: 'ArrowRight' })
    expect(onCentre).toHaveBeenCalledWith(21)
    fireEvent.keyDown(list, { key: 'ArrowLeft' })
    expect(onCentre).toHaveBeenLastCalledWith(20)
  })

  it('does nothing with ArrowLeft on the first frame or ArrowRight on the last', () => {
    const first = strip({ centre: 0 })
    fireEvent.keyDown(first.list, { key: 'ArrowLeft' })
    expect(first.onCentre).not.toHaveBeenCalled()
    first.unmount()
    const last = strip({ centre: 39 })
    fireEvent.keyDown(last.list, { key: 'ArrowRight' })
    expect(last.onCentre).not.toHaveBeenCalled()
  })

  it('scrolls a tapped frame to the middle and reports it', () => {
    const { list, onCentre } = strip()
    fireEvent.click(screen.getByRole('option', { name: 'Look 24' }))
    expect(list.scrollLeft).toBe(24 * PITCH)
    expect(onCentre).toHaveBeenCalledWith(24)
  })

  it('reports a tap on the frame already in the middle', () => {
    const { list, onCentre } = strip()
    fireEvent.click(screen.getByRole('option', { name: 'Look 20' }))
    expect(list.scrollLeft).toBe(20 * PITCH)
    expect(onCentre).toHaveBeenCalledTimes(1)
    expect(onCentre).toHaveBeenCalledWith(20)
  })

  it('marks no frame as selected while dimmed, and still reports a tap on the centre frame', () => {
    const { list, onCentre } = strip({ dimmed: true })
    expect(list).toHaveClass('sala-strip-dimmed')
    expect(screen.queryAllByRole('option', { selected: true })).toHaveLength(0)
    fireEvent.click(screen.getByRole('option', { name: 'Look 20' }))
    expect(onCentre).toHaveBeenCalledWith(20)
  })

  it('is not dimmed by default', () => {
    const { list } = strip()
    expect(list).not.toHaveClass('sala-strip-dimmed')
  })

  it('draws the bitmap of a frame that has one and shows the title of one that has none', () => {
    const mine = bitmap()
    strip({ bitmaps: new Map([[20, mine]]) })
    expect(drawImage).toHaveBeenCalledTimes(1)
    expect(drawImage.mock.calls[0][0]).toBe(mine)
    const drawn = screen.getByRole('option', { name: 'Look 20' })
    expect(drawn).toHaveAttribute('data-rendered', 'true')
    expect(drawn.querySelector('canvas')).not.toBeNull()
    const waiting = screen.getByRole('option', { name: 'Look 21' })
    expect(waiting).toHaveAttribute('data-rendered', 'false')
    expect(waiting.querySelector('canvas')).toBeNull()
    expect(within(waiting).getAllByText('Look 21').length).toBeGreaterThan(0)
  })

  it('draws a bitmap that arrives after the frame was mounted', () => {
    const { rerender, all } = strip()
    expect(drawImage).not.toHaveBeenCalled()
    const late = bitmap()
    rerender(<FilmStrip {...all} bitmaps={new Map([[21, late]])} />)
    expect(drawImage).toHaveBeenCalledTimes(1)
    expect(drawImage.mock.calls[0][0]).toBe(late)
    expect(screen.getByRole('option', { name: 'Look 21' })).toHaveAttribute('data-rendered', 'true')
  })

  it('scrolls to the centre without animation when the frames change', () => {
    const { list, rerender, all } = strip()
    scrollTo(list, 30 * PITCH)
    const scrollToSpy = vi.spyOn(list, 'scrollTo')
    rerender(<FilmStrip {...all} frames={reel(10)} centre={0} />)
    expect(list.scrollLeft).toBe(0)
    expect(scrollToSpy).not.toHaveBeenCalled()
    expect(screen.getByRole('option', { name: 'Originale' })).toHaveAttribute('aria-selected', 'true')
  })

  it('follows a centre set from outside', () => {
    const { list, rerender, all, onCentre } = strip()
    rerender(<FilmStrip {...all} centre={5} />)
    expect(list.scrollLeft).toBe(5 * PITCH)
    expect(screen.getByRole('option', { name: 'Look 5' })).toHaveAttribute('aria-selected', 'true')
    expect(onCentre).not.toHaveBeenCalled()
  })

  it('keeps the centre frame in the middle when only the frame width changes', () => {
    const { list, rerender, all, onCentre } = strip()
    scrollTo(list, 22 * PITCH)
    onCentre.mockClear()
    rerender(<FilmStrip {...all} centre={22} frameWidth={60} />)
    expect(list.scrollLeft).toBe(22 * (60 + 6))
    expect(screen.getByRole('option', { name: 'Look 22' })).toHaveAttribute('aria-selected', 'true')
    // The scroll event the browser fires after the jump finds the same frame in the middle.
    fireEvent.scroll(list)
    expect(onCentre).not.toHaveBeenCalled()
  })

  it('does not fight the scroll when the parent follows onCentre', () => {
    const { list, rerender, all } = strip()
    scrollTo(list, 22 * PITCH)
    rerender(<FilmStrip {...all} centre={22} />)
    expect(list.scrollLeft).toBe(22 * PITCH)
    act(() => scrollTo(list, 23 * PITCH))
    expect(list.scrollLeft).toBe(23 * PITCH)
  })
  // Seen in headless Chromium: resting on frame 46 of a long reel and picking a reel of 37 frames, the strip landed on
  // frame 24 and reported it, because the jump to frame 0 was made while the old frames were still mounted.
  it('opens new frames on the centre and reports nothing, although mandatory snapping moves a position outside the mounted frames', () => {
    const { list, rerender, all, onCentre } = strip({ frames: reel(80), centre: 46 })
    snapToMountedFrames(list, PITCH)
    rerender(<FilmStrip {...all} frames={reel(37)} centre={0} />)
    // The browser reports the jump with a scroll event after the render.
    fireEvent.scroll(list)
    expect(onCentre).not.toHaveBeenCalled()
    expect(list.scrollLeft).toBe(0)
    expect(selected()).toHaveAccessibleName('Originale')
  })

  it('puts back a position the browser moves while new frames settle, reports nothing, and follows the user right after', () => {
    const { list, rerender, all, onCentre } = strip({ frames: reel(80), centre: 46 })
    rerender(<FilmStrip {...all} frames={reel(37)} centre={0} />)
    // The browser re-snaps the position once the frames have changed, to frame 12, and reports it.
    browserMoves(list, 12 * PITCH)
    expect(onCentre).not.toHaveBeenCalled()
    expect(list.scrollLeft).toBe(0)
    expect(selected()).toHaveAccessibleName('Originale')
    // The scroll event of the strip's own correction.
    fireEvent.scroll(list)
    expect(onCentre).not.toHaveBeenCalled()
    scrollTo(list, 3 * PITCH)
    expect(onCentre).toHaveBeenCalledTimes(1)
    expect(onCentre).toHaveBeenLastCalledWith(3)
  })

  it('puts a moved position back only once, and leaves the strip to the browser after that', () => {
    const { list, rerender, all, onCentre } = strip({ frames: reel(80), centre: 46 })
    rerender(<FilmStrip {...all} frames={reel(37)} centre={0} />)
    browserMoves(list, 12 * PITCH)
    expect(list.scrollLeft).toBe(0)
    browserMoves(list, 12 * PITCH)
    expect(list.scrollLeft).toBe(12 * PITCH)
    expect(onCentre).not.toHaveBeenCalled()
  })

  it('follows a user who scrolls before the scroll event of a jump arrives', () => {
    const { list, rerender, all, onCentre } = strip({ frames: reel(80), centre: 46 })
    rerender(<FilmStrip {...all} frames={reel(37)} centre={0} />)
    scrollTo(list, 2 * PITCH)
    expect(onCentre).toHaveBeenLastCalledWith(2)
  })

  it('does not report a position the browser moves after a new frame width', () => {
    const { list, rerender, all, onCentre } = strip()
    scrollTo(list, 22 * PITCH)
    onCentre.mockClear()
    rerender(<FilmStrip {...all} centre={22} frameWidth={60} />)
    browserMoves(list, 21 * (60 + 6))
    expect(onCentre).not.toHaveBeenCalled()
    expect(list.scrollLeft).toBe(22 * (60 + 6))
    expect(selected()).toHaveAccessibleName('Look 22')
  })
})
