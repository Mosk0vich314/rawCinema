# Handoff — rawCinema Stage 2 brainstorming, visual direction pending

Date: 2026-12-17 17:59 · Machine: EMP-5CG63222CR · Branch: stage1-engine · Last commit: 62f3b1b

## Goal
Build rawCinema, the owner's personal installable web app: open a Sony a6700 ARW on a Galaxy S25 Ultra, render it with
the owner's own "RNI CINEMA" film looks, export a full-resolution JPEG. This session started Stage 2, the "sala di
proiezione" (the screen where the opened photo is shown in every look), with the superpowers brainstorming skill:
decide the interaction and the visual direction with the owner through mockups, then write the Stage 2 design doc and
plan. Overall design: `docs/superpowers/specs/2026-12-16-rawcinema-design.md`. Stage 2 measurements:
`docs/notes/2026-12-stage2-feasibility.md`. Project memory: `CLAUDE.md`.

## Done
- Picked up the previous handoff (written on Berserker314, 2026-12-17 12:37). Nothing in `src/` changed in this session.
- The owner described what they want, in their words: see the photo, scroll the filters "like on a film strip", and
  have the photo "dipped" ("intinta") into each filter; an interface for adjustments specific to the photo must also
  exist.
- Three interactive mockups, shown to the owner in the browser (standalone HTML, open by double click; they load one
  placeholder photo from picsum.photos and fake the looks with CSS filters):
  - `docs/design/stage2/01-pellicola.html`: the gesture. A = "bagno di sviluppo" (strip of frames under the photo;
    when the strip stops, the look rises from the bottom of the photo), B = the frame line crosses the photo in step
    with the strip, C = drag the photo itself, no thumbnails.
  - `docs/design/stage2/02-disposizione.html`: the screen layout. 1 = strip at the bottom of the screen, 2 = strip
    attached directly under the photo, card below, bottom bar "Bobina" (look group), "Regola", "Fotogramma".
  - `docs/design/stage2/03-aspetto.html`: visual direction on layout 2. I "Sala buia" (near black, amber accent,
    serif titles), II "Titoli di testa" (black, large condensed uppercase title, red accent), III "Etichetta della
    bobina" (card as a light typewritten label).

## In progress
- Brainstorming for Stage 2, mid-conversation. The owner has NOT yet answered the third mockup (visual direction).
  No design doc for Stage 2 exists yet; nothing has been approved beyond the two choices under "Decisions".
- Still to cover with the owner before writing the design doc: visual direction (mockup 3); how the "Bobina"
  (choice of look group) works with about 450 looks; whether the card changes immediately while scrolling and only
  the photo waits for the strip to stop (Claude's proposal, not confirmed); what the "Intensità" control and
  hold-to-compare look like in the final direction; where "Regola" leads in Stage 2 (the adjustments themselves are
  the "banco di sviluppo", Stage 4 in the spec; the owner said they must exist, and may want them earlier than the
  cinema export); then lay out the implementation approaches in a message of their own (thumbnail rendering from a
  reduced copy, table caching, ordering by exposure: the three consequences in the feasibility notes).

## Decisions
- Gesture: A, "bagno di sviluppo" (owner's choice) — strip of frames, the look rises from below when the strip stops.
  Claude had recommended B.
- Layout: 2, strip attached under the photo, card below, bottom bar (owner's choice). Claude had recommended 1 because
  the strip would sit under the thumb on a tall phone; the owner chose 2 anyway, do not reopen.
- The mockups are copied into `docs/design/stage2/` so they travel with the repository (Claude's call; the originals
  are in the git-ignored `.superpowers/brainstorm/stage2/` on EMP-5CG63222CR). They contain no owner photo, no RNI
  file and no preset value; the cinematographer and director names in them were typed from memory as filler and are
  unverified.
- `HANDOFF.md` on `main` is a short pointer file to the spec, plan and notes. When this handoff is picked up, restore
  that version (`git checkout main -- HANDOFF.md`, commit "Remove handoff") instead of deleting the file.
- Everything recorded in the previous handoff still holds: no tuning of `src/engine/tuning.ts` before the owner's
  base Lightroom exports exist; push `main` only when the owner asks (it deploys); no purchased RNI file, preset,
  `.dcp`, photo or value copied from them in the repository; lens corrections are a recorded renunciation.

## Next steps
1. Ask the owner which visual direction of `docs/design/stage2/03-aspetto.html` they want (I, II, III or a mix).
   Claude's opinion given to the owner: II; reservation on III because a light surface next to the photo can make it
   look darker (not measured).
2. Continue the brainstorming on the points listed under "In progress", with further mockups where the look is the
   owner's to decide (next: the "Bobina" group chooser for about 450 looks).
3. Lay out the implementation approaches, let the owner pick, write
   `docs/superpowers/specs/<date>-stage2-sala-design.md`, run the builder check, get the owner's approval, then
   invoke superpowers:writing-plans.
4. Independent of Stage 2, still open from the previous handoff: the owner's phone re-check of the live version
   (re-import the two zips; expected in the import panel 207 film profiles, 450 looks, 55 corrections, 1 camera
   profile; open and export one portrait photo, expected 4128x5504 upright); the 15 Lightroom exports listed in
   `docs/notes/2026-12-fidelity.md` (4 base, 11 `DSC02029-cal-*`) into `samples/` on Berserker314; then
   `npm run compare -- --refs base` and `--refs cal`, propose the tuning approach before changing any constant
   (plan Task 11 part B).

## Open questions
- Visual direction: I, II, III or a mix?
- Does the owner want the per-photo adjustments (banco di sviluppo) before the cinema export (Fotogramma)? The spec
  orders them Fotogramma then Banco.
- The strip with about 450 looks: one group at a time is Claude's assumption; the phone cost of the thumbnails is
  unmeasured (see the feasibility notes, "To measure on the phone").
- From the previous handoff, unanswered: does a real portrait ARW export upright on the phone; peak memory during
  export; whether to remove one sample photo's white-balance values and photo file names from the public history;
  how corrections (RNI toolkit presets) apply on top of a look; no white-balance control exists yet.

## How to check the state
- Open the three files in `docs/design/stage2/` in a browser (needs network for the placeholder photo).
- `git log --oneline -5`: "Remove handoff" (62f3b1b) sits on top of 596a32f; no source change since.
- On a PC with Node: `npm ci`, `npm test` (229 pass on Berserker314), `npm run typecheck`, `npm run build`.
  Not run in this session: EMP-5CG63222CR has no Node installed (only Python 3.12), so no test and no
  superpowers visual-companion server could run here.

## Not in this handoff
- `samples/`, `tools/local.json`, `.superpowers/sdd/` (execution ledger) and the local branches
  `backup/pre-rewrite-main` and `backup/pre-rewrite-stage1`: on Berserker314 only, git-ignored or never to be pushed.
- `.superpowers/brainstorm/stage2/` on EMP-5CG63222CR: git-ignored originals of the mockups, same content as
  `docs/design/stage2/`.
