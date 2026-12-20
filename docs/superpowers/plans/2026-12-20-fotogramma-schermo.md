# Fotogramma, the Screen ("la moviola"): Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** "Esporta" in the sala opens the moviola, where the user sees the photo in its cinema shape, chooses format,
bars, caption, size and position, and exports.

**Architecture:** The moviola is a mode of the sala like the banco. The photo session learns to draw a chosen area of
the image (the kept source, with the vignette centred on it through a new `Renderer.setCrop`); a `FrameStage` wraps
the photo in a black stage of the file's shape with the caption as text; `useFrame` holds the choice, remembers it,
and computes the layout from the preview with `layoutFrame`; the export passes the choice to the existing shaped
export.

**Tech Stack:** React 19, TypeScript, WebGL2, Vitest (jsdom, Testing Library as the existing UI tests use it),
Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-20-fotogramma-design.md`, section "The screen" (binding), and the sketch
`docs/design/stage4/10-fotogramma.html`, variant B.

## Global Constraints

- Italian strings exactly: top bar button "‹ Sala" (accessible name "Torna alla sala") and title "Fotogramma";
  radiogroup "Formato" with radios "Originale", "16:9", "1.85", "2.39", "4:5", "1:1"; slider "Posizione del taglio";
  switches "Bande nere", "Didascalia", "Tutto il sensore"; hint "Senza un look non c'è didascalia."; radiogroup
  "Dimensione" with radios "Piena", "4K", "Social"; size line "circa <width> × <height>" (the multiplication sign
  U+00D7 between spaces); button "Esporta".
- `localStorage['rawcinema.frame']` holds JSON `{ format, bars, caption, size }`; anything unreadable or with unknown
  values falls back to the neutral choice field by field.
- With the neutral choice the moviola's export is exactly the export of before (same call as with no shape). An ARW
  and the sala outside the moviola render exactly as before; existing unit, GPU and e2e tests keep passing (the e2e
  export steps gain the second tap on "Esporta").
- The look of the screen follows the app's CSS variables and classes in `src/ui/sala/sala.css` and
  `src/ui/banco/banco.css` (near black, amber accent `--sala-amber` or its real name there, serif titles); touch
  targets at least 44 px; text at least 12 px; nothing cut or overlapping at 360 px width; `prefers-reduced-motion`
  respected (no new animation is required).
- No user photo or value from one in the repository; never print or copy the contents of `samples/` or
  `tools/local.json` (the e2e test may open the files they name).
- English code, comments and commits; comment and Markdown lines at most 120 characters; commit after each task with
  an imperative subject written for that work and your model's `Co-Authored-By` trailer; never push.
- Checks: `npm test`, `npm run typecheck`; Task 1 also `npm run test:gpu`; Task 3 also `npm run test:gpu` and
  `npm run e2e`.

## Review Focus

1. Leaving the moviola (back button, "‹ Sala", opening another photo, an export finishing) must leave the sala's photo
   drawn on the camera framing again, with the strip and the card as they were (Task 3).
2. The preview must show what the export writes: same kept area, same bars, caption in the same band (Task 3 e2e
   compares the stage's shape with the exported file's).
3. Dragging must never move the cut outside the photo, and must not fight vertical page scroll when the cut axis is
   horizontal (Task 2, Task 3).
4. A stored choice from an older version, or garbage in localStorage, must not break the screen (Task 2).
5. A context loss or an export while the moviola is open must bring back the framed preview, not the unframed one
   (Task 1, Task 3).

---

### Task 1: The session draws a chosen area

**Files:**
- Modify: `src/engine/gl/renderer.ts` (+ `renderer.test.ts` if it covers the interface), `src/ui/sala/usePhotoSession.ts`
  and its test, `src/ui/sala/PhotoStage.tsx` and its test, `src/harness/main.ts`, `tests/gpu/frame.test.mjs`.

**Interfaces (Produces):**
- `Renderer.setCrop(crop: Crop): void`: changes the framing the vignette is centred on, without a new upload and
  without rebuilding the blurred maps (they do not depend on the crop; verify in `ensureMaps` and say so in the
  report); throws like the other setters when no image is set; survives a context restore (the restored renderer
  uses the last crop set).
- `PhotoSession.area: Crop | null` and `PhotoSession.setArea(area: Crop | null): void`: the area of the preview image
  that `draw` renders, in preview pixels; null: the image's own crop, as today. `setArea` sets the renderer's crop to
  the area (or back to the image's crop); the caller redraws. A new photo resets it to null. The preview rebuilt after
  an export keeps the area that was set. The canvas takes the area's aspect.
- `PhotoStage` gains `pressDisabled?: boolean` (no compare on press) and `onDrag?: (dx: number, dy: number, size: {
  width: number; height: number }) => void` (pointer movement since the last event, in CSS pixels, with the photo's
  displayed size; pointer capture; `touch-action` set so that the browser does not scroll along the axis given by a
  new prop `dragAxis?: 'x' | 'y'`), and redraws when `session.area` changes, at most once per animation frame, without
  a dip.

- [ ] **Step 1: Failing tests.** Unit: `setArea` then `draw` renders the area's rectangle (mocked renderer receives
  the view of the area and `setCrop(area)`); `setArea(null)` restores the image's crop; opening another photo resets
  the area; the preview rebuilt after an export gets `setCrop` with the kept area before the draw; `PhotoStage` with
  `pressDisabled` never draws the compare recipe; `onDrag` receives deltas between pointer events and stops after
  pointer up or cancel; an area change redraws once.
  GPU (harness call `renderWithCrop` or similar): rendering area A of an image after `setCrop(A)` equals, pixel for
  pixel, rendering A after `setImage` with `crop: A`, with a recipe that has a strong vignette and clarity; and a
  context loss and restore keeps the crop.
- [ ] **Step 2: Run** the touched unit tests - Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run test:gpu` - Expected: pass, earlier tests unchanged.
- [ ] **Step 5: Commit.**

