// Synthetic looks and drafts for the panel tests of the banco (no real file is involved).

import type { Draft } from '../../domain/banco/draft'
import type { CurvePoints } from '../../domain/crs/parseXmp'
import type { Look } from '../../domain/look/look'

export const NOW = '2026-12-19T00:00:00.000Z'

/** A saved look with the given slider values and master point curve. */
export function lookWith(values: Record<string, number> = {}, master?: CurvePoints): Look {
  return {
    id: 'a',
    origin: 'imported',
    modifiedInApp: false,
    title: 'Titolo di prova',
    year: 1990,
    cinematographer: 'Operatore Inventato',
    director: 'Regista Inventato',
    description: 'Note di prova.',
    profileUuid: 'p',
    profileName: 'Pellicola Tre',
    profileAmount: 1,
    settings: { values, flags: {}, curves: master ? { master } : {} },
    importedAt: NOW,
    updatedAt: NOW,
  }
}

/** The draft that onDraft last received. */
export function lastDraft(onDraft: unknown): Draft {
  const calls = (onDraft as { mock: { calls: Draft[][] } }).mock.calls
  return calls[calls.length - 1][0]
}
