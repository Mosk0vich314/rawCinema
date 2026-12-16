# rawCinema

A personal installable web app (PWA) for editing Sony ARW photos on the phone with cinematic looks. It is for the
owner's own use; it is not distributed and is not a Lightroom competitor. Interface text is Italian.

Stack: React 19, TypeScript, Vite, vite-plugin-pwa, Vitest. RAW decoding runs in the browser with `libraw-wasm`.
The site is served from GitHub Pages under `/rawCinema/`. There is no backend and no analytics.

## Commands

- `npm run dev`: development server.
- `npm test`: unit tests (Vitest, jsdom). Tests that need real files skip themselves when `tools/local.json` is missing.
- `npm run typecheck`: type check without emitting.
- `npm run build`: type check and production build into `dist/`.
- `npm run test:gpu`, `npm run compare`, `npm run e2e`: GPU, fidelity-comparison and browser smoke tests; their scripts
  arrive with later stage 1 tasks.

## Local files

Purchased RNI profiles, the user's presets, the Adobe camera profile and the sample photos are never committed.
Copy `tools/local.example.json` to `tools/local.json` (git-ignored) and fill the four paths:

- `rniDir`: the extracted "RNI All Films 5 - Pro" folder.
- `presetsDir`: the Lightroom cloud-sync `cr_settings` folder holding the preset files.
- `dcpPath`: the Adobe Standard `.dcp` for the Sony ILCE-6700.
- `samplesDir`: the folder with the sample ARW files and the Lightroom reference exports (`samples/`).

`spikes/` holds throwaway experiments and is not part of the app.
