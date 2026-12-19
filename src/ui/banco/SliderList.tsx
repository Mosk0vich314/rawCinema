// The sliders of one panel of the banco, in the groups the catalogue gives them. A slider shows the draft's value
// (the catalogue's neutral when the look does not mention the control); a double tap returns to the saved look's value.

import type { Control } from '../../domain/banco/controls'
import { editValue, savedValue, type Draft } from '../../domain/banco/draft'
import type { Look } from '../../domain/look/look'
import { ThemedSlider } from './ThemedSlider'

interface Props {
  groups: { group: string | null; controls: Control[] }[]
  draft: Draft
  base: Look | null
  accent?: string
  onDraft(next: Draft): void
}

export function SliderList({ groups, draft, base, accent, onDraft }: Props) {
  return (
    <>
      {groups.map(({ group, controls }, i) => (
        <div key={group ?? i} className="banco-group">
          {group && <h3 className="banco-group-title">{group}</h3>}
          {controls.map((c) => (
            <ThemedSlider
              key={c.key}
              control={c}
              group={group ?? undefined}
              accent={accent}
              value={draft.settings.values[c.key] ?? c.neutral}
              saved={savedValue(base, c.key, c.neutral)}
              onChange={(v) => onDraft(editValue(draft, c.key, v, new Date().toISOString()))}
            />
          ))}
        </div>
      ))}
    </>
  )
}
