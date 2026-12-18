/** Most frames kept rendered at once (provisional, see Task 11 of the Stage 2 plan). */
export const FRAME_CAP = 120

export interface FrameQueue {
  /** A new reel of count frames, none rendered. */
  reset(count: number, centre: number): void
  setCentre(index: number): void
  /** The frame to render now: the unrendered one nearest the centre (ties: the higher index first), or null when all
   *  are rendered, or when the cap is full and every unrendered frame is farther from the centre than every kept one
   *  (or as far as the farthest kept one: rendering it would only swap one frame for another). */
  next(): number | null
  /** Marks index rendered; returns the kept frames dropped to respect the cap (farthest from the centre first). */
  rendered(index: number): number[]
  isRendered(index: number): boolean
}

export function createFrameQueue(cap: number = FRAME_CAP): FrameQueue {
  let count = 0
  let centre = 0
  const kept = new Set<number>()

  const clamp = (index: number): number => Math.min(Math.max(index, 0), Math.max(count - 1, 0))

  return {
    reset(newCount, newCentre) {
      count = Math.max(0, Math.floor(newCount))
      kept.clear()
      centre = clamp(newCentre)
    },

    setCentre(index) {
      centre = clamp(index)
    },

    next() {
      // Walk outwards from the centre: at each distance the higher index comes before the lower one.
      let found: number | null = null
      let distance = 0
      for (; distance < count && found === null; distance++) {
        for (const i of [centre + distance, centre - distance]) {
          if (i >= 0 && i < count && !kept.has(i)) {
            found = i
            break
          }
        }
      }
      if (found === null) return null
      if (kept.size >= cap) {
        let farthest = 0
        for (const k of kept) farthest = Math.max(farthest, Math.abs(k - centre))
        if (Math.abs(found - centre) >= farthest) return null
      }
      return found
    },

    rendered(index) {
      if (!Number.isInteger(index) || index < 0 || index >= count || kept.has(index)) return []
      kept.add(index)
      const dropped: number[] = []
      while (kept.size > cap) {
        let victim = -1
        let victimDistance = -1
        for (const k of kept) {
          const distance = Math.abs(k - centre)
          // The farthest goes; on a tie the lower index, since the higher one is rendered first.
          if (distance > victimDistance || (distance === victimDistance && k < victim)) {
            victim = k
            victimDistance = distance
          }
        }
        kept.delete(victim)
        dropped.push(victim)
      }
      return dropped
    },

    isRendered(index) {
      return kept.has(index)
    },
  }
}
