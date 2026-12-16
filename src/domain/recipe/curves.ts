// Tone curves as lookup tables: Adobe's point curves (natural cubic spline, as dng_spline_solver) and the parametric
// curve (an approximation: Adobe does not publish its formula).

import { PARAMETRIC_REGION_STRENGTH } from '../../engine/tuning'
import type { CurvePoints } from '../crs/parseXmp'

const DEFAULT_SIZE = 256

function identityLut(size: number): Float32Array {
  return Float32Array.from({ length: size }, (_, i) => i / (size - 1))
}

/**
 * The point curve sampled at size evenly spaced inputs from 0 to 1: a natural cubic spline (second derivative zero at
 * the end points, as the DNG SDK's dng_spline_solver) through the 0..255 points, constant beyond the first and last
 * point, clamped to 0..1. Identity when points is undefined.
 */
export function pointCurveLut(points: CurvePoints | undefined, size = DEFAULT_SIZE): Float32Array {
  if (!points || points.length === 0) return identityLut(size)
  // Sorted by input, one point per input (the last one wins).
  const byX = new Map<number, number>()
  for (const [x, y] of points) byX.set(x / 255, y / 255)
  const xs = [...byX.keys()].sort((a, b) => a - b)
  const ys = xs.map((x) => byX.get(x)!)
  const second = splineSecondDerivatives(xs, ys)

  const lut = new Float32Array(size)
  let segment = 0
  for (let i = 0; i < size; i++) {
    const x = i / (size - 1)
    let y: number
    if (x <= xs[0]) y = ys[0]
    else if (x >= xs[xs.length - 1]) y = ys[ys.length - 1]
    else {
      while (x > xs[segment + 1]) segment++
      const h = xs[segment + 1] - xs[segment]
      const a = (xs[segment + 1] - x) / h
      const b = 1 - a
      y = a * ys[segment] + b * ys[segment + 1] + (((a * a * a - a) * second[segment] + (b * b * b - b) * second[segment + 1]) * h * h) / 6
    }
    lut[i] = Math.min(1, Math.max(0, y))
  }
  return lut
}

/** Second derivatives of the natural cubic spline through the points (tridiagonal system, zero at both ends). */
function splineSecondDerivatives(xs: number[], ys: number[]): number[] {
  const n = xs.length
  const m = new Array<number>(n).fill(0)
  if (n < 3) return m
  const diagonal = new Array<number>(n).fill(0)
  const rhs = new Array<number>(n).fill(0)
  for (let i = 1; i < n - 1; i++) {
    const h0 = xs[i] - xs[i - 1]
    const h1 = xs[i + 1] - xs[i]
    diagonal[i] = 2 * (h0 + h1)
    rhs[i] = 6 * ((ys[i + 1] - ys[i]) / h1 - (ys[i] - ys[i - 1]) / h0)
  }
  // Forward elimination and back substitution (Thomas algorithm); the off-diagonal terms are the interval widths.
  for (let i = 2; i < n - 1; i++) {
    const factor = (xs[i] - xs[i - 1]) / diagonal[i - 1]
    diagonal[i] -= factor * (xs[i] - xs[i - 1])
    rhs[i] -= factor * rhs[i - 1]
  }
  for (let i = n - 2; i >= 1; i--) m[i] = (rhs[i] - (xs[i + 1] - xs[i]) * m[i + 1]) / diagonal[i]
  return m
}

/**
 * The parametric curve: four regions split at shadowSplit, midtoneSplit and highlightSplit (0..100), each raised or
 * lowered by its value (-100..100) with a sin² bump that is zero, and flat, at the region's ends. A bump's height is
 * PARAMETRIC_REGION_STRENGTH times the region's width at ±100; below 1/π that keeps the curve monotone. Zero values,
 * or empty regions, give the identity.
 */
export function parametricCurveLut(
  v: { shadows: number; darks: number; lights: number; highlights: number; shadowSplit: number; midtoneSplit: number; highlightSplit: number },
  size = DEFAULT_SIZE,
): Float32Array {
  const s1 = Math.min(1, Math.max(0, v.shadowSplit / 100))
  const s2 = Math.min(1, Math.max(s1, v.midtoneSplit / 100))
  const s3 = Math.min(1, Math.max(s2, v.highlightSplit / 100))
  const regions = [
    { from: 0, to: s1, amount: v.shadows / 100 },
    { from: s1, to: s2, amount: v.darks / 100 },
    { from: s2, to: s3, amount: v.lights / 100 },
    { from: s3, to: 1, amount: v.highlights / 100 },
  ].filter((r) => r.amount !== 0 && r.to > r.from)

  const lut = identityLut(size)
  for (let i = 0; i < size; i++) {
    const x = i / (size - 1)
    const region = regions.find((r) => x > r.from && x < r.to)
    if (!region) continue
    const width = region.to - region.from
    const bump = Math.sin((Math.PI * (x - region.from)) / width) ** 2
    lut[i] = Math.min(1, Math.max(0, x + PARAMETRIC_REGION_STRENGTH * region.amount * width * bump))
  }
  return lut
}
