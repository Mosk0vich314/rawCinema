// The Pellicola section: the RNI film profile the look rests on, how much it weighs, and the profiles the user has
// imported, grouped the way RNI groups them. Choosing a film changes only the film: the sliders stay as they are.

import type { Control } from '../../domain/banco/controls'
import { editFilm, type Draft } from '../../domain/banco/draft'
import type { Look } from '../../domain/look/look'
import { ThemedSlider } from './ThemedSlider'
import './banco.css'

export interface FilmProfile {
  uuid: string
  name: string
  group: string
}

// The amount is stored as a fraction (1 = full strength) and shown as a percentage, 0 to 200.
const AMOUNT: Control = {
  key: 'profileAmount', label: 'Quantità', min: 0, max: 200, step: 1, neutral: 100, decimals: 0, signed: false, track: 'amount',
}

const byText = (a: string, b: string): number => a.localeCompare(b, 'it')

function groupsOf(profiles: FilmProfile[]): { group: string; profiles: FilmProfile[] }[] {
  const groups = new Map<string, FilmProfile[]>()
  for (const p of profiles) groups.set(p.group, [...(groups.get(p.group) ?? []), p])
  return [...groups]
    .sort(([a], [b]) => byText(a, b))
    .map(([group, list]) => ({ group, profiles: list.sort((a, b) => byText(a.name, b.name)) }))
}

export function FilmPanel(props: {
  draft: Draft
  base: Look | null
  profiles: FilmProfile[]
  onDraft(next: Draft): void
}) {
  const { draft, base, profiles, onDraft } = props
  const current = profiles.find((p) => p.uuid === draft.profileUuid)
  const now = () => new Date().toISOString()
  const amountOf = (percent: number): number => percent / 100

  return (
    <>
      <div className="banco-group">
        <h3 className="banco-group-title">Pellicola di base</h3>
        <ThemedSlider
          control={AMOUNT}
          value={Math.round(draft.profileAmount * 100)}
          saved={Math.round((base?.profileAmount ?? 1) * 100)}
          disabled={draft.profileUuid === null}
          format={(v) => `${v}%`}
          onChange={(percent) =>
            onDraft(
              editFilm(draft, draft.profileUuid ? { uuid: draft.profileUuid, name: draft.profileName } : null, amountOf(percent), now()),
            )
          }
        />
      </div>

      <button
        type="button"
        className="banco-film"
        aria-current={draft.profileUuid === null ? 'true' : undefined}
        onClick={() => onDraft(editFilm(draft, null, 1, now()))}
      >
        Nessuna pellicola
      </button>

      {groupsOf(profiles).map(({ group, profiles: list }) => (
        <details key={group} className="banco-details" open={current?.group === group}>
          <summary>{group}</summary>
          {list.map((p) => (
            <button
              key={p.uuid}
              type="button"
              className="banco-film"
              aria-current={p.uuid === draft.profileUuid ? 'true' : undefined}
              onClick={() => onDraft(editFilm(draft, { uuid: p.uuid, name: p.name }, draft.profileAmount, now()))}
            >
              {p.name}
            </button>
          ))}
        </details>
      ))}
    </>
  )
}
