// Viraggio: four zones chosen like the bands (shadows, midtones, highlights, global), each with hue, saturation and
// luminance, then the two controls the zones share. The hue track is the whole hue wheel; saturation and luminance are
// drawn in the hue the chosen zone has now.

import { useState } from 'react'
import { GRADE_SHARED, GRADE_ZONES, gradeControls, type Control } from '../../domain/banco/controls'
import type { Draft } from '../../domain/banco/draft'
import type { Look } from '../../domain/look/look'
import { RadioRow } from './RadioRow'
import { SliderList } from './SliderList'

interface Props {
  draft: Draft
  base: Look | null
  onDraft(next: Draft): void
}

export function GradePanel({ draft, base, onDraft }: Props) {
  const [zoneId, setZoneId] = useState(GRADE_ZONES[0].id)
  const zone = GRADE_ZONES.find((z) => z.id === zoneId) ?? GRADE_ZONES[0]
  // The luminance track of the catalogue is plain black to white; here it takes the hue of the zone.
  const controls: Control[] = gradeControls(zone.id).map((c, i) => (i === 2 ? { ...c, track: 'bandLuminance' } : c))
  const hue = draft.settings.values[controls[0].key] ?? controls[0].neutral

  return (
    <>
      <RadioRow
        label="Zone del viraggio"
        kind="text"
        value={zone.id}
        items={GRADE_ZONES.map((z) => ({ id: z.id, label: z.label }))}
        onChange={(id) => setZoneId(id as typeof zoneId)}
      />
      <SliderList
        groups={[{ group: zone.label, controls }]}
        draft={draft}
        base={base}
        accent={`hsl(${hue} 80% 55%)`}
        onDraft={onDraft}
      />
      <SliderList groups={[{ group: null, controls: GRADE_SHARED }]} draft={draft} base={base} onDraft={onDraft} />
    </>
  )
}