### Task 2: The moviola's parts

**Files:**
- Create: `src/ui/fotogramma/useFrame.ts`, `src/ui/fotogramma/Moviola.tsx` (`MoviolaTopBar` and `Moviola`),
  `src/ui/fotogramma/FrameStage.tsx`, `src/ui/fotogramma/fotogramma.css`, and tests beside them.

**Interfaces:**
- Consumes: `FrameChoice`, `FrameFormat`, `FRAME_FORMATS`, `NEUTRAL_FRAME`, `layoutFrame`, `FrameLayout`,
  `captionText` from `src/domain/frame/frame.ts`.
- Produces:

```ts
// useFrame.ts
export interface FrameState {
  choice: FrameChoice
  /** Layout on the preview image; null without a preview. */
  layout: FrameLayout | null
  /** The file's size at export, estimated from the preview (exact for a developed photo). */
  fileSize: { width: number; height: number } | null
  /** Which axis the format cuts on this photo, or null when nothing is cut. */
  cutAxis: 'x' | 'y' | null
  hasMoreSensor: boolean
  /** Sizes that would not reduce the file. */
  disabledSizes: (3840 | 2048)[]
  set(patch: Partial<FrameChoice>): void     // a new format resets offset to 0; stores format, bars, caption, size
  /** Moves the cut by a displayed distance: dx, dy in CSS pixels on a photo displayed at size. Clamped to -1..1. */
  drag(dx: number, dy: number, size: { width: number; height: number }): void
}
export function useFrame(image: { width: number; height: number; crop: Crop; full?: { width: number; height: number } | null; scale: number } | null, hasCaption: boolean, photoKey: unknown): FrameState
export function readStoredFrame(): Pick<FrameChoice, 'format' | 'bars' | 'caption' | 'size'>
// Moviola.tsx
export function MoviolaTopBar(props: { onClose: () => void }): JSX.Element
export function Moviola(props: { frame: FrameState; hasCaption: boolean; busy: boolean; status: ReactNode; onExport: () => void }): JSX.Element
// FrameStage.tsx: the black stage of the file's shape; children (the photo) sit in the picture's rectangle; the
// caption is text in its band. Without a layout it renders children alone.
export function FrameStage(props: { layout: FrameLayout | null; caption: string | null; maxHeight: string; children: ReactNode }): JSX.Element
```

