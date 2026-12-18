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

/**
 * Paints the overlay of a dip elapsedMs after its start on a context as large as previous: clears it, then draws
 * previous above the surface, the wet shade and gloss below it, the meniscus and the light line. From DIP_MS on only
 * the wet part is left, fading until DIP_MS + DRY_MS, after which the overlay is empty.
 */
export function paintDip(context: CanvasRenderingContext2D, previous: CanvasImageSource, elapsedMs: number): void {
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
  /** The surface as a path; closed along the row closeAt when given (above the photo or below it). */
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
  const above = -40 * u
  const below = height + 40 * u

  context.clearRect(0, 0, width, height)
  if (rising) {
    context.save()
    trace(above)
    context.clip()
    context.drawImage(previous, 0, 0)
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
    context.globalCompositeOperation = 'screen'
    for (let i = 0; i < 5; i++) {
      // Gloss sliding down the wet part.
      const x = ((i * 0.23 + 0.07) % 1) * width
      const y = level + 14 * u + ((elapsedMs * 0.05 + i * 31) % 120) * u
      const gloss = context.createRadialGradient(x, y, 0, x, y, 90 * u)
      gloss.addColorStop(0, `rgba(255, 246, 225, ${0.2 * wet * (1 - (y - level) / depth)})`)
      gloss.addColorStop(1, 'rgba(255, 246, 225, 0)')
      context.fillStyle = gloss
      context.fillRect(x - 90 * u, y - 26 * u, 180 * u, 52 * u)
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
}
