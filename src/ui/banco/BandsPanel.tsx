// Bande: eight colour dots instead of twenty-four sliders in a row. The chosen band shows its hue, saturation and
// luminance sliders, drawn in the band's own colour; a dot carries a mark when its band differs from neutral (the spec:
// the dots show which bands hold an adjustment at all, saved or not).

import { useState } from 'react'
import { BANDS, bandControls } from '../../domain/banco/controls'
import type { Draft } from '../../domain/banco/draft'
import type { Look } from '../../domain/look/look'
import { RadioRow } from './RadioRow'
import { SliderList } from './SliderList'

interface Props {
  draft: Draft
  base: Look | null
  onDraft(next: Draft): void
}

function bandAdjusted(draft: Draft, band: string): boolean {
  return bandControls(band).some((c) => (draft.settings.values[c.key] ?? c.neutral) !== c.neutral)
}

export function BandsPanel({ draft, base, onDraft }: Props) {
  const [bandId, setBandId] = useState(BANDS[0].id)
  const band = BANDS.find((b) => b.id === bandId) ?? BANDS[0]

  return (
    <>
      <RadioRow
        label="Bande di colore"
        kind="dots"
        value={band.id}
        items={BANDS.map((b) => ({ id: b.id, label: b.label, color: b.color, marked: bandAdjusted(draft, b.id) }))}
        onChange={setBandId}
      />
      <SliderList
        groups={[{ group: band.label, controls: bandControls(band.id) }]}
        draft={draft}
        base={base}
        accent={band.color}
        onDraft={onDraft}
      />
    </>
  )
}
