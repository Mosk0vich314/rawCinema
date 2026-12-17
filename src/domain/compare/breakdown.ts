// Where a difference sits: the comparison tool's per-pixel CIEDE2000 and L* summarised by tonal band of the
// reference and by area of the frame.

/** Tonal bands by the reference's L*: thirds of the L* range. */
export const TONAL_BANDS = [
  { name: 'shadows', from: 0, to: 100 / 3 },
  { name: 'midtones', from: 100 / 3, to: 200 / 3 },
  { name: 'highlights', from: 200 / 3, to: Infinity },
] as const

export type BandName = (typeof TONAL_BANDS)[number]['name']

export interface PartStats {
  /** Share of the image's pixels in this part, 0 to 1. */
  fraction: number
  /** Mean CIEDE2000; null when the part is empty (also below). */
  mean: number | null
  /** Mean L* of the render minus mean L* of the reference. */
  lightnessDifference: number | null
}

export interface Breakdown {
  bands: Record<BandName, PartStats>
  /**
   * centre: the middle half of the frame in each direction (a quarter of the area); corners: the four blocks of a
   * fifth of the width by a fifth of the height at the corners. Both are whole pixels taken symmetrically (the
   * margins rounded down).
   */
  regions: { centre: PartStats; corners: PartStats }
}

export interface PixelValues {
  deltaE: ArrayLike<number>
  lightness: { render: ArrayLike<number>; reference: ArrayLike<number> }
}

function stats(values: PixelValues, include: (p: number) => boolean, pixels: number): PartStats {
  let n = 0
  let sum = 0
  let lightness = 0
  for (let p = 0; p < pixels; p++) {
    if (!include(p)) continue
    n++
    sum += values.deltaE[p]
    lightness += values.lightness.render[p] - values.lightness.reference[p]
  }
  return { fraction: n / pixels, mean: n ? sum / n : null, lightnessDifference: n ? lightness / n : null }
}

export function breakdown(values: PixelValues, width: number, height: number): Breakdown {
  const pixels = width * height
  if (values.deltaE.length !== pixels) throw new Error(`${values.deltaE.length} values for ${width}x${height} pixels`)
  const reference = values.lightness.reference
  const bands = Object.fromEntries(
    TONAL_BANDS.map((b) => [b.name, stats(values, (p) => reference[p] >= b.from && reference[p] < b.to, pixels)]),
  ) as Record<BandName, PartStats>
  const [qx, qy] = [Math.floor(width / 4), Math.floor(height / 4)]
  const [fx, fy] = [Math.floor(width / 5), Math.floor(height / 5)]
  const inCentre = (p: number) => {
    const x = p % width
    const y = Math.floor(p / width)
    return x >= qx && x < width - qx && y >= qy && y < height - qy
  }
  const inCorner = (p: number) => {
    const x = p % width
    const y = Math.floor(p / width)
    return (x < fx || x >= width - fx) && (y < fy || y >= height - fy)
  }
  return { bands, regions: { centre: stats(values, inCentre, pixels), corners: stats(values, inCorner, pixels) } }
}
