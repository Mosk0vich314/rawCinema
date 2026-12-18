# Handoff — rawCinema Stage 2 designed and planned, not started

Date: 2026-12-18 13:32 · Machine: EMP-5CG63222CR · Branch: stage1-engine · Last commit: db20145

## Goal
Build rawCinema, the owner's personal installable web app: open a Sony a6700 ARW on a Galaxy S25 Ultra, render it with
the owner's "RNI CINEMA" film looks, export a full-resolution JPEG. Current work: Stage 2, the "sala di proiezione",
the screen where the opened photo is browsed through the looks on a film strip. Its design is approved and its
implementation plan is written; no application code has been changed yet.

## Done
- Brainstorming of Stage 2 with the owner through five standalone HTML mockups in `docs/design/stage2/`
  (`01-pellicola.html` gesture, `02-disposizione.html` layout, `03-aspetto.html` appearance, `04-bobina.html` reels,
  `05-regola.html` per-photo adjustments). They fake the looks with CSS filters on a placeholder photo from
  picsum.photos; names of directors and cinematographers in them were typed from memory and are unverified filler.
- Design, approved by the owner on 2026-12-18: `docs/superpowers/specs/2026-12-18-stage2-sala-design.md`. A builder
  check (fresh subagent) was run on it; its six questions were settled as Claude's calls, marked **[call]** in the
  document and listed to the owner, who approved.
- Implementation plan, written and self-reviewed, 11 tasks: `docs/superpowers/plans/2026-12-18-stage2-sala.md`.
- Parent design updated (`docs/superpowers/specs/2026-12-16-rawcinema-design.md`, screen 3): the banco di sviluppo
  must expose every control, each slider themed to its parameter (owner's request, 2026-12-18).
- `CLAUDE.md` has a new section "Stage 2 (2026-12-18)" with the choices and the two documents.

## In progress
- Nothing is half-written. The plan has not been started: `src/` is unchanged since commit 596a32f.
- The owner was asked two things at the end and left before answering: whether the plan captures what they want, and
  which execution method to use (subagent-driven, recommended by Claude, or native in one session).

## Decisions
- Gesture: film strip under the photo; when the strip rests, the look rises over the photo from the bottom
  ("bagno di sviluppo") — owner's choice (Claude had recommended the frame line crossing the photo).
- Layout: strip attached under the photo, card below, bottom bar — owner's choice (Claude had recommended the strip
  at the bottom of the screen for thumb reach). Do not reopen.
- Appearance: "Sala buia", near black, one amber accent, serif titles — owner's choice (Claude had suggested II).
- Reels: one look group on the strip at a time, chosen from a list opened in the bottom bar — owner's choice.
- No per-photo adjustments ("Regola") in Stage 2 — owner's choice after seeing `05-regola.html` (Claude had
  recommended a small exposure/temperature/tint panel). Whether the banco comes before the Fotogramma stage is
  decided when Stage 2 is done.
- The banco di sviluppo will have the full set of controls with sliders themed to their parameter — owner's request.
- A "Preferiti" reel was proposed and not answered: left out of Stage 2 (Claude's call).
- Implementation approach: real frames rendered by the engine from a reduced, area-averaged copy of the framing, in
  a second small WebGL context, kept as bitmaps up to a provisional cap of 120 — Claude's call; the phone readout of
  plan Task 11 decides the final cap and whether very large reels need a title-only mode.
- Still valid from earlier handoffs: no tuning of `src/engine/tuning.ts` before the owner's base Lightroom exports
  exist; push `main` only when the owner asks (it deploys); nothing purchased or personal in the repository; lens
  corrections are a recorded renunciation.
- `HANDOFF.md` on `main` is a short pointer file. When this handoff is picked up, restore that version
  (`git checkout main -- HANDOFF.md`, commit "Remove handoff") instead of deleting the file.

## Next steps
1. Ask the owner the two pending questions: does `docs/superpowers/plans/2026-12-18-stage2-sala.md` capture what
   they want, and which execution method (subagent-driven, Claude's recommendation, or native).
2. Execute the plan on Berserker314 (it has Node, `samples/` and `tools/local.json`), on a branch off
   `stage1-engine`: start with `npm ci`, then Task 1 (`src/domain/look/reels.ts` and `tools/stage2/groups.mjs`,
   whose output, the real look groups and their sizes, is reported to the owner and not committed).
3. Plan Task 11 needs the owner: permission to push, then the phone trial and the five lines of the timing readout.
4. Independent of Stage 2, still owed from earlier: the owner's phone re-check of the live Stage 1 version (expected
   in the import panel: 207 film profiles, 450 looks, 55 corrections, 1 camera profile; one portrait photo exported
   upright at 4128x5504) and the 15 Lightroom exports listed in `docs/notes/2026-12-fidelity.md` for the tuning
   (Stage 1 plan Task 11 part B).

## Open questions
- Plan approval and execution method (above).
- Real names and sizes of the RNI look groups: unknown until `tools/stage2/groups.mjs` runs on Berserker314; a group
  of several hundred looks may need a further split of the reels.
- Cost of the strip on the phone: unmeasured.
- From earlier handoffs, unanswered: does a real portrait ARW export upright on the phone; peak memory during
  export; whether to remove one sample photo's white-balance values and photo file names from the public history;
  how corrections (RNI toolkit presets) apply on top of a look; no white-balance control exists yet.

## How to check the state
- `git log --oneline -12`: since 596a32f only documents, mockups and `CLAUDE.md` changed (`git diff --stat 596a32f HEAD`).
- Open `docs/design/stage2/05-regola.html` in a browser (needs network for the placeholder photo): its left phone is
  the whole Stage 2 screen.
- On a PC with Node 24: `npm ci`, `npm test` (229 pass on Berserker314), `npm run typecheck`, `npm run build`.
  Nothing was run in this session: EMP-5CG63222CR has no Node (only Python 3.12), so no test, no build, and the
  mockups were never viewed by Claude, only by the owner.

## Not in this handoff
- `samples/`, `tools/local.json`, `.superpowers/sdd/` and the local branches `backup/pre-rewrite-main` and
  `backup/pre-rewrite-stage1`: on Berserker314 only, git-ignored or never to be pushed.
- `.superpowers/brainstorm/stage2/` on EMP-5CG63222CR: git-ignored first copies of mockups 1 to 3, same content as
  `docs/design/stage2/`.
