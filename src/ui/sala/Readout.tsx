// The timing readout of the strip: what the user reads off the phone and reports.

import type { StripTimings } from '../../engine/thumb/stripRenderer'
import './sala.css'

const ms = (value: number | null): string => (value === null ? 'in corso' : `${Math.round(value)} ms`)

/** Lines of text: "Riduzione: 85 ms" (once reduceMs is known), "Primo fotogramma: 123 ms", "Fotogrammi visibili: 456 ms",
 *  "Bobina intera: 7890 ms", "Fotogrammi: 37 da 336 x 252", "Grafica interrotta: 0 volte"; a strip time not reached yet
 *  reads "in corso". reduceMs: the time taken to reduce the open photo to frame size, null until known. */
export function Readout({ timings, reduceMs = null }: { timings: StripTimings; reduceMs?: number | null }) {
  const lines = [
    ...(reduceMs === null ? [] : [`Riduzione: ${Math.round(reduceMs)} ms`]),
    `Primo fotogramma: ${ms(timings.firstFrameMs)}`,
    `Fotogrammi visibili: ${ms(timings.visibleMs)}`,
    `Bobina intera: ${ms(timings.reelMs)}`,
    `Fotogrammi: ${timings.frames} da ${timings.frameWidth} x ${timings.frameHeight}`,
    `Grafica interrotta: ${timings.contextLosses} ${timings.contextLosses === 1 ? 'volta' : 'volte'}`,
  ]
  return (
    <div className="sala-readout" aria-label="Misure della pellicola">
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  )
}
