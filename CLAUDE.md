# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands and layout (stages 1 to 3)

The web app lives at the repository root. The repository was created on 2026-12-14 to carry `HANDOFF.md`, the record
of the brainstorming; `HANDOFF.md` was removed after the session it carried.

- `npm run dev`, `npm test` (Vitest, jsdom), `npm run typecheck`, `npm run build` (`tsc -b && vite build`, writes
  `dist/` with `manifest.webmanifest` and `sw.js`), `npm run preview`.
- `npm run typecheck` is `tsc -b --noEmit`. `npm run build:harness` builds `gpu-harness.html` into `dist-harness/`
  (never deployed), the page the GPU tests drive.
- `npm run test:gpu` (`node --test tests/gpu/*.test.mjs`) drives the engine in headless Chromium and needs a browser
  with a GPU. `npm run compare` (`tools/compare/run.mjs`) measures renders against the Lightroom reference exports in
  `samples/`; usage and results in `docs/notes/2026-12-fidelity.md`. `npm run e2e` builds, then runs
  `tests/e2e/smoke.mjs`: the production build in headless Chromium on a phone-sized viewport, offline through the
  service worker, and (when `tools/local.json` exists) a real import, a photo opened in the sala, the strip stopped on
  the first look until its frame is rendered, a screenshot of the sala (`sala.png`, in the screenshot folder outside
  the repository), the export, the banco (Esposizione moved, the photo changed, screenshots `banco.png` and
  `banco-bande.png` with the Bande section open in the same folder, the edit saved as a new look, found on the strip
  and deleted again, leaving no look or draft behind), the shelf (two made-up families written into the app's storage:
  left out of the reel sheet, the sheet with the first family open and the second closed, screenshot `scaffale.png`,
  a stock picked and its label shown, screenshot `scaffale-etichetta.png`, the four buttons of the bottom bar inside
  the screen without overlapping, a tap on the strip's centre frame bringing the card back, the families deleted again),
  a made-up stock put on top of the look the strip rests on (chip and card, strip not dimmed, photo changed, screenshot
  `sovrapposta.png`, Intensità pellicola at 0 giving back the look alone, the export named after both, the chip's
  button taking the stock off) and a change of reel from far along the strip; a step `developed`
  (a JPEG the page draws, opened in the sala: note on the card, first strip frame, screenshot `sviluppata.png`, export,
  and the white-balance hint in the banco) and, only when `tools/local.json` has both phone keys, a step
  `phone-files` (a phone JPEG and the DNG of Expert RAW: notes, exports, the DNG's JPEG between 4000 and 8160 pixels on
  its long edge, times of each open and export printed with no file name), both run before the banco step and put the
  sample ARW back on the screen. Every export goes through the moviola ("Esporta", then its own "Esporta", then back to
  the sala), and a step `fotogramma` after the first export takes `moviola.png`, chooses 2.39 with bars and caption
  (stage of the photo's shape, picture 2.39, caption in the lower bar; `moviola-bande.png`), exports it (name ending in
  " 2.39.jpg", the framing's size, black top rows, picture in the middle), exports "Social" without bars (long edge
  2048), reloads and finds 2.39 still chosen, checks the controls on a 360 px screen (`moviola-360.png`) and goes back
  to the neutral choice; then
  `tests/e2e/update.mjs`: two builds whose decoder worker differs, served one after the other, check that the open
  app still opens photos after a deploy (the service worker uses the "prompt" strategy; the app reloads into a waiting
  version only when no photo is open and nothing runs). Neither `test:gpu` nor `e2e`
  runs in CI; Vitest does not collect `tests/**` (see its `exclude` in `vite.config.ts`).
- `.github/workflows/deploy.yml`: on pushes to `main` it runs `npm ci`, `npm test`, `npm run typecheck`,
  `npm run build` and deploys `dist/` to GitHub Pages. Pages was switched from "branch" to
  "GitHub Actions" on 2026-12-17 with the user's approval, so a push to `main` deploys the app; push only when the
  user asks. The app is live at https://mosk0vich314.github.io/rawCinema/.
- Layout: `src/domain` (pure logic: `crs` XMP and RNI colour-table parsing, `dcp` camera profile, `recipe` slider
  and curve maths, `look`, `compare` colour-difference measures; a render recipe holds a list of layers and a list of
  colour tables, each placed after a number of layers, and `stackRecipes` in `recipe/variants.ts` draws a second
  recipe after the first), `src/engine` (rendering; `decode` LibRaw and the developed path (`decodePhoto`),
  `gl` WebGL2 passes and shaders, `export` tiled full-resolution JPEG; every constant approximating an Adobe slider
  lives in `src/engine/tuning.ts`; `thumb` the strip frames: area-averaged reduced copy of the photo, frame order
  around the centre with the provisional cap `FRAME_CAP`, and the background strip renderer in its own WebGL context,
  whose `setOver` sets the recipe drawn on top of every frame at an amount),
  `src/data` (IndexedDB storage, file import, the cache of look recipes), `src/ui` (the import panel; `sala` the
  sala di proiezione screen: `Sala.tsx` wires `usePhotoSession` (open, preview, export), `PhotoStage` (photo, dip, press
  for the original, the area of the photo the session draws (`session.area`, the canvas taking its shape), the moviola's
  drag of the cut, a redraw when the canvas's displayed size changes), `FilmStrip`, `LookCard`, `ReelSheet`,
  `ShelfSheet` (the film shelf), `StockLabel` (the label of a stock on the photo), `OverChip` (the chip of the stock on
  top, with its button) and `Readout`; the banco, stage 3, is described below), `src/domain/look/reels.ts` (looks
  grouped into reels: the groups holding a dated or created look) and `src/domain/look/shelf.ts` (the other groups, the
  shelf families), `src/domain/photo` (pure logic for developed photos: the TIFF reader that finds the
  JPEG preview of a DNG, JPEG size and orientation readers, the 60 megapixel limit and the developed camera;
  `src/engine/decode/decodePhoto.ts` is the one entry point that picks LibRaw, the developed path or a DNG's preview),
  `src/harness` (entry of the GPU test page).
  `tests/gpu` and `tests/e2e` hold the browser tests, `tools/compare` the Lightroom comparison. `spikes/` is throwaway.
- The banco di sviluppo (stage 3): `src/domain/banco` (`controls.ts` the catalogue of the sliders with range, neutral
  value and track kind; `draft.ts` the working copy of a look and its conversion back to a look), `src/ui/banco`
  (`Banco.tsx`: `BancoTopBar`, "‹ Sala", the title and "Salva", which the sala renders above the photo, and `Banco`,
  the section tabs, the panel and the bottom bar below it; `ThemedSlider` and `tracks` the sliders themed to their parameter;
  `SliderList`, `BandsPanel`, `GradePanel`, `CurvePanel`, `RadioRow` and `FilmPanel` the sections; `SaveSheet`;
  `banco.css`), and in `src/ui/sala` `useDrafts.ts` (drafts in memory, written to IndexedDB shortly after each
  change; a draft holds the settings and also the card text typed in the save sheet, so closing the sheet or leaving
  the banco keeps it), `useEditedLook.ts` (the recipe of a draft, built at most once per animation frame),
  `useBanco.ts` (the banco's history entry, save sheet, film profile list, and `saveFromBanco`, the writes of the save
  sheet's actions) and `useOver.ts` (the stock on top: the shelf's switch, which stock is on top, its saved recipe and
  the amount it is drawn at, and what the strip renderer is told through `setOver`). The strip is hidden while the
  banco is open.
- The moviola (stage 4's screen): `src/ui/fotogramma` (`useFrame.ts` the choice of shape, remembered in
  `localStorage['rawcinema.frame']`, and what it gives on the open photo: layout, file size, cut axis, sizes that make
  sense, the drag of the cut; `FrameStage.tsx` the black stage of the file's shape around the photo, with the caption as
  text in its band; `Moviola.tsx`: `MoviolaTopBar` and `Moviola`, the gates, switches, sizes and "Esporta";
  `fotogramma.css`), and in `src/ui/sala` `useMoviola.ts` (the moviola's history entry, as the banco's). The strip,
  the card, Intensità and the bottom bar are hidden while the moviola is open.
- The sala remembers the last reel shown by name in `localStorage['rawcinema.reel']`; everything else stays in
  IndexedDB, whose schema is at version 2: the `drafts` store (keyed by look id, or `originale` for the frame with no
  look) holds the banco's working copies, so that a page Android discards comes back with them. Another window still
  holding an older version blocks the upgrade; the app then says "Chiudi le altre finestre di rawCinema e riapri"
  (`src/data/db.ts`).
- White balance (`src/domain/dcp/cameraTransform.ts`) follows the DNG method: the camera neutral of the chosen
  temperature and tint gives the transform; the gains from the as-shot balance (the decode already applied it) divided
  by the smallest gain go into the camera matrix, and log2 of the smallest gain into the baseline exposure offset. A
  pixel the sensor clipped stays neutral but comes out slightly below white. It belongs to the open photo, is not
  stored in a look and needs a camera profile. `tests/gpu/whiteBalance.test.mjs` checks the gains on the GPU with a
  synthetic profile. It is not measured against Lightroom (`docs/notes/2026-12-fidelity.md`).
- Vite `base` is `/rawCinema/`; `libraw-wasm` is excluded from `optimizeDeps` and workers use ES module format.
- Real files are read only through the git-ignored `tools/local.json` (shape in `tools/local.example.json`: `rniDir`,
  `presetsDir`, `dcpPath`, `samplesDir`, and the optional `phoneJpegPath` and `phoneDngPath`, a phone JPEG and the DNG
  of Samsung's Expert RAW mode, for the e2e step `phone-files`; the locations are listed above). Tests that need them
  skip themselves when it is missing, so `npm test` passes on a clean clone. Never copy those files or text from them
  into the repository.

## What the project is

A personal app for editing RAW photos on the phone with cinematic "look" presets: open a RAW file, apply a look,
refine it with sliders, export. It is for the owner's own use and free customisation, not for distribution and not a
Lightroom competitor. `rawCinema` is a placeholder name.

## Fixed constraints

- Target device is a Samsung Galaxy S25 Ultra (Android). Convenient editing on the phone is the point of the app.
- Source files are Sony ARW from an Alpha a6700. The RAW compression setting in use is not yet known.
- The platform is open: installable web app with LibRaw compiled to WebAssembly, or native Android app. It does not
  have to be a static web app. Present the approaches with a recommendation and let the user choose.

## Looks to ship: the user's own "RNI CINEMA" presets

The looks to carry into the app are the user's own Lightroom preset group "RNI CINEMA · Fotografia d'autore"
(36 presets on 2026-12-16, to be extended), not the 24 older looks of `../photoManual`.

- Presets (Lightroom cloud sync folder, file names are random ids, name and group are inside each file):
  `%LOCALAPPDATA%\Adobe\Lightroom CC\Data\<id>\cr_settings`. A zip export also sits in the folder below.
- Base profiles (purchased "RNI All Films 5 - Pro"): `~/Documents/Adobe/Lightroom RNI/RNI All Films 5 - Pro (extracted)`.
  Do not copy these purchased files into the repository; the app is for personal use only.
- Each preset has two layers: the user's sliders in plain text, and a reference by name and UUID to an RNI profile.
  The RNI profile holds its own sliders (exposure, highlights, HSL, tone curve) plus a 32x32x32 colour table.
- The colour table is readable outside Lightroom: `spikes/decode_rni_table.py` decodes it (checked on one profile).
  Still unverified: table axis order, and how closely non-Adobe maths can match Lightroom's sliders. Compare against
  a Lightroom export of the same RAW before claiming a match.

Photos reach the phone gallery as ARW through Sony's Creators' App; the app only needs to open files from the gallery.

## Decisions (2026-12-16)

- App shape, chosen by the user: "sala di proiezione" (a strip showing the opened photo rendered in every look, each
  look with a cinephile card) + "banco di sviluppo" (full editor: pick any RNI film profile, all sliders, save new
  looks) + "fotogramma" (cinema-style export: wide crop, bars, caption).
- Platform, chosen by the user: installable web app like `../pawfolio` (React, TypeScript, Vite, GitHub Pages), RAW
  decoding in the browser. Wrapping it as an Android app later stays possible. Revisit only if the spike shows the
  phone browser is too slow or runs out of memory on an a6700 ARW.
- Because GitHub Pages is public, RNI profiles and the user's presets are imported on the device by the user and
  stored there; they are never part of the repository or the site.
- Renunciation accepted by the user (2026-12-16): no lens corrections (distortion, vignetting, chromatic
  aberration) for now. Photos may look slightly warped or dark-cornered next to Lightroom. Revisit after seeing the
  real effect with the user's lenses; do not treat it as a bug in the meantime.
- Export must be full resolution. The user's camera is set to 4:3: Lightroom shows 5504x4128, the ARW holds
  6240x4168. The app follows the camera's aspect ratio by default (Claude's call, see the design).
- `samples/` also holds the user's Lightroom reference exports (`<photo>-<look>.jpg`); their embedded XMP lists
  every develop setting used, including crop, base profile and lens profile. Base (unedited) exports still missing.
- Design: `docs/superpowers/specs/2026-12-16-rawcinema-design.md`.
- Fidelity: get as close to Lightroom as practical, but an identical result is not required.
- Build order: engine, sala di proiezione, banco di sviluppo, fotogramma. The design's "Stages" section lists the
  fotogramma before the banco (a Claude's call there); on 2026-12-19 the user chose to build the banco first. Stage 1 (engine) is built.
- Sample ARW files for the spike live in `samples/` (git-ignored).

## Decode spike on the PC (2026-12-16)

`spikes/decode-arw` opens the four sample a6700 ARW files with `libraw-wasm` 1.6.0 in headless Chromium on this PC
(serve the repository root with `python -m http.server 8765 --bind 127.0.0.1`, then
`node run.mjs http://127.0.0.1:8765/spikes/decode-arw/index.html DSC01985.ARW`).

- All four files decode (model read as "Sony ILCE-6700", 6240x4168).
- It works without the cross-origin isolation headers, i.e. as GitHub Pages serves files, so that worry is closed.
  `coi.html` (with `coi-serviceworker`) also works and turns isolation on, but is not required.
- Times on the PC: half size about 0.5-0.7 s, full size about 1.1-1.9 s (bilinear) and 1.9-3.4 s (AHD).
- The spike page was published at https://mosk0vich314.github.io/rawCinema/spikes/decode-arw/ until 2026-12-17; the
  URL no longer works because the workflow deploys only the app's `dist/`.
- libraw-wasm 1.6.0 ignores `gamm` unless it has all six entries (its typings say two) and then keeps LibRaw's BT.709
  output curve; the decoder passes `[1, 1, 0, 0, 0, 0]` for linear output (found in Task 11-D, see
  `docs/notes/2026-12-fidelity.md`).
- LibRaw's `adjust_maximum_thr` (default 0.75) lowers the white level to the brightest value in the frame when that
  is above 75 % of the white level, which brightens a photo with no clipped pixel; Adobe keeps the camera's white
  level. The decoder passes `adjustMaximumThr: 0` (the name libraw-wasm 1.6.0 reads) to keep it (Task 11-D, same note).
- Phone result (2026-12-16, Galaxy S25 Ultra, Brave, one file DSC02149.ARW at ISO 400, from the user's screenshot):
  half size 699 ms open + 869 ms process (first run, includes loading the library); full size AHD 3155 ms;
  full size bilinear 2450 ms; all three completed. The web platform is confirmed. Not measured: peak memory, and
  behaviour once the GPU rendering pipeline is added on top.

## Agreed order of work

Status (2026-12-17): steps 1 to 3 are done, and Stage 1 of the plan (`docs/superpowers/plans/2026-12-16-stage1-engine.md`:
engine, bare screen, full-resolution export) is built. `main` was fast-forwarded to `stage1-engine` and both were
pushed on 2026-12-17; the deploy workflow ran and the live page loads without errors. The app has not been checked on
the phone yet (plan Task 13, steps 3 and 4, need the user's report: import time, time to first preview, whether the
full-size export completes, how it looks next to Lightroom). The working ledger of the plan's execution, with every
review outcome and deferred item, is in the git-ignored `.superpowers/sdd/2026-12-16-stage1-engine/progress.md`.
Task 11 part B (tuning against Lightroom) waits for the user's unedited ("base") exports; until then the look results in
`docs/notes/2026-12-fidelity.md` are provisional and nothing in `src/engine/tuning.ts` has been tuned. Stages 2 to 4 of
the spec (Sala di proiezione, Fotogramma, Banco di sviluppo) each get their own plan.

1. Done: finish the brainstorming (superpowers:brainstorming), starting from the open usage question in `HANDOFF.md`.
2. Done for time, not for memory: before any UI work, run a spike: decode a real a6700 ARW on the S25 Ultra and
   measure time and memory (time measured on the phone, see the decode spike above; peak memory is an open item).
3. Done: write the design doc in `docs/superpowers/specs/`, get approval, then write the implementation plan.
4. Open: only after the editor's controls are decided, re-research the cinematic looks so that each one is expressed
   in parameters the editor really has.

## Stage 2 (2026-12-18)

The sala di proiezione was designed with the user through mockups (`docs/design/stage2/`). User's choices: a film
strip under the photo and the look rising from the bottom when the strip rests ("bagno di sviluppo"); strip attached
to the photo, card below, bottom bar; appearance "Sala buia" (near black, amber accent, serif titles); a list of
reels (look groups) opened from the bottom bar; no per-photo adjustments in this stage. On 2026-12-18, after the first phone trial, the user chose a
"wet" dip from the mockup `docs/design/stage2/06-bagno.html` (variant C: rippling surface, bright meniscus, the part
just out of the bath darker and glossy until it dries), painted by `src/ui/sala/dipPaint.ts`. Also on 2026-12-18 the user chose the start screen from
`docs/design/stage2/07-avvio.html` (variant C, "lo schermo spento": before a photo is open the sala is already there
with the lights off, a dark screen that opens the picker, an empty strip, the reel in the card's place, "Libreria" in
the bottom bar; the import panel is the library, three steps with marks, shown by itself while no look is stored).
For the later banco di
sviluppo the user wants every control, each slider themed to its parameter. Design:
`docs/superpowers/specs/2026-12-18-stage2-sala-design.md` (approved). Plan:
`docs/superpowers/plans/2026-12-18-stage2-sala.md` (it needs Node, and the PC EMP-5CG63222CR has none).

Status (2026-12-18): the first pass of Stage 2 (plan Tasks 1 to 10) is built on branch `stage2-sala`, not merged and
not pushed: the sala screen has replaced the Stage 1 bare screen, and `npm run e2e` passes with the real files on
Berserker314. It awaits the phone trial (plan Task 11): the user reads the strip timings off the phone (tap the name
"rawCinema" at the top) and reports them. `FRAME_CAP = 120` kept frames (`src/engine/thumb/frameQueue.ts`) is
provisional until that readout; a title-only mode for very large reels is decided then. With the film shelf
(2026-12-19, below) the large RNI families are no longer rendered on the strip, so `FRAME_CAP` concerns only the
cinema reels and the title-only mode is no longer needed for those families. The working ledger is the git-ignored
`.superpowers/sdd/2026-12-18-stage2-sala/progress.md`.

## Stage 3 (2026-12-19)

The banco di sviluppo is a mode of the sala screen: the photo stays on the same canvas and photo session, the strip is
replaced by seven sections (Pellicola, Luce, Colore, Bande, Curve, Viraggio, Effetti) with every slider themed to its
parameter, and the edit is a draft of the look on the photo that is saved as a new look or over an own look. Design:
`docs/superpowers/specs/2026-12-19-stage3-banco-design.md`. Plan: `docs/superpowers/plans/2026-12-19-stage3-banco.md`.

Status (2026-12-19): stage 3 (plan Tasks 1 to 12) is built on branch `stage3-banco`, merged into `main` and deployed
on 2026-12-19. The findings of the final review of the whole branch were fixed on the same
day (report in the git-ignored `.superpowers/sdd/2026-12-19-stage3-banco/final-fix-report.md`). It awaits the phone
trial (plan Task 13); nobody has looked at the banco on the phone. The working ledger is the git-ignored
`.superpowers/sdd/2026-12-19-stage3-banco/progress.md`.

## The film shelf (2026-12-19)

The RNI preset groups that are film stocks, not films, leave the strip for a shelf: "Bobine" lists only the cinema
reels, and with a photo open "Scaffale" in the bottom bar opens the sheet "Scaffale delle pellicole", one fold-out
family per group and a box per stock. The user chose variant A of `docs/design/stage2/09-scaffale.html`: a stock
picked on the shelf replaces the look on the photo and shows a film-box label instead of the card. Design:
`docs/superpowers/specs/2026-12-19-scaffale-design.md`. Plan: `docs/superpowers/plans/2026-12-19-scaffale.md`.

A group is a reel when one of its looks carries a year or was created in the app (`isReelGroup` in
`src/domain/look/reels.ts`); every other group is a shelf family. An imported look counts by the year of its imported
record (`importedOriginal`, when it has one), so a year typed onto a stock through the banco's "Aggiorna" leaves its
family on the shelf.

Status (2026-12-19): built on branch `scaffale`, merged into `main` and deployed on the user's request; not yet seen
on the phone. The working ledger
is the git-ignored `.superpowers/sdd/2026-12-19-scaffale/progress.md`.

### Stacking (2026-12-20)

With the switch "Sopra il look attuale" on in the shelf sheet, a stock picked on the shelf goes on top of the look on
the photo instead of replacing it: the sheet closes, the card stays, the strip is not dimmed and its frames are drawn
through the stock, a chip "sopra: <title>" (`OverChip`, button "Togli la pellicola sopra") sits above the card, and
the slider, now "Intensità pellicola", starts at 100 and mixes the stock over the look (0 is the look alone). The look
(or the banco's draft) stays at full strength. The export is named "<photo>-<look> + <stock>"; the banco title gets
the suffix " + <stock>", and the save sheet says the stock on top is not saved in the look. Design:
`docs/superpowers/specs/2026-12-19-sovrapposizione-design.md`. Plan:
`docs/superpowers/plans/2026-12-20-sovrapposizione.md`.

Limits: only two levels (a look, or a stock that replaced it, and one stock on top); the combination is not saved as a
look; exposure is summed, and grain and vignette are combined, over all layers; the stock's local-contrast controls
(texture, clarity, dehaze, highlights and shadows) read the blurred luminance maps of the base pass, not the look's
output, as the two layers of a look already do (`ensureMaps` in `src/engine/gl/renderer.ts` builds one pair of maps
from the base pass, kept until the base pass changes, and every adjust pass reads that pair); every render takes about
twice the passes.

Status (2026-12-20): built on branch `sovrapposizione`, merged into `main` and deployed on the user's request; not
seen on the phone. The working ledger is the git-ignored `.superpowers/sdd/2026-12-20-sovrapposizione/`.

## Developed photos (2026-12-20)

The app also opens photos that are already developed: a JPEG (the phone's standard mode) and, from a DNG it cannot
decode, the full-size JPEG preview the DNG holds (the phone's Expert RAW mode writes a JPEG XL DNG that LibRaw in
`libraw-wasm` 1.6.0 cannot read). `decodePhoto` in `src/engine/decode/decodePhoto.ts` is the one entry point: a JPEG
signature goes to the developed path, a TIFF is read first by `src/domain/photo/tiff.ts` (a DNG with an unreadable raw
compression goes straight to its preview), everything else goes to LibRaw first and falls back to the browser's own
decoder. The photo's `source` (`'raw' | 'developed' | 'preview'`) is kept by the session and given to every later
decode of the same photo, so that an export never comes from another source than the one on screen. Design:
`docs/superpowers/specs/2026-12-20-foto-sviluppate-design.md`. Plan:
`docs/superpowers/plans/2026-12-20-foto-sviluppate.md`.

How it works: the browser decodes the picture (`createImageBitmap`) and the pixels are read from a 2D canvas created in
Display P3 (sRGB where the browser gives only that), so the browser converts the file's own profile and no ICC profile
is parsed by the app. The 8-bit values are linearised through the sRGB curve into the engine's usual input (linear RGB,
16 bits, 3 values per pixel); the shaders do not change. The photo's camera is the matrix from linear P3 or sRGB to
ProPhoto with the flag `developed: true`, and the renderer applies no base curve when it is set. A DNG preview that
carries its own EXIF orientation keeps it, and the DNG's Orientation tag is used only when the preview has none;
transparent pixels are flattened onto white. `decodeDeveloped` needs the main thread (an image element gives the
upright size). Up to 60 megapixels (`DEVELOPED_MAX_PIXELS`) and 16384 pixels on the longer side
(`DEVELOPED_MAX_SIDE`, the GPU's texture limit) a photo keeps its size; a larger one is reduced by a whole factor and
the card says so, with its own sentence when only the side was too long (the unit tests cover the reduction). A JPEG
that declares more than 250 megapixels (`DEVELOPED_CEILING_PIXELS`) is refused before the browser decodes it; the
phone's 200 MP mode passes. The export fails if its decode is in another colour space than the preview's. The card
also says that the look is indicative, and the banco's Luce section says that the white of a developed photo is decided
in the file.

Limits: the looks were made for RAW files, so on a developed photo their result is indicative; the source has 8 bits,
so lifted shadows show steps sooner; there is no white balance for these photos (no camera profile, no as-shot
neutral); none of it is measured against Lightroom; peak memory on the phone is unmeasured (a 50 megapixel photo is
about 300 MB as 16-bit pixels beside the browser's bitmap).

Status (2026-12-20): built on branch `foto-sviluppate`, merged into `main` and deployed on the user's request; not seen
on the phone.

## Stage 4, the fotogramma (2026-12-20)

The export can take a cinema shape. Design: `docs/superpowers/specs/2026-12-20-fotogramma-design.md`. Plans:
`docs/superpowers/plans/2026-12-20-fotogramma-engine.md` (the engine) and
`docs/superpowers/plans/2026-12-20-fotogramma-schermo.md` (the screen). Sketches of the screen, three variants:
`docs/design/stage4/10-fotogramma.html`.

The engine: `src/domain/frame/frame.ts` turns the image's size and framing and a `FrameChoice` (format original, 16:9,
1.85:1, 2.39:1, 4:5 or 1:1; bars; caption; whole sensor; offset of the cut; size full, 3840 or 2048) into a layout in
whole pixels; `exportJpeg` takes `frame` and `caption`, renders the kept area in tiles, fills the bars with black and
draws the caption (the app's serif, one line, shrunk to fit). A format within 0.5 % of the framing's ratio is the
framing itself. A reduced size is made by area-averaging the whole decoded image on the CPU and rendering at scale 1.
With no frame or the neutral one the export is what it was. The vignette is centred on the kept area.
`tests/gpu/frame.test.mjs` covers bars, seams, the vignette's centre, reduced sizes and the caption.

The screen is "la moviola", variant B of the sketches, chosen by the user on 2026-12-20. "Esporta" in the sala's bottom
bar opens it as a mode of the sala (like the banco, with its own history entry, so the back button closes it): the photo
shows exactly the kept area (`session.setArea`) on a black stage of the file's shape, bars and caption where the export
puts them (the stage's shape, picture and caption come from the layout computed on the image at export resolution,
`FrameState.stage`, so that pixel floors fall as in the file; only the area drawn comes from the preview); a row of
gates between perforated edges picks the format; dragging the photo along the cut axis, or the slider "Posizione del
taglio", moves the cut; switches "Bande nere", "Didascalia" (the look's title and year, "LOOK + STOCK" with a stock on
top; disabled with no look and no stock) and "Tutto il sensore"; sizes "Piena", "4K", "Social", with the file's
estimated size; the moviola's own "Esporta" exports, shows the progress and the share button, and stays open. With
nothing chosen the export is exactly the one of before (no shape is passed). Format, bars, caption and size are
remembered in `localStorage['rawcinema.frame']`; the cut goes back to the centre and "Tutto il sensore" off for each
photo. Closing (top bar, back button, another photo) gives the sala its camera framing back.

The user asked on 2026-12-20 to go on without questions: apart from the choice of variant B, every choice in the
design is Claude's call and none is approved yet (formats 4:5 and 1:1, what "bars" means, the caption's text and place,
the sizes, the moviola's look). The caption on the stage keeps its true share of the file, about 9 px on a phone.

Status (2026-12-21): engine and screen built on branch `fotogramma`, merged into `main` and deployed on the user's
request; not seen on the phone.
The working ledgers are the git-ignored `.superpowers/sdd/2026-12-20-fotogramma-engine/` and
`.superpowers/sdd/2026-12-20-fotogramma-schermo/`.

## Open items

- The moviola, for the user to judge on the phone: its look; and the design's open calls (whether a caption without
  bars should sit over the picture instead of in an added band, whether the reduced sizes suit the user's sharing,
  where the caption sits in a very tall lower bar, whether it needs a minimum size in the file, which on the stage is
  about 9 px). Unmeasured on the phone: the time of a reduced export, and how the drag of the cut feels. The browser's
  JPEG encoder tints the one row of a bar next to the picture (chroma subsampling).
- The developed-photo side limit (16384) is above the 8192 this PC's headless Chromium reports as the GPU's largest
  texture; the phone's limit is unknown. Reading the limit from the GPU at the first open would settle it.
- The true Expert RAW decode (a JPEG XL DNG 1.7 with a gain table map, which Samsung and Lightroom apply) is a
  separate project and starts with a spike: a JPEG XL decoder in the browser, then the gain table map in the engine.
  Until then Expert RAW files open through their JPEG preview.
- Phone checks for developed photos (the spec's last section): time to open and to export a 50 megapixel preview, peak
  memory, whether the phone's browser opens HEIC, and how the looks read on Samsung's already sharpened and
  tone-mapped JPEGs.
- Saving a stock-on-look combination as a look needs its own design. The strip's fluidity with a stock on top (about
  twice the passes per frame) is to be checked on the phone.
- Task 11 part B (tuning against Lightroom) waits for the user's unedited ("base") exports and the calibration
  exports proposed in `docs/notes/2026-12-fidelity.md` (Task 11-E: 15 files, names and settings listed there; the
  comparison tool already reads them).
- Phone check (2026-12-17, user's estimates by eye on the S25 Ultra): import fast, preview about 1.5 s, full-size
  export about 3 to 4 s and completed. Still unchecked: peak memory, one portrait (rotated) file, the export next to
  Lightroom's.
- Presets without a film profile and without a year (RNI's 55 toolkit presets, "Fade +1" and the like) are
  corrections, not looks (the user's distinction): stored, left out of the look menu, and not yet applicable on top
  of a look. Deciding how they are applied belongs to the editor stage.
- Before the first push, unpushed history was rewritten (user's approval) to remove values copied from real files
  from test fixtures and the plan; local branches `backup/pre-rewrite-main` and `backup/pre-rewrite-stage1` keep the
  old history and must never be pushed. Still public, pending the user's decision: one sample photo's white-balance
  multipliers and "As Shot" values (plan, `cameraTransform.test.ts`) and photo file names in the fidelity notes.
- White balance (temperature and tint, in the banco's Luce section) is built but unmeasured: the DNG method has not
  been compared with Lightroom, and it is untested on the phone (`docs/notes/2026-12-fidelity.md`). Whether the
  chosen balance should be remembered per photo is not decided; it resets when another photo is opened.
- One camera profile per camera model is stored: importing a second `.dcp` for the same model replaces the first.
- A draft on a stock from the shelf is not marked on the shelf's boxes; it is seen only when the stock is put on the
  photo again (its label then says "· modificato").
- The card credits whose third label is "Emulsione:" are parsed only after the presets are imported again: looks
  already stored keep the card they were imported with.

## Related repositories (siblings of this one)

- `../photoManual`: React + Vite PWA holding 24 cinematic looks with slider recipes and 6 Lightroom film profiles
  (`src/data/manual.json`, generated by `extract.py` from `Photo_Manual.pdf`). These looks were produced with an
  older AI model and are to be re-checked, not copied as they are. See its `README.md` and `CLAUDE.md`.
- `../pawfolio`: reference for the stack of the user's recent apps (React 19, Vite 7, TypeScript, vite-plugin-pwa,
  Vitest, Playwright e2e, IndexedDB via idb, GitHub Pages).

## Repository

Public repository `Mosk0vich314/rawCinema` (created 2026-12-16 with the user's approval), GitHub Pages enabled on
`main`. Everything committed is public: no photos, no RNI files, no user presets.
