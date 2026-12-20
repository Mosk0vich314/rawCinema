import { act, renderHook } from '@testing-library/react'
import { layoutFrame, NEUTRAL_FRAME } from '../../domain/frame/frame'
import { FRAME_KEY, readStoredFrame, useFrame } from './useFrame'

/** A half-size preview of a 6240x4168 sensor with a 4:3 camera framing (synthetic numbers, not from a photo). */
const preview = { width: 3120, height: 2084, crop: { left: 184, top: 10, width: 2752, height: 2064 }, scale: 2 }

const neutralFields = {
  format: NEUTRAL_FRAME.format,
  bars: NEUTRAL_FRAME.bars,
  caption: NEUTRAL_FRAME.caption,
  size: NEUTRAL_FRAME.size,
}

beforeEach(() => {
  localStorage.clear()
})

describe('readStoredFrame', () => {
  it('gives the neutral fields when nothing is stored', () => {
    expect(readStoredFrame()).toEqual(neutralFields)
  })

  it('reads a valid stored choice', () => {
    localStorage.setItem(FRAME_KEY, JSON.stringify({ format: '2.39:1', bars: true, caption: true, size: 3840 }))
    expect(readStoredFrame()).toEqual({ format: '2.39:1', bars: true, caption: true, size: 3840 })
  })

  it('falls back field by field for unknown or mistyped values', () => {
    localStorage.setItem(FRAME_KEY, JSON.stringify({ format: '3:2', bars: true, caption: true, size: 2048 }))
    expect(readStoredFrame()).toEqual({ ...neutralFields, bars: true, caption: true, size: 2048 })
    localStorage.setItem(FRAME_KEY, JSON.stringify({ format: '1:1', bars: true, caption: false, size: 1234 }))
    expect(readStoredFrame()).toEqual({ ...neutralFields, format: '1:1', bars: true })
    localStorage.setItem(FRAME_KEY, JSON.stringify({ format: '4:5', bars: 'true', caption: true, size: 'full' }))
    expect(readStoredFrame()).toEqual({ ...neutralFields, format: '4:5', caption: true })
  })

  it('gives the neutral fields for broken JSON or a value that is not an object', () => {
    localStorage.setItem(FRAME_KEY, '{format: "2.39:1"')
    expect(readStoredFrame()).toEqual(neutralFields)
    localStorage.setItem(FRAME_KEY, 'null')
    expect(readStoredFrame()).toEqual(neutralFields)
    localStorage.setItem(FRAME_KEY, '[1, 2]')
    expect(readStoredFrame()).toEqual(neutralFields)
  })
})