`image.scale` is how many export pixels one preview pixel stands for (2 for a half-size RAW preview; for a developed
photo `full.width / width`): `fileSize` is the layout computed on the image scaled up by it (for a developed photo on
`full` with the crop scaled), with the chosen size. `photoKey` changing resets offset to 0 and `fullSensor` to
false. `choice.caption` stays as stored even when `hasCaption` is false; the switch then shows off and disabled with
the hint. `drag`: a movement of the photo by its whole displayed length along the cut axis moves the offset by 2 /
(1 - kept share of the framing along that axis), sign so that the picture follows the finger; with nothing cut it
does nothing.

- [ ] **Step 1: Failing tests** (Testing Library, as `src/ui/banco/Banco.test.tsx` does):
  - `readStoredFrame`: nothing stored gives the neutral four fields; valid JSON is read; an unknown format, a size
    of 1234, a string for bars, broken JSON: each bad field falls back alone.
  - `useFrame` on `{ width: 3120, height: 2084, crop: { left: 184, top: 10, width: 2752, height: 2064 }, scale: 2 }`:
    neutral: `cutAxis` null, `fileSize` 5504x4128, `hasMoreSensor` true, `disabledSizes` []; set 2.39:1: `cutAxis
    'y'`, layout source 2752 wide, `fileSize` 5504x2303 within 2; set size 3840 with bars: `fileSize` 3840x2880;
    a 1000x800 image with scale 1: both sizes disabled; `set({ format })` resets offset; a new `photoKey` resets
    offset and `fullSensor`; `set` writes the four fields to localStorage and not offset or fullSensor; `drag` on
    2.39:1 by the full displayed height downwards moves the offset to its clamp, by a tenth moves it proportionally,
    and with 'original' does nothing.
  - `Moviola`: the radiogroup "Formato" has the six radios and reflects `choice.format`; clicking "2.39" calls
    `set({ format: '2.39:1' })`; the three switches and the size radios call `set`; "Didascalia" is disabled with
    the hint when `hasCaption` is false; "Tutto il sensore" is absent when `hasMoreSensor` is false; the slider
    "Posizione del taglio" appears only with a `cutAxis` and maps -100..100 to offset; disabled sizes are disabled;
    the size line reads "circa 5504 × 2303"; "Esporta" calls `onExport` and is disabled when `busy`; `status` is
    rendered.
  - `FrameStage`: with a layout whose canvas is 400x300 and picture `{ x: 0, y: 66, width: 400, height: 167 }` the
    stage's style carries aspect ratio 400 / 300 and the picture box the percentages of the rectangle; the caption
    text is present when the layout has a caption and absent otherwise; without a layout only the children render.
