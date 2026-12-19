// Curve: the look's own master curve drawn as it is (the point curve with the parametric curve composed in) and the
// four parametric sliders. The drawing is not interactive. The film profile's curve is not part of it.

import { controlsOf } from '../../domain/banco/controls'
import type { Draft } from '../../domain/banco/draft'
import type { Look } from '../../domain/look/look'
import { masterCurveLut } from '../../domain/recipe/layer'
import { SliderList } from './SliderList'

interface Props {
  draft: Draft
  base: Look | null
  onDraft(next: Draft): void
}

const SIZE = 256

/** The curve as a path over the 0..255 square, input to the right and output up (the y axis of SVG points down). */
function curvePath(lut: Float32Array): string {
  const last = lut.length - 1
  return Array.from(lut, (v, i) => {
    const x = (i / last) * (SIZE - 1)
    const y = (SIZE - 1) * (1 - v)
    return `${i === 0 ? 'M' : 'L'}${Number(x.toFixed(2))} ${Number(y.toFixed(2))}`
  }).join('')
}

export function CurvePanel({ draft, base, onDraft }: Props) {
  const path = curvePath(masterCurveLut(draft.settings))
  return (
    <>
      <svg className="banco-curve" viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label="Curva del look">
        <g className="banco-curve-grid">
          {[64, 128, 192].map((p) => (
            <g key={p}>
              <line x1={p} y1="0" x2={p} y2={SIZE} />
              <line x1="0" y1={p} x2={SIZE} y2={p} />
            </g>
          ))}
          <line className="banco-curve-diagonal" x1="0" y1={SIZE - 1} x2={SIZE - 1} y2="0" />
        </g>
        <path className="banco-curve-line" d={path} />
      </svg>
      <SliderList groups={controlsOf('curve')} draft={draft} base={base} onDraft={onDraft} />
    </>
  )
}