describe('useFrame', () => {
  const hook = (image: Parameters<typeof useFrame>[0] = preview, hasCaption = true, photoKey: unknown = 'a') =>
    renderHook((p: { image: typeof image; hasCaption: boolean; photoKey: unknown }) =>
      useFrame(p.image, p.hasCaption, p.photoKey), { initialProps: { image, hasCaption, photoKey } })

  it('starts on the neutral choice: nothing cut, the framing at full size, every size possible', () => {
    const { result } = hook()
    expect(result.current.choice).toEqual(NEUTRAL_FRAME)
    expect(result.current.cutAxis).toBeNull()
    expect(result.current.source).toEqual(preview.crop)
    expect(result.current.fileSize).toEqual({ width: 5504, height: 4128 })
    expect(result.current.hasMoreSensor).toBe(true)
    expect(result.current.disabledSizes).toEqual([])
  })

  it('starts on the stored choice', () => {
    localStorage.setItem(FRAME_KEY, JSON.stringify({ format: '1:1', bars: true, caption: false, size: 2048 }))
    const { result } = hook()
    expect(result.current.choice).toEqual({ ...NEUTRAL_FRAME, format: '1:1', bars: true, size: 2048 })
  })

  it('has no layout and no file size without a preview', () => {
    const { result } = hook(null)
    expect(result.current.source).toBeNull()
    expect(result.current.stage).toBeNull()
    expect(result.current.fileSize).toBeNull()
    expect(result.current.cutAxis).toBeNull()
    expect(result.current.hasMoreSensor).toBe(false)
    expect(result.current.disabledSizes).toEqual([])
  })

  it('cuts 2.39:1 along y and estimates the file from the preview scaled up', () => {
    const { result } = hook()
    act(() => result.current.set({ format: '2.39:1' }))
    expect(result.current.cutAxis).toBe('y')
    expect(result.current.source?.width).toBe(2752)
    expect(result.current.fileSize?.width).toBe(5504)
    expect(Math.abs(result.current.fileSize!.height - 2303)).toBeLessThanOrEqual(2)
  })

  it('cuts 1:1 along x', () => {
    const { result } = hook()
    act(() => result.current.set({ format: '1:1' }))
    expect(result.current.cutAxis).toBe('x')
  })

  it('reduces the file to the chosen size', () => {
    const { result } = hook()
    act(() => result.current.set({ format: '2.39:1', bars: true, size: 3840 }))
    expect(result.current.fileSize).toEqual({ width: 3840, height: 2880 })
  })

  it('computes a developed photo on its full size with the crop scaled', () => {
    const developed = {
      width: 2000,
      height: 1500,
      crop: { left: 0, top: 0, width: 2000, height: 1500 },
      full: { width: 6000, height: 4500 },
      scale: 3,
    }
    const { result } = hook(developed)
    expect(result.current.fileSize).toEqual({ width: 6000, height: 4500 })
    expect(result.current.hasMoreSensor).toBe(false)
  })

  it('disables the sizes that would not reduce the file', () => {
    const small = { width: 1000, height: 800, crop: { left: 0, top: 0, width: 1000, height: 800 }, scale: 1 }
    const { result } = hook(small)
    expect(result.current.disabledSizes).toEqual([3840, 2048])
    const middle = { width: 3000, height: 2000, crop: { left: 0, top: 0, width: 3000, height: 2000 }, scale: 1 }
    const { result: second } = hook(middle)
    expect(second.current.disabledSizes).toEqual([3840])
  })

  it('puts the cut back in the centre for a new format', () => {
    const { result } = hook()
    act(() => result.current.set({ format: '2.39:1' }))
    act(() => result.current.set({ offset: 0.5 }))
    expect(result.current.choice.offset).toBe(0.5)
    act(() => result.current.set({ bars: true }))
    expect(result.current.choice.offset).toBe(0.5)
    act(() => result.current.set({ format: '1.85:1' }))
    expect(result.current.choice.offset).toBe(0)
  })

  it('puts the cut back in the centre and turns "Tutto il sensore" off for a new photo', () => {
    const view = hook()
    act(() => view.result.current.set({ format: '2.39:1', fullSensor: true }))
    act(() => view.result.current.set({ offset: -0.4 }))
    view.rerender({ image: preview, hasCaption: true, photoKey: 'a' })
    expect(view.result.current.choice).toMatchObject({ offset: -0.4, fullSensor: true })
    view.rerender({ image: preview, hasCaption: true, photoKey: 'b' })
    expect(view.result.current.choice).toMatchObject({ format: '2.39:1', offset: 0, fullSensor: false })
  })

  it('lays the stage out on the export image, where pixel floors fall as in the file, and draws the preview\'s area', () => {
    // A small preview: the caption's added band is at its 24 px floor on the preview, not in the file twice as large.
    const small = { width: 400, height: 300, crop: { left: 0, top: 0, width: 400, height: 300 }, scale: 2 }
    const choice = { ...NEUTRAL_FRAME, format: '2.39:1' as const, caption: true }
    localStorage.setItem(FRAME_KEY, JSON.stringify({ format: '2.39:1', bars: false, caption: true, size: 'full' }))
    const { result } = hook(small)
    const onPreview = layoutFrame(small, choice, true)
    const inFile = layoutFrame({ width: 800, height: 600, crop: { left: 0, top: 0, width: 800, height: 600 } }, choice, true)
    expect(result.current.stage).toEqual(inFile)
    expect(result.current.fileSize).toEqual(inFile.canvas)
    expect(result.current.source).toEqual(onPreview.source)
    const ratio = ({ width, height }: { width: number; height: number }) => width / height
    expect(Math.abs(ratio(onPreview.canvas) - ratio(inFile.canvas))).toBeGreaterThan(0.05)
  })

  it('writes the device\'s choice only when a remembered field changes, not for a move of the cut', () => {
    const { result } = hook()
    const write = vi.spyOn(Storage.prototype, 'setItem')
    act(() => result.current.set({ format: '2.39:1' }))
    expect(write).toHaveBeenCalledTimes(1)
    act(() => result.current.set({ offset: 0.3 }))
    act(() => result.current.set({ fullSensor: true }))
    act(() => result.current.set({ format: '2.39:1' }))
    act(() => result.current.drag(0, 10, { width: 360, height: 151 }))
    expect(write).toHaveBeenCalledTimes(1)
    act(() => result.current.set({ size: 2048 }))
    expect(write).toHaveBeenCalledTimes(2)
    write.mockRestore()
  })

  it('stores format, bars, caption and size, never the offset or "Tutto il sensore"', () => {
    const { result } = hook()
    act(() => result.current.set({ format: '2.39:1', bars: true, caption: true, size: 2048, fullSensor: true }))
    act(() => result.current.set({ offset: 0.3 }))
    expect(JSON.parse(localStorage.getItem(FRAME_KEY)!)).toEqual({
      format: '2.39:1',
      bars: true,
      caption: true,
      size: 2048,
    })
  })

  it('keeps the stored caption choice when there is no caption to show', () => {
    const { result } = hook(preview, false)
    act(() => result.current.set({ caption: true }))
    expect(result.current.choice.caption).toBe(true)
    expect(result.current.stage?.caption).toBeNull()
  })

  it('moves the cut with a drag along the cut axis, the picture following the finger', () => {
    const { result } = hook()
    act(() => result.current.set({ format: '2.39:1' }))
    const size = { width: 360, height: 151 }
    // The kept share of the framing's height.
    const kept = result.current.source!.height / preview.crop.height
    act(() => result.current.drag(0, size.height / 10, size))
    expect(result.current.choice.offset).toBeCloseTo(-((2 * kept) / (1 - kept)) / 10, 9)
    act(() => result.current.drag(0, -size.height / 10, size))
    expect(result.current.choice.offset).toBeCloseTo(0, 9)
    act(() => result.current.drag(0, size.height, size))
    expect(result.current.choice.offset).toBe(-1)
    act(() => result.current.drag(0, -3 * size.height, size))
    expect(result.current.choice.offset).toBe(1)
  })

  it('ignores movement across the cut axis, and every drag when nothing is cut', () => {
    const { result } = hook()
    const size = { width: 360, height: 270 }
    act(() => result.current.drag(40, 40, size))
    expect(result.current.choice.offset).toBe(0)
    act(() => result.current.set({ format: '2.39:1' }))
    act(() => result.current.drag(40, 0, size))
    expect(result.current.choice.offset).toBe(0)
  })

  it('adds up drags that arrive before a render', () => {
    const { result } = hook()
    act(() => result.current.set({ format: '2.39:1' }))
    const size = { width: 360, height: 151 }
    const once = (() => {
      const { result: other } = hook()
      act(() => other.current.set({ format: '2.39:1' }))
      act(() => other.current.drag(0, 5, size))
      return other.current.choice.offset
    })()
    act(() => {
      result.current.drag(0, 5, size)
      result.current.drag(0, 5, size)
    })
    expect(result.current.choice.offset).toBeCloseTo(2 * once, 9)
  })
})