- [ ] **Step 2: Run** `npx vitest run src/ui/fotogramma` - Expected: FAIL.
- [ ] **Step 3: Implement**, following the sketch's variant B for the look: top bar like `BancoTopBar`'s; the gates
  between two perforated edges as the film strip has (reuse its CSS for the perforations if it is a class); each gate
  a button holding an outlined shape of its ratio and its name; switches as the shelf's switch
  (`button role="switch"`); the sizes as a segmented radiogroup; the amber button. The caption text in `FrameStage`
  uses the serif, upper case, letter-spacing 0.22 em, colour `#d8d4cc`, sized by the layout's `textHeight` relative
  to the stage (container query units or a measured size), one line, shrunk or clipped rather than wrapped.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck` - Expected: pass, output without new warnings.
- [ ] **Step 5: Commit.**

### Task 3: The moviola in the sala, end to end

**Files:**
- Modify: `src/ui/sala/Sala.tsx` and `Sala.test.tsx`, a new `src/ui/sala/useMoviola.ts` (the history entry, modelled
  on `useBanco.ts`'s), `tests/e2e/smoke.mjs`, `tests/e2e/update.mjs` if it exports, `CLAUDE.md`, the spec's status.

**Interfaces:**
- Consumes: Task 1 (`session.setArea`, `PhotoStage`'s `pressDisabled`, `onDrag`, `dragAxis`), Task 2 (`useFrame`,
  `Moviola`, `MoviolaTopBar`, `FrameStage`), `captionText`, and `session.exportJpeg(recipe, title, hooks, shape)`.

Behaviour: the bottom bar's "Esporta" opens the moviola (disabled as today while busy); the moviola replaces what the
banco replaces (strip, card, Intensità, bottom bar; sheets closed), with `MoviolaTopBar` in the header's place. While
it is open the session's area is the layout's source (set whenever the layout's source changes) and the photo is
wrapped in `FrameStage` with `maxHeight '44dvh'`, `pressDisabled`, and `onDrag`/`dragAxis` from `useFrame`. Closing
(top bar, the phone's back button, or another photo opened) sets the area back to null and redraws. The moviola's
"Esporta" runs the existing `onExport` logic with `shape = { frame: choice, caption }` where `caption =
captionText(title, year)`, title as the export's title today (look, "look + stock", or the stock alone) and year the
applied look's (null when only a stock gives the title); with the neutral choice and caption off, no shape is passed
at all. `hasCaption` is whether that title exists. The export's progress, "JPEG pronto: …" and "Condividi il JPEG"
are passed to the moviola as `status`. After an export the moviola stays open and the framed preview comes back. The
banco and the moviola cannot be open together.

- [ ] **Step 1: Failing tests** in `Sala.test.tsx` (follow its existing helpers and mocks): "Esporta" opens the
  moviola and does not export; the strip, card, Intensità and bottom bar are gone and come back on "‹ Sala" and on
  `history.back()`; choosing "2.39" sets the session's area to a rectangle of that ratio and closing sets null; the
  moviola's "Esporta" with nothing chosen calls `session.exportJpeg` exactly as the old button did (no shape); with
  "2.39" and "Didascalia" on a dated look it passes `frame.format '2.39:1'` and the caption "TITLE · YEAR" in upper
  case; on "Originale" with no stock "Didascalia" is disabled; with a stock on top the caption is "LOOK + STOCK ·
  YEAR"; opening another photo while the moviola is open closes it; the stored choice is applied when the moviola
  opens again.
- [ ] **Step 2: Run** - Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: e2e.** In `smoke.mjs` every existing export goes through the moviola (tap "Esporta", then the
  moviola's "Esporta", then back to the sala where the step continues) with unchanged assertions on the file. Add a
  step `fotogramma` after `export-first-look`: open the moviola, screenshot `moviola.png`; choose "2.39", "Bande
  nere" and "Didascalia"; the stage's box has the photo's own aspect within 1 % and the photo's box about 2.39;
  the caption text is visible; screenshot `moviola-bande.png`; export: the file's name ends in ` 2.39.jpg`, its
  width and height are the framing's, its top rows are black and its middle is not (decode it in the page); choose
  "Social" without bars: the exported long edge is 2048; reload the page, open the photo and the moviola: "2.39" is
  still chosen; back in the sala the strip and the card are there. Check at a 360 px wide viewport that the gates,
  the switches and the button do not overlap or leave the screen.
- [ ] **Step 5: Notes.** `CLAUDE.md`: layout bullet (`src/ui/fotogramma`, `useMoviola`), the e2e sentence, the "Stage
  4" section rewritten to say the screen is built (variant B, what it does, `rawcinema.frame`), status "built on
  branch `fotogramma`, not merged, not pushed, not seen on the phone", and the open item about the screen replaced
  by what the user still has to judge (the look of the moviola, the calls listed in the spec). Spec status line.
- [ ] **Step 6: Run** `npm test`, `npm run typecheck`, `npm run test:gpu`, `npm run e2e` - Expected: all pass; report
  the step list.
- [ ] **Step 7: Commit.**
