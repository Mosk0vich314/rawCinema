// CPU side of the finish pass: the grain and vignette uniforms of a recipe. Grain and vignette are single effects on the
// finished image: when several layers set one, the last layer with a non-zero amount supplies all of its values. The
// formulas are approximations of Lightroom's (Adobe does not publish them); their strengths live in tuning.ts.

import type { LayerParams } from '../../domain/recipe/layer'
import {
  GRAIN_CELL_MIN,
  GRAIN_CELL_RANGE,
  GRAIN_REFERENCE_LONG_EDGE,
  GRAIN_ROUGHNESS_OCTAVE,
  GRAIN_STRENGTH,
  VIGNETTE_FEATHER_WIDTH,
  VIGNETTE_MIDPOINT_MIN,
  VIGNETTE_MIDPOINT_RANGE,
  VIGNETTE_SQUARE_EXPONENT,
  VIGNETTE_STOPS,
} from '../tuning'

export interface FinishUniforms {
  /** Exposure change at full falloff; 0 when no layer sets a vignette. */
  vignetteStops: number
  /** Inner and outer radius of the falloff (crop half size = 1, corner = sqrt 2), superellipse exponent, blend 0..1
   *  from the crop's ellipse towards a circle. */
  vignetteShape: [number, number, number, number]
  /** Encoded deviation at full midtone weight; 0 when no layer sets grain. */
  grainAmount: number
  /** Grain cell size in image pixels. */
  grainCell: number
  grainRoughness: number
}

/** Uniform values for an image whose long edge is longEdge pixels. */
export function finishUniforms(layers: readonly LayerParams[], longEdge: number): FinishUniforms {
  const vignette = lastWith(layers, (l) => l.vignette.amount !== 0)?.vignette
  const grain = lastWith(layers, (l) => l.grain.amount !== 0)?.grain
  const middle = VIGNETTE_MIDPOINT_MIN + (vignette?.midpoint ?? 0.5) * VIGNETTE_MIDPOINT_RANGE
  const halfWidth = Math.max(1e-3, (vignette?.feather ?? 0.5) * VIGNETTE_FEATHER_WIDTH) / 2
  const roundness = vignette?.roundness ?? 0
  return {
    vignetteStops: VIGNETTE_STOPS * (vignette?.amount ?? 0),
    vignetteShape: [
      middle - halfWidth,
      middle + halfWidth,
      roundness < 0 ? 2 * (VIGNETTE_SQUARE_EXPONENT / 2) ** -roundness : 2,
      Math.max(0, roundness),
    ],
    grainAmount: GRAIN_STRENGTH * (grain?.amount ?? 0),
    grainCell: ((GRAIN_CELL_MIN + (grain?.size ?? 0.25) * GRAIN_CELL_RANGE) * longEdge) / GRAIN_REFERENCE_LONG_EDGE,
    grainRoughness: GRAIN_ROUGHNESS_OCTAVE * (grain?.roughness ?? 0.5),
  }
}

function lastWith<T>(items: readonly T[], test: (item: T) => boolean): T | undefined {
  for (let i = items.length - 1; i >= 0; i--) if (test(items[i])) return items[i]
  return undefined
}
