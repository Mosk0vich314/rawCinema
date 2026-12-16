# rawCinema

A personal installable web app (PWA) for editing Sony ARW photos on the phone with cinematic looks: open a RAW file,
apply a look, refine it, export. It is for the owner's own use; it is not distributed and is not a Lightroom
competitor. Interface text is Italian.

Stack: React 19, TypeScript, Vite, vite-plugin-pwa, Vitest. RAW decoding runs in the browser with `libraw-wasm`,
rendering with WebGL2. The site is served from GitHub Pages under `/rawCinema/`. There is no backend and no analytics.

## What is not in the repository

Film profiles, presets and photos are imported on the device by the user and stored there. The purchased RNI film
profiles, the user's Lightroom presets, the Adobe camera profile and all photos are never part of the repository or
the published site.

## Commands

- `npm run dev`: development server.
- `npm test`: unit tests (Vitest, jsdom). Tests that need real files skip themselves when `tools/local.json` is
  missing.
- `npm run typecheck`: type check without emitting.
- `npm run build`: type check and production build into `dist/`.
- `npm run preview`: serve `dist/` locally.
- `npm run test:gpu`: engine tests in headless Chromium (needs a browser with a GPU).
- `npm run compare`: measures renders against Lightroom reference exports in `samples/`.
- `npm run e2e`: builds, then runs a browser smoke test of the production build on a phone-sized viewport.

## Local files

Copy `tools/local.example.json` to `tools/local.json` (git-ignored) and fill the four paths:

- `rniDir`: the extracted "RNI All Films 5 - Pro" folder.
- `presetsDir`: the Lightroom cloud-sync `cr_settings` folder holding the preset files.
- `dcpPath`: the Adobe Standard `.dcp` for the Sony ILCE-6700.
- `samplesDir`: the folder with the sample ARW files and the Lightroom reference exports (`samples/`).

`spikes/` holds throwaway experiments and is not part of the app.

## Documents

- Design: `docs/superpowers/specs/2026-12-16-rawcinema-design.md`
- Stage 1 plan: `docs/superpowers/plans/2026-12-16-stage1-engine.md`
- Fidelity notes (comparison with Lightroom, decoder findings): `docs/notes/2026-12-fidelity.md`
