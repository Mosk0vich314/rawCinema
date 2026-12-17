# Handoff — rawCinema Stage 1 live, tuning waits for exports

Date: 2026-12-17 12:37 · Machine: Berserker314 · Branch: stage1-engine · Last commit: 596a32f

## Goal
Build rawCinema, the owner's personal installable web app: open a Sony a6700 ARW on a Galaxy S25 Ultra, render it with
the owner's own "RNI CINEMA" film looks (Lightroom presets on top of purchased RNI film profiles), export a
full-resolution JPEG. Fidelity target: as close to Lightroom as practical, not identical. Design in
`docs/superpowers/specs/2026-12-16-rawcinema-design.md`, Stage 1 plan in
`docs/superpowers/plans/2026-12-16-stage1-engine.md`, project memory in `CLAUDE.md`.

## Done
- Stage 1 (engine, bare screen, full-resolution export) is built, reviewed and live at
  https://mosk0vich314.github.io/rawCinema/ (`main` and `stage1-engine` both pushed at 596a32f; GitHub Pages
  builds from the workflow `.github/workflows/deploy.yml`, so a push to `main` is a deploy).
- Decoder root causes found and fixed (`src/engine/decode/decoder.ts`): libraw-wasm needs all six `gamm` values for
  linear output; `adjustMaximumThr: 0` keeps the camera's white level.
- Phone check by the owner (2026-12-17, estimates by eye): import fast, preview about 1.5 s, full-size export about
  3 to 4 s and completed.
- After the phone check: stored totals shown in the import panel (`src/ui/ImportPanel.tsx`), no `accept` filter on
  the import input (Android hid .zip/.dcp behind a search), RNI toolkit presets treated as corrections and kept out
  of the look menu, menu grouped by preset group (`isCorrection`, `groupLooks` in `src/domain/look/look.ts`).
- Portrait files: every flip 5/6 file failed to open; fixed in `src/engine/decode/orient.ts` and `decoder.ts`
  (commit 0706c2a), tested with synthetic DNGs in four orientations (`tests/gpu/`).
- Task 11-E: base-pass order checked against Adobe's DNG SDK 1.7.1 (matches); comparison tool gained `--drop`,
  calibration references and a breakdown by tone and zone (`tools/compare/`, `src/domain/compare/`). Results in
  `docs/notes/2026-12-fidelity.md`.
- Stage 2 feasibility measured: `docs/notes/2026-12-stage2-feasibility.md`.
- Unpublished history was rewritten before the first push to remove values copied from real files.

## In progress
- Task 11 part B (tuning `src/engine/tuning.ts` against Lightroom, choosing `defaultRecipeOptions` in
  `src/domain/recipe/buildRecipe.ts`): not started on purpose. Current comparison (`npm run compare -- --refs looks`):
  mean CIEDE2000 6.55 over four references (Paris, Texas 3.02; Il conformista 4.91; Roma 8.14; Blade Runner 2049
  10.14). Nothing has been tuned.
- The execution ledger with every review outcome and deferred minor item is in the git-ignored
  `.superpowers/sdd/2026-12-16-stage1-engine/progress.md` (exists on Berserker314 only).

## Decisions
- No tuning before the owner's unedited ("base") Lightroom exports exist — otherwise base-rendering errors get hidden
  inside slider constants.
- The SDK's default black (0.005) in the exposure ramp would lower the mean to 5.55 but was not adopted — Lightroom's
  own internal black is not public; the base exports decide it.
- Presets that name no film profile and have no year are corrections, not looks (the owner's distinction); applying
  them on top of a look is left to the editor stage.
- Lens corrections are a recorded renunciation; do not treat Roma's geometry difference as a bug.
- Push only when the owner asks; every push of `main` deploys.
- No purchased RNI file, owner preset, Adobe `.dcp`, photo, or value copied from them goes into the repository.

## Next steps
1. Ask the owner for the result of the phone re-check with the current version: re-import the two zips, confirm the
   look menu (expected in the import panel: 207 film profiles, 450 looks, 55 corrections, 1 camera profile), open and
   export one portrait photo (expected JPEG 4128x5504, upright).
2. When the owner has time, walk them through the 15 Lightroom exports listed in `docs/notes/2026-12-fidelity.md`
   (4 base: `DSC01985-base.jpg`, `DSC02029-base.jpg`, `DSC02047-base.jpg`, `DSC02052-base.jpg`; 11 `DSC02029-cal-*`),
   saved into `samples/`.
3. With those files: `npm run compare -- --refs base`, then `--refs cal`; propose the tuning approach to the owner
   before changing any constant, then do Task 11 part B and record every run in the fidelity notes.
4. Then Stage 2 (sala di proiezione): brainstorm the visual direction with the owner using mockups, write its plan;
   use the three design consequences in the feasibility notes.

## Open questions
- Does a real a6700 portrait ARW open and export upright on the phone (only synthetic files were tested)?
- Peak memory during export on the phone is unmeasured.
- Does the owner want one sample photo's white-balance multipliers and "As Shot" values (plan,
  `src/domain/dcp/cameraTransform.test.ts`) and photo file names in the notes removed from the public repository?
  It would need a rewrite of published history.
- How should corrections (RNI toolkit presets) be applied on top of a look?
- No white-balance control exists yet although the design lists temperature and tint.

## How to check the state
- `npm ci`, then `npm test` (229 pass on Berserker314; fewer and 2 skipped without the local files),
  `npm run typecheck`, `npm run build`.
- `npm run test:gpu` (35 pass; needs headless Chromium via Playwright), `npm run e2e`.
- `npm run compare -- --refs looks` (needs `tools/local.json` and `samples/`): expected mean 6.55, mean p95 13.08.
- `gh run list --repo Mosk0vich314/rawCinema --limit 3` for the last deploys.

## Not in this handoff
- `samples/` (the owner's ARW files and Lightroom exports) and `tools/local.json` (paths to the RNI profiles, the
  presets, the Adobe camera profile): git-ignored on purpose, present on Berserker314 only. On another PC copy
  `samples/` by hand and recreate `tools/local.json` from `tools/local.example.json`; without them the tests that
  need real files skip themselves and `npm run compare` cannot run.
- `.superpowers/` (ledger, briefs, reports): git-ignored, Berserker314 only.
- Local branches `backup/pre-rewrite-main` and `backup/pre-rewrite-stage1` (old history holding values copied from
  real files): never push them.
