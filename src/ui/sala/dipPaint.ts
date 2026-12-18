// What the dip looks like: the previous picture held above a rippling liquid surface that rises over the photo, a bright
// meniscus under the surface, and the part that has just come out of the bath darker and glossy until it dries.

/** Time the surface takes to cross the photo, in ms. */
export const DIP_MS = 800
/** Time the wet part takes to dry once the surface has left the photo, in ms. */
export const DRY_MS = 500

/** The widths below are in units of 1/680 of the picture's width. */
const UNIT = 680

/** cubic-bezier(0.3, 0.1, 0.2, 1) at time t (0 to 1), solved by bisection. */
export function dipEase(t: number): number {
  const bezier = (a: number, b: number, s: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3
  let lo = 0
  let hi = 1
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (bezier(0.3, 0.2, mid) < t) lo = mid
    else hi = mid
  }
  return bezier(0.1, 1, (lo + hi) / 2)
}

/** The widest overlay painted, in pixels: the surface moves fast, and a larger canvas costs frames on the phone. */
export const OVERLAY_MAX_WIDTH = 1280

let glossSprite: { u: number; canvas: HTMLCanvasElement } | null = null

/** One soft highlight, drawn once per size and stamped with a changing opacity. */
function gloss(u: number): HTMLCanvasElement | null {
  if (glossSprite?.u === u) return glossSprite.canvas
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(180 * u))
  canvas.height = Math.max(1, Math.round(52 * u))
  const context = canvas.getContext('2d')
  if (!context) return null
  // A round gradient flattened into an ellipse that fades out inside the sprite, so no straight edge shows.
  context.translate(90 * u, 26 * u)
  context.scale(1, 26 / 90)
  const gradient = context.createRadialGradient(0, 0, 0, 0, 0, 90 * u)
  gradient.addColorStop(0, 'rgba(255, 246, 225, 1)')
  gradient.addColorStop(1, 'rgba(255, 246, 225, 0)')
  context.fillStyle = gradient
  context.fillRect(-90 * u, -90 * u, 180 * u, 180 * u)
  glossSprite = { u, canvas }
  return canvas
}

/**
 * Paints the overlay of a dip elapsedMs after its start; the overlay may be smaller than previous, with the same
 * proportions. It holds only what moves: the strip of previous cut by the rippling surface, the wet shade and gloss
 * below the surface, the meniscus and the light line. Returns the fraction of the height (from the top) down to which
 * previous is whole: the caller shows its own copy of previous clipped there, so the large picture is never redrawn.
 * From DIP_MS on the result is 0 and only the wet part is left, fading until DIP_MS + DRY_MS.
 */
export function paintDip(context: CanvasRenderingContext2D, previous: HTMLCanvasElement, elapsedMs: number): number {
  const { width, height } = context.canvas
  const u = width / UNIT
  const progress = Math.min(1, Math.max(0, elapsedMs / DIP_MS))
  const dried = Math.min(1, Math.max(0, (elapsedMs - DIP_MS) / DRY_MS))
  const rising = progress < 1
  const level = rising ? height * (1 - dipEase(progress)) : -20 * u
  const amplitude = (9 * Math.sin(Math.PI * progress) ** 0.6 + 1.5) * u
  const surface = (x: number): number =>
    level +
    amplitude *
      (Math.sin((x / u) * 0.018 + elapsedMs * 0.007) * 0.6 + Math.sin((x / u) * 0.041 - elapsedMs * 0.011) * 0.4)
  /** The surface as a path; closed along the row closeAt when given (above the surface or below the photo). */
  const trace = (closeAt?: number): void => {
    context.beginPath()
    const step = Math.max(1, 8 * u)
    for (let x = 0; x < width + step; x += step) {
      if (x === 0) context.moveTo(x, surface(x))
      else context.lineTo(x, surface(x))
    }
    if (closeAt !== undefined) {
      context.lineTo(width + step, closeAt)
      context.lineTo(0, closeAt)
      context.closePath()
    }
  }
  const below = height + 40 * u
  // previous is whole above the highest point the surface can reach.
  const cut = rising ? Math.min(height, Math.max(0, Math.floor(level - amplitude - 1))) : 0

  context.clearRect(0, 0, width, height)
  if (rising && cut < height) {
    // The strip between the straight cut and the surface, two rows over the cut so that no seam shows.
    const top = Math.max(0, cut - 2)
    const bottom = Math.min(height, Math.ceil(level + amplitude + 1))
    const scale = previous.height / height
    context.save()
    trace(top)
    context.clip()
    context.drawImage(previous, 0, top * scale, previous.width, (bottom - top) * scale, 0, top, width, bottom - top)
    context.restore()
  }
  if (dried < 1) {
    const wet = 1 - dried
    const depth = 150 * u
    context.save()
    trace(below)
    context.clip()
    const shade = context.createLinearGradient(0, level, 0, level + depth)
    shade.addColorStop(0, `rgba(10, 6, 0, ${0.32 * wet})`)
    shade.addColorStop(1, 'rgba(10, 6, 0, 0)')
    context.fillStyle = shade
    context.fillRect(0, level - 20 * u, width, depth + 40 * u)
    const sprite = gloss(u)
    if (sprite) {
      for (let i = 0; i < 5; i++) {
        // Gloss sliding down the wet part.
        const x = ((i * 0.23 + 0.07) % 1) * width
        const y = level + 14 * u + ((elapsedMs * 0.05 + i * 31) % 120) * u
        context.globalAlpha = Math.max(0, 0.2 * wet * (1 - (y - level) / depth))
        context.drawImage(sprite, x - 90 * u, y - 26 * u)
      }
      context.globalAlpha = 1
    }
    context.restore()
  }
  if (rising) {
    context.save()
    trace(below)
    context.clip()
    const meniscus = context.createLinearGradient(0, level - 10 * u, 0, level + 26 * u)
    meniscus.addColorStop(0, 'rgba(255, 244, 215, 0.55)')
    meniscus.addColorStop(1, 'rgba(255, 244, 215, 0)')
    context.fillStyle = meniscus
    context.fillRect(0, level - 12 * u, width, 40 * u)
    context.restore()
    trace()
    context.lineWidth = 3 * u
    context.strokeStyle = 'rgba(255, 240, 205, 0.9)'
    context.stroke()
  }
  return cut / height
}
