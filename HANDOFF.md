# Handoff — banco di sviluppo, Task 11 in progress

Date: 2026-12-19 02:50 · Machine: Berserker314 · Branch: stage3-banco · Last commit: 386a0d4

## Goal
Build stage 3 of rawCinema, the "banco di sviluppo": an editor mode of the sala screen where the user changes every
control of the look on the open photo, sets the photo's white balance, picks the RNI film profile, and saves a new or
updated look. The user chose to build it before the fotogramma (cinema export). Design (approved by the user):
`docs/superpowers/specs/2026-12-19-stage3-banco-design.md`. Plan (13 tasks):
`docs/superpowers/plans/2026-12-19-stage3-banco.md`. Mockup: `docs/design/stage2/08-banco.html`.

## Done
- Stage 2 extras, all merged into `main` and deployed (`main` = `a5e9454`, live at
  https://mosk0vich314.github.io/rawCinema/): reel-switch bug fix, "wet" development dip
  (`src/ui/sala/dipPaint.ts`, lightened so only the moving band is repainted), start screen "lo schermo spento" and
  the restyled library panel (`src/ui/ImportPanel.tsx`, `src/ui/library.css`).
- Stage 3, on `stage3-banco` (not merged, not deployed), Tasks 1 to 10 implemented and each reviewed clean:
  - Task 1 `b1c006a`: control catalogue, `src/domain/banco/controls.ts`.
  - Task 2 `3264d08`: drafts, `src/domain/banco/draft.ts`; `isCorrection` no longer hides created looks;
    `Look.importedOriginal`, `OWN_GROUP` in `src/domain/look/look.ts`.
  - Task 3 `732ca36`: IndexedDB schema version 2 with a `drafts` store; `db.putLook`, `deleteLook`, `getDrafts`,
    `putDraft`, `deleteDraft` (`src/data/db.ts`).
  - Task 4 `d20415d` + fix `0634fd5`: white balance maths in `src/domain/dcp/cameraTransform.ts`
    (`neutralOfWhiteBalance`, `whiteBalanceTransform`, slider conversions).
  - Task 5 `d1ce048`: `usePhotoSession` gains `whiteBalance`, `setWhiteBalance`, `camera`, `Photo.asShot`.
  - Task 6 `36784b3`: `createDraftRecipes` in `src/data/lookRecipes.ts`; table cache option in `buildRecipe`.
  - Task 7 `b2a2121`: `src/ui/banco/ThemedSlider.tsx`, `tracks.ts`, `banco.css`.
  - Task 8 `ebca0ed`: `src/ui/banco/Banco.tsx` (shell, Luce, Colore, Effetti), `SliderList.tsx`.
  - Task 9 `e8e9008`: `BandsPanel.tsx`, `GradePanel.tsx`, `CurvePanel.tsx`, `RadioRow.tsx`; `masterCurveLut` in
    `src/domain/recipe/layer.ts`.
  - Task 10 `386a0d4`: `FilmPanel.tsx`, `SaveSheet.tsx`.
- At `386a0d4`: `npm test` 505/505, `npm run typecheck` clean. `test:gpu` and `e2e` were not run on this branch.

## In progress
- **Task 11 (wire the banco into the sala)**: the implementer agent was stopped mid-task when the session was wrapped
  up. Its unfinished work is in the wrap-up commit, unreviewed: modified `src/ui/sala/Sala.tsx`, `Sala.test.tsx`,
  `PhotoStage.tsx`, `PhotoStage.test.tsx`, `LookCard.tsx`, `LookCard.test.tsx`, `sala.css`; new
  `src/ui/sala/useDrafts.ts`, `useDrafts.test.ts`, `useEditedLook.ts`. In that state `npx vitest run src/ui/sala`
  passes (117 tests) and typecheck is clean, but nothing says how much of the Task 11 brief is done: the agent wrote
  no report, `tests/e2e/smoke.mjs` has no `banco` step yet, and the full `npm test` and `npm run e2e` were not run.
  Treat it as a draft: read the plan's Task 11 against the diff `386a0d4..HEAD` before building on it.
- Stage 2 plan Task 11 (phone trial) is still open: the timing readout on the largest RNI reel is missing, so
  `FRAME_CAP = 120` (`src/engine/thumb/frameQueue.ts`) stays provisional.

## Decisions
- Banco before fotogramma — the user's choice (recorded in `CLAUDE.md`).
- All `[call]` items of the design were listed to the user and approved ("approvo"): "Banco" button in the bottom
  bar, photo at most 40 % high, drafts kept per look and stored on the device, white balance belongs to the photo and
  never to a look, new looks go to the reel of the look they started from (or "I miei look"), "Ripristina
  l'originale" for updated imported looks, delete only for created looks, sliders show the look's own values only,
  hold-to-compare shows the saved look ("Prima").
- White balance highlight rule (ruling during Task 4): gains divided by the smallest gain go into the camera matrix
  and log2(smallest gain) into `baselineExposureOffset`; mid-tones keep their exposure, sensor-clipped pixels stay
  neutral but come out below white (0.1 to 0.4 EV for ordinary corrections, checked with the real camera profile) —
  chosen because it needs no change to decoder, renderer, export or strip. Decoding without white balance is the
  proper fix, left as an open risk.
- Execution method: superpowers subagent-driven development, sonnet for implementers and reviewers, opus for the
  white-balance maths and Task 11. Ledger with every review outcome and deferred minor:
  `.superpowers/sdd/2026-12-19-stage3-banco/progress.md` (git-ignored, only on Berserker314).
- A push of `main` deploys; push `main` only when the user asks. Never push `backup/pre-rewrite-*`.

## Next steps
1. Finish Task 11 of `docs/superpowers/plans/2026-12-19-stage3-banco.md`: review the draft work against the task
   text, complete what is missing (including the `banco` step in `tests/e2e/smoke.mjs`), run `npm test`,
   `npm run typecheck`, `npm run e2e`, commit "Open the banco from the sala and keep its drafts", then have it
   reviewed (points to check from Task 10's review: `profiles` passed to `Banco`, Escape in `SaveSheet` must not
   also leave the banco, focus returns to the opener).
2. Task 12: documentation (`CLAUDE.md`, `docs/notes/2026-12-fidelity.md`) and the whole check (`npm run build`,
   `test:gpu`, `e2e`).
3. Whole-branch review, then one fix wave over the deferred minors. The ones that matter to a user: a slider drag
   followed by a tap can reset the control (`ThemedSlider.tsx`); the "Annulla tutto" confirm row can reappear
   unprompted (`Banco.tsx`, `confirming` not reset); untouched colour-grading zones show red tracks
   (`GradePanel.tsx`); no `blocking`/`blocked` handler on the schema upgrade (`src/data/db.ts`), so a second open
   tab of the old version would hang the new one; `forget()` racing an in-flight `get()` in `createDraftRecipes`.
4. Look at the banco in a browser at 412 px (no one has seen it rendered yet), then ask the user whether to merge
   into `main` and push (deploy), then Task 13: the phone trial.

## Open questions
- For the user: is the lightened wet dip fluid on the phone now, and does the new start screen convince on the phone?
- For the user: the six readout lines on the largest RNI reel (tap "rawCinema" in the sala).
- Still unchecked on the phone from stage 2: a real portrait ARW, pull-to-refresh, "Esporta" above the gesture bar,
  a second photo after switching apps.
- The 15 Lightroom reference exports for tuning are still missing; nothing in `src/engine/tuning.ts` is tuned and
  the white balance is unmeasured against Lightroom.

## How to check the state
- `git log --oneline main..stage3-banco` lists the stage 3 commits; `git diff 386a0d4..HEAD --stat` shows the
  unfinished Task 11 work.
- `npm test`, `npm run typecheck` (need Node 24 and `npm ci`).
- `npm run e2e` only on Berserker314 (needs the git-ignored `tools/local.json` and `samples/`).

## Not in this handoff
- `tools/local.json` and `samples/` (git-ignored: real RNI files, presets, camera profile and photos; they exist
  only on Berserker314 and must never be committed).
- `.superpowers/sdd/` (git-ignored ledgers, briefs and reports of the plan executions; only on Berserker314).
- Local branches `backup/pre-rewrite-main` and `backup/pre-rewrite-stage1`: never push them.
- Local branches `stage1-engine` and `stage2-sala` are not on origin; all their commits are contained in
  `stage3-banco`.
