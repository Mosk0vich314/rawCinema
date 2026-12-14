# Handoff — RAW editor with cinematic looks (brainstorming)

Date: 2026-12-14 15:35 · Machine: Berserker314 · Branch: main · Last commit: n/a (new repository)

## Goal
Design (not yet build) a new personal app that joins the user's two passions, cinema and photography: open a RAW file
on the phone, apply a cinematic "look" preset, refine it with sliders, export. The user wants it because they like
having their own app they can customise freely; it is not meant to compete with Lightroom or be distributed.
The session is in the brainstorming phase (superpowers:brainstorming). This repository (`rawCinema`, a working name the user can change) was created only to hold this handoff: no design doc, no code yet. The brainstorming started in `../claude-skills`.

## Done
- Searched for the earlier conversation where this idea was proposed: not found in `../claude-skills`
  (`reports/App utili per hobby e lavoro.md` does not mention it) nor in this PC's saved Claude sessions.
- Found relevant prior work: `../photoManual` (React + Vite PWA, live at the user's GitHub Pages) holds 24 cinematic
  looks (Tarkovsky, Bergman, Blade Runner, Wes Anderson, ...) with slider recipes, plus 6 downloadable Lightroom film
  profiles. Data comes from `Photo_Manual.pdf` via `extract.py` into `src/data/manual.json`.
- Stack of the user's recent apps for reference: `../pawfolio` (React 19, Vite 7, TypeScript, vite-plugin-pwa,
  Vitest, Playwright e2e, IndexedDB via idb, deployed to GitHub Pages).

## In progress
- Brainstorming: understanding *how the user will use it*. Last question asked, not yet answered:
  "Describe a typical time you would use it: where you are, how photos get from the Sony to the phone,
  and what you do with them after editing."

## Decisions
- Target device: the user's phone, Samsung Galaxy S25 Ultra (Android). The point of the app is convenient editing on
  the phone. — stated by the user.
- Camera: Sony Alpha a6700, files are ARW. — stated by the user.
- The app does not have to be a static web app. — user asked, agreed: the platform is still open (installable web app
  with LibRaw compiled to WebAssembly vs native Android app). To be presented as approaches once usage is clear.
- The 24 looks from photoManual should be re-checked with a deep research (user made them with an older AI model).
  Proposed (user did not object): do that research *after* deciding the editor's controls, so each look is expressed
  in parameters the editor actually has.

## Next steps
1. Re-ask the open usage question above and continue brainstorming (what edits matter, export destinations,
   one photo at a time vs a whole outing, whether a library/catalogue is wanted).
2. Propose (my proposal, not yet confirmed): also read the phone's own DNG files (Pro / Expert RAW mode), since
   LibRaw handles both.
3. Before any UI work, a spike: decode a real a6700 ARW (in the user's compression setting) on the S25 Ultra and
   measure time and memory. Ask the user for a sample file and which RAW compression they shoot.
4. Lay out 2-3 platform approaches with a recommendation, let the user pick, write the design doc in the new
   project's `docs/superpowers/specs/`, get approval, then superpowers:writing-plans.
5. Deep research on the cinematic looks, expressed in the chosen editor controls.

## Open questions
- Typical usage scenario and how ARW files reach the phone (card reader, Sony Creators' App, cloud?).
- Which a6700 RAW compression the user shoots (uncompressed, compressed, lossless compressed).
- Final app name (`rawCinema` is a placeholder); no GitHub remote yet, create one only if the user asks.

## How to check the state
Read this file and `../photoManual/README.md`, `../photoManual/CLAUDE.md`. Nothing else to run.

## Not in this handoff
Nothing.
