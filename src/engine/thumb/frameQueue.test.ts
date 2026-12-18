import { describe, expect, it } from 'vitest'
import { createFrameQueue, FRAME_CAP } from './frameQueue'

/** Renders frames one at a time as the strip renderer would, until next() gives null. */
function drain(q: ReturnType<typeof createFrameQueue>): number[] {
  const order: number[] = []
  for (let i = q.next(); i !== null; i = q.next()) {
    order.push(i)
    q.rendered(i)
  }
  return order
}

describe('frame queue', () => {
  it('has a provisional cap of 120 kept frames', () => {
    expect(FRAME_CAP).toBe(120)
  })

  it('renders outwards from the centre, higher index first on ties', () => {
    const q = createFrameQueue()
    q.reset(10, 5)
    expect(drain(q)).toEqual([5, 6, 4, 7, 3, 8, 2, 9, 1, 0])
    expect(q.next()).toBeNull()
  })

  it('follows a new centre, skipping frames already rendered', () => {
    const q = createFrameQueue()
    q.reset(10, 5)
    q.rendered(q.next()!)
    q.rendered(q.next()!)
    q.setCentre(0)
    const next: number[] = []
    for (let i = 0; i < 3; i++) {
      const n = q.next()!
      next.push(n)
      q.rendered(n)
    }
    expect(next).toEqual([0, 1, 2])
  })

  it('reports which frames are rendered', () => {
    const q = createFrameQueue()
    q.reset(4, 0)
    expect(q.isRendered(0)).toBe(false)
    q.rendered(0)
    expect(q.isRendered(0)).toBe(true)
    expect(q.isRendered(1)).toBe(false)
    expect(q.isRendered(-1)).toBe(false)
    expect(q.isRendered(99)).toBe(false)
  })

  it('does not thrash when the cap is full and the rest is farther away', () => {
    const q = createFrameQueue(3)
    q.reset(10, 0)
    for (const i of [0, 1, 2]) {
      expect(q.next()).toBe(i)
      expect(q.rendered(i)).toEqual([])
    }
    expect(q.next()).toBeNull()
  })

  it('does not thrash on a frame as far from the centre as the farthest kept one', () => {
    const q = createFrameQueue(2)
    q.reset(10, 4)
    q.rendered(4)
    q.rendered(5)
    // Frame 3 is as far from the centre (1) as the kept frame 5: rendering it would only swap one for the other.
    expect(q.next()).toBeNull()
  })

  it('drops the farthest kept frame when the centre moves on', () => {
    const q = createFrameQueue(3)
    q.reset(10, 0)
    for (const i of [0, 1, 2]) q.rendered(i)
    q.setCentre(4)
    expect(q.next()).toBe(4)
    expect(q.rendered(4)).toEqual([0])
    expect(q.isRendered(0)).toBe(false)
    expect(q.isRendered(4)).toBe(true)
    expect(q.next()).toBe(5)
  })

  it('forgets everything on reset', () => {
    const q = createFrameQueue()
    q.reset(5, 2)
    drain(q)
    q.reset(5, 2)
    expect(q.isRendered(2)).toBe(false)
    expect(q.next()).toBe(2)
  })

  it('has nothing to render for an empty reel', () => {
    const q = createFrameQueue()
    q.reset(0, 0)
    expect(q.next()).toBeNull()
    expect(q.rendered(0)).toEqual([])
  })

  it('clamps a centre outside the range', () => {
    const q = createFrameQueue()
    q.reset(5, 99)
    expect(q.next()).toBe(4)
    q.reset(5, -3)
    expect(q.next()).toBe(0)
    q.setCentre(42)
    expect(q.next()).toBe(4)
    q.setCentre(-1)
    expect(q.next()).toBe(0)
  })

  it('ignores a frame that is out of range or already rendered', () => {
    const q = createFrameQueue(2)
    q.reset(3, 0)
    q.rendered(0)
    expect(q.rendered(0)).toEqual([])
    expect(q.rendered(7)).toEqual([])
    expect(q.isRendered(7)).toBe(false)
  })
})
