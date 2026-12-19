# Banco di sviluppo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the banco di sviluppo, a mode of the sala screen in which the user changes every control of the look on the open photo, sets the photo's white balance, picks the film profile, and saves the result as a new or updated look.

**Architecture:** The banco edits a *draft* (a working copy of a look) kept per look id in React state and mirrored to a new IndexedDB store. A draft turns into an ordinary `Look`, so the existing `buildRecipe` and renderer draw it; the photo stays on the sala's canvas and photo session. White balance is a per-photo camera transform derived from the stored `.dcp`, with the gains folded into the camera matrix. Controls are described once in a catalogue that the sections render with one themed slider component.

**Tech Stack:** React 19, TypeScript, Vitest (jsdom, fake-indexeddb as already used), WebGL2 renderer (unchanged), idb, Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-19-stage3-banco-design.md` (mockup `docs/design/stage2/08-banco.html`). Parent: `docs/superpowers/specs/2026-12-16-rawcinema-design.md`.

## Global Constraints

- Italian interface; code, comments, commit messages and docs in English. Commit after every task with an imperative subject.
- Never commit or copy any purchased RNI file, user preset, `.dcp`, photo, or value taken from them; tests use synthetic data (`src/data/files.testutil.ts`, `src/domain/dcp/dcp.testutil.ts`).
- "Sala buia" look: use the `--sala-*` variables of `src/ui/sala/sala.css`; system fonts; nothing fetched at run time.
- Phone first: 412 CSS px wide, touch targets at least 44 px, `env(safe-area-inset-bottom)` respected, no page scroll (only the banco's control area scrolls).
- During the full-size export no other WebGL context is alive (unchanged stage 2 rule).
- `prefers-reduced-motion` respected; every control has an accessible name and works from the keyboard.
- No unsaved edit is ever dropped without the user asking ("Annulla tutto" confirmed, or saved).
- Checks before each commit: `npm test`, `npm run typecheck`. `npm run e2e` in Tasks 11 and 12.
- Push nothing; `main` is deployed on push and only the user asks for it.

## Review Focus

1. The page is discarded by Android while the file picker or share sheet is open: on restart the drafts are back and the sala marks the look "· modificato" (Task 3 test, Task 11 test).
2. A look saved with no film profile and no year must appear on the strip (Task 2 test on `isCorrection`, Task 10 test).
3. White balance with sensor-clipped channels: clipped pixels stay neutral, no magenta or cyan highlights (Task 4 test).
4. A draft whose film profile was removed or replaced by a later import: the banco opens, shows "Profilo pellicola mancante", and still saves (Task 6 test).
5. Dragging a slider must not scroll the control area sideways or trigger the browser's back gesture, and a vertical scroll that starts on a slider must not change its value (Task 7 test for the pointer rule).

---

### Task 1: Control catalogue

**Files:** Create `src/domain/banco/controls.ts`, `src/domain/banco/controls.test.ts`.

**Interfaces — Produces:**

```ts
export type TrackId = 'temperature' | 'tint' | 'light' | 'contrast' | 'highlights' | 'shadows' | 'whites' | 'blacks'
  | 'vibrance' | 'saturation' | 'hue' | 'bandHue' | 'bandSaturation' | 'bandLuminance' | 'amount' | 'neutral'
export interface Control { key: string; label: string; min: number; max: number; step: number; neutral: number; decimals: number; signed: boolean; track: TrackId }
export type SectionId = 'pellicola' | 'luce' | 'colore' | 'bande' | 'curve' | 'viraggio' | 'effetti'
export const SECTIONS: { id: SectionId; label: string }[]            // order and labels of the spec
export const BANDS: { id: string; label: string; color: string }[]   // Red..Magenta, Italian labels, mockup colours
export const GRADE_ZONES: { id: 'Shadow' | 'Midtone' | 'Highlight' | 'Global'; label: string }[]
export function controlsOf(section: SectionId): { group: string | null; controls: Control[] }[]  // luce (Tono only), colore, effetti, curve
export function bandControls(band: string): Control[]                // Tonalità, Saturazione, Luminanza of one HSL band
export function gradeControls(zone: string): Control[]               // hue 0..360, saturation 0..100, luminance -100..100
export const GRADE_SHARED: Control[]                                 // Fusione (neutral 50), Bilanciamento
export function sectionOfKey(key: string): SectionId                 // which section a crs key belongs to
export function formatValue(c: Control, v: number): string           // Lightroom's sign and decimals, comma as decimal mark
```

Keys and ranges are the spec's "Sections and controls" list and `layerFromSettings` (`src/domain/recipe/layer.ts`): grade keys are `SplitToningShadowHue/Saturation`, `ColorGradeShadowLum`, `ColorGradeMidtoneHue/Sat/Lum`, `SplitToningHighlightHue/Saturation`, `ColorGradeHighlightLum`, `ColorGradeGlobalHue/Sat/Lum`. Neutral values: 0 except `GrainSize` 25, `GrainFrequency` 50, `PostCropVignetteMidpoint` 50, `PostCropVignetteFeather` 50, `ColorGradeBlending` 50. `Exposure2012`: -5..5, step 0.05, 2 decimals. Flag `ConvertToGrayscale` belongs to section colore (not a `Control`).

- [ ] Test first: every key read by `layerFromSettings` except the parametric split points and the point curves is produced by exactly one of `controlsOf`/`bandControls`/`gradeControls`/`GRADE_SHARED` (collect the keys by calling `layerFromSettings` with a `Proxy` on `values` that records the names asked for); `sectionOfKey` agrees; `formatValue` gives `'+0,30'` for exposure 0.3, `'−24'` (U+2212) for -24, `'0'` for 0, `'180'` for an unsigned hue.
- [ ] Run it, see it fail; implement; run, pass; commit "Add the catalogue of the banco's controls".

### Task 2: Drafts and look rules

**Files:** Create `src/domain/banco/draft.ts`, `draft.test.ts`. Modify `src/domain/look/look.ts` (+ its test).

**Interfaces — Produces:**

```ts
// look.ts
export interface Look { /* existing */ importedOriginal?: Omit<Look, 'importedOriginal'> }   // kept at the first update of an imported look
export const isCorrection: (look: Look) => boolean   // now false for origin 'created'
export const OWN_GROUP = 'I miei look'
// draft.ts
export const ORIGINALE = 'originale'                  // draft key of the frame with no look
export interface Draft { key: string; profileUuid: string | null; profileName: string; profileAmount: number; settings: LookSettings
  card: { title: string; year: number | null; cinematographer: string; director: string; description: string }; updatedAt: string }
export function draftOf(look: Look | null, now: string): Draft
export function editValue(d: Draft, key: string, value: number, now: string): Draft      // immutable
export function editFlag(d: Draft, key: string, value: boolean, now: string): Draft
export function editFilm(d: Draft, film: { uuid: string; name: string } | null, amount: number, now: string): Draft
export function lookOfDraft(d: Draft, base: Look | null): Look                           // for buildRecipe; id = d.key
export function isChanged(d: Draft, base: Look | null): boolean                          // settings, film or amount differ
export function changedSections(d: Draft, base: Look | null): Set<SectionId>
export function savedValue(base: Look | null, key: string, neutral: number): number      // what a double tap returns to
export function asNewLook(d: Draft, base: Look | null, id: string, now: string): Look    // origin 'created', group base?.group ?? OWN_GROUP
export function asUpdate(d: Draft, base: Look, now: string): Look                        // modifiedInApp true; importedOriginal set once, for origin 'imported'
export function restoreOriginal(look: Look, now: string): Look                           // throws if look.importedOriginal is absent
```

- [ ] Tests first: `isCorrection` false for a created look with no profile and no year, still true for an imported one; `mergeImport` keeps an updated look and its `importedOriginal`; `draftOf(null)` is neutral with `key === ORIGINALE`; `isChanged` false right after `draftOf`, true after `editValue`, false again when the value is set back; `changedSections` names `'bande'` for `SaturationAdjustmentOrange` and `'pellicola'` for a film or amount change; `asNewLook` from a base in group "G" keeps "G", from null gives `OWN_GROUP`, has `origin: 'created'`, the given id, and the card fields of the draft; `asUpdate` twice keeps the first `importedOriginal`; `restoreOriginal` returns the imported record with `modifiedInApp: false` and no `importedOriginal`; curves are deep-copied (editing a draft never mutates the base look).
- [ ] Fail, implement, pass, commit "Add look drafts and keep created looks out of the corrections".

### Task 3: Storage for drafts and single looks

**Files:** Modify `src/data/db.ts`, `src/data/db.test.ts`.

**Interfaces — Produces** (on `db`): `putLook(look: Look): Promise<void>`, `deleteLook(id: string): Promise<void>`, `getDrafts(): Promise<Draft[]>`, `putDraft(d: Draft): Promise<void>`, `deleteDraft(key: string): Promise<void>`. `SCHEMA_VERSION` becomes 2; the upgrade creates the `drafts` store (`keyPath: 'key'`) and must leave the three version 1 stores and their records untouched (branch on `oldVersion`).

- [ ] Tests first: a database created at version 1 with one profile and one look (open it with `idb` directly in the test) still holds them after `db.getLooks()` at version 2; draft round trip; `deleteDraft` of an unknown key resolves; `deleteLook` removes only that look; `counts()` unchanged by drafts.
- [ ] Fail, implement, pass, commit "Store drafts and single looks".

### Task 4: White balance maths

**Files:** Modify `src/domain/dcp/cameraTransform.ts`, `cameraTransform.test.ts`.

**Interfaces — Produces:**

```ts
export const TEMPERATURE_RANGE: [number, number]   // [2000, 50000]
export const TINT_RANGE: [number, number]          // [-150, 150]
/** Camera neutral (green 1) of the white point with this temperature and tint: the inverse of robertson, then ColorMatrix(xy) * XYZ(xy). */
export function neutralOfWhiteBalance(dcp: DcpProfile, temperature: number, tint: number): [number, number, number]
/** The transform for a photo decoded with asShot applied but shown with another white balance: cameraTransform(dcp, neutral)
 *  with gains asShot[i] / neutral[i] folded into cameraToProPhoto, scaled so that the smallest gain is 1. */
export function whiteBalanceTransform(dcp: DcpProfile, asShot: [number, number, number], temperature: number, tint: number): CameraTransform
export function temperatureToSlider(kelvin: number): number   // 0..1, even in mired across TEMPERATURE_RANGE
export function sliderToTemperature(t: number): number
```

The returned transform's `temperature`/`tint` are the requested ones. Scaling the gains so the smallest is 1 keeps a sensor-clipped pixel (all channels at the clip level) at or above the clip level in every channel, so the renderer's own clipping leaves it neutral; the exposure this adds is compensated by multiplying the matrix by the inverse of the gain of green. If that rule shows a cast in the test below, report it instead of tuning the test.

- [ ] Tests first, on the synthetic profile of `dcp.testutil.ts`: for neutrals (0.5, 1, 0.6) and (0.4, 1, 0.8), `neutralOfWhiteBalance(dcp, t.temperature, t.tint)` with `t = cameraTransform(dcp, n)` returns `n` within 1e-3; `whiteBalanceTransform(dcp, n, t.temperature, t.tint).cameraToProPhoto` equals `t.cameraToProPhoto` within 1e-4 (as shot is the identity); a warmer temperature (higher kelvin) makes a neutral grey pixel come out with red > blue in ProPhoto; a clipped pixel (1,1,1 in white-balanced camera RGB) maps to ProPhoto with all channels >= the as-shot result's minimum channel and equal to each other within 1 % at 3000 K and at 12000 K; slider conversion round trips and `temperatureToSlider(5000)` is between 0.55 and 0.75; values outside the ranges are clamped.
- [ ] Fail, implement (export what `robertson` needs; do not change `cameraTransform`'s results), pass, commit "Derive a camera transform for a chosen white balance".

### Task 5: White balance in the photo session

**Files:** Modify `src/ui/sala/usePhotoSession.ts` (+ test file if present, else `usePhotoSession.test.tsx` new).

**Interfaces — Produces:**

```ts
export interface WhiteBalance { temperature: number; tint: number }
export interface Photo { /* existing */ asShot: WhiteBalance | null }   // null without a camera profile
export interface PhotoSession { /* existing */
  whiteBalance: WhiteBalance | null                 // null: as shot
  /** Sets the photo's white balance (null: as shot) and gives the renderer the matching camera; the caller redraws. No-op without a camera profile. */
  setWhiteBalance(wb: WhiteBalance | null): void
  /** The camera transform in use (as shot or chosen), for the strip. */
  camera: CameraTransform | null }
```

The session keeps the parsed `DcpProfile` and the decoded image's `neutral` of the open photo. `open()` resets `whiteBalance` to null. `exportJpeg` renders with the chosen white balance (the full-size decode has the same as-shot neutral).

- [ ] Tests first (renderer and decoder mocked as in `Sala.test.tsx`): after `setWhiteBalance({temperature: 3000, tint: 0})` the renderer's `setCamera` got a transform whose `temperature` is 3000; `open` of a second photo sets `whiteBalance` null and `setCamera` gets the as-shot transform; `exportJpeg` passes the chosen transform; without a stored camera profile `asShot` is null and `setWhiteBalance` changes nothing.
- [ ] Fail, implement, pass, commit "Let the photo session change the white balance".

### Task 6: Recipes of drafts

**Files:** Modify `src/domain/recipe/buildRecipe.ts` (+test), `src/data/lookRecipes.ts` (+test).

**Interfaces — Produces:**

```ts
// buildRecipe.ts: options gain an optional decoded-table cache
export interface RecipeOptions { /* existing */ tables?: Map<string, RgbTable> }   // keyed by profile uuid; filled and reused by buildRecipe
// lookRecipes.ts
export function createDraftRecipes(): { get(look: Look): Promise<LookRecipe>; forget(): void }
```

`createDraftRecipes().get` takes `lookOfDraft(...)`; it reads the profile from `db` once per uuid, keeps the profile record and its decoded table, and returns notes as `recipeFor` does (`MISSING_PROFILE`, `UNSUPPORTED_TABLE`, `CORRUPT_TABLE`). `forget()` after an import.

- [ ] Tests first: two `get` calls for the same profile uuid with different slider values call `db.getProfile` once and decode the table once (spy on `decodeRgbTable`); a draft naming an unknown profile uuid resolves with `MISSING_PROFILE` and one look layer; a change of profile uuid reads the new profile; `buildRecipe` without `tables` behaves as before (existing tests untouched).
- [ ] Fail, implement, pass, commit "Build the recipes of drafts without decoding the table again".

### Task 7: The themed slider

**Files:** Create `src/ui/banco/ThemedSlider.tsx`, `ThemedSlider.test.tsx`, `src/ui/banco/banco.css`, `src/ui/banco/tracks.ts`, `tracks.test.ts`.

**Interfaces — Produces:**

```ts
export function trackGradient(track: TrackId, accent?: string): string   // CSS gradient; accent is the band colour or a hue colour
export function ThemedSlider(props: { control: Control; value: number; saved: number; accent?: string; disabled?: boolean
  onChange(value: number): void }): JSX.Element
```

Layout and gradients start from the mockup (grid: 86 px name, track, 34 px value; 8 px track, 6 x 22 px thumb). It renders a native `<input type="range">` (accessible name = `control.label`, `aria-valuetext` = `formatValue`) styled with the gradient through a CSS variable. Pointer rule: `touch-action: pan-y` on the row, so a vertical scroll that starts on a slider scrolls the list and a horizontal drag moves the thumb without the browser taking it. A double tap (two `pointerup` within 300 ms and 24 px, or `dblclick`) calls `onChange(saved)`. A value different from `saved` shows the value in `--sala-text` instead of muted.

- [ ] Tests first: `trackGradient` returns a `linear-gradient(` for every `TrackId` and contains the accent for `'bandSaturation'`; the slider shows label and formatted value; `fireEvent.change` calls `onChange` with a number snapped to `step`; a double click calls `onChange(saved)`; arrow keys work (native); `disabled` disables the input; the row's style has `touch-action: pan-y` (class check against `banco.css` via the rendered class name).
- [ ] Fail, implement, pass, commit "Add the themed slider".

### Task 8: Banco shell with Luce, Colore and Effetti

**Files:** Create `src/ui/banco/Banco.tsx`, `Banco.test.tsx`, `src/ui/banco/SliderList.tsx`. Modify `banco.css`.

**Interfaces — Produces:**

```ts
export interface BancoProps { draft: Draft; base: Look | null; notes: string[]
  whiteBalance: WhiteBalance | null; asShot: WhiteBalance | null
  onDraft(next: Draft): void; onWhiteBalance(wb: WhiteBalance | null): void
  onSave(): void; onDiscard(): void; onClose(): void }
export function Banco(props: BancoProps): JSX.Element
export function SliderList(props: { groups: { group: string | null; controls: Control[] }[]; draft: Draft; base: Look | null; accent?: string; onDraft(next: Draft): void }): JSX.Element
```

`Banco` renders, top to bottom: the top bar ("‹ Sala" button calling `onClose`; the draft's title with "· modificato" when `isChanged`; "Salva" calling `onSave`), the section row (`role="tablist"`, one tab per `SECTIONS` entry, amber dot when in `changedSections`, sideways scroll, selected tab scrolled into view), the scrolling control area (`role="tabpanel"`), notes, and the bottom bar with "Annulla tutto" (disabled when nothing changed; asks "Annullare tutte le modifiche a questo look?" in an inline confirm row with "Annulla tutto" / "Tieni", then `onDiscard`) and the hint "tieni premuto: prima / dopo". It does not render the photo: the sala keeps it above. This task implements panels luce (group "Bianco": Temperatura through `temperatureToSlider`, Tinta; disabled with the line "Serve il profilo della fotocamera" when `asShot` is null; double tap returns to as shot; then group "Tono"), colore (two sliders, the switch "Bianco e nero", and a closed `<details>` "Calibrazione") and effetti; the other four tabs show an empty panel until Tasks 9 and 10. The section last shown is remembered in a module-level variable for the session.

- [ ] Tests first: tabs in the spec's order; moving "Esposizione" calls `onDraft` with `Exposure2012` changed and the header then shows "· modificato" and the Luce tab a dot (render with the changed draft); "Annulla tutto" disabled at first, and after a change asks and calls `onDiscard` only on confirm; Temperatura disabled and the line shown when `asShot` is null; Temperatura change calls `onWhiteBalance` with kelvin within the range; double click on Tinta calls `onWhiteBalance` with the as-shot tint; the "Bianco e nero" switch calls `onDraft` with the flag; `notes` are shown.
- [ ] Fail, implement, pass, commit "Add the banco with its light, colour and effects sections".

### Task 9: Bande, Viraggio and Curve

**Files:** Create `src/ui/banco/BandsPanel.tsx`, `GradePanel.tsx`, `CurvePanel.tsx` (+ tests). Modify `Banco.tsx`, `banco.css`.

**Interfaces — Consumes:** Task 1 `BANDS`, `bandControls`, `GRADE_ZONES`, `gradeControls`, `GRADE_SHARED`; Task 7 slider; `parametricCurveLut`, `pointCurveLut` from `src/domain/recipe/curves.ts`. **Produces:** each panel takes `{ draft, base, onDraft }`.

Bande: a `radiogroup` of eight colour dots (44 px targets), the chosen band's three sliders with the band colour as accent, a small mark on dots whose band differs from the base. Viraggio: a `radiogroup` of the four zones, three sliders (the hue track is the full hue wheel; saturation and luminance take the chosen hue as accent), then `GRADE_SHARED`. Curve: an inline SVG (viewBox 0 0 256 256, no interaction, `role="img"`, label "Curva del look") of the look's own master curve (parametric composed with the point curve, as `layerFromSettings` composes them: export that composition from `layer.ts` as `masterCurveLut(settings): Float32Array` and use it in both places), then the four parametric sliders.

- [ ] Tests first: choosing "Arancione" shows sliders that change `HueAdjustmentOrange`, `SaturationAdjustmentOrange`, `LuminanceAdjustmentOrange`; the orange dot is marked when the draft differs there; choosing "Luci" in Viraggio changes `SplitToningHighlightHue`; Fusione reads 50 on a neutral draft; the curve's path changes when `ParametricShadows` changes and is the diagonal for a neutral draft; `masterCurveLut` equals the first 256 entries of `layerFromSettings(...).curveLut`.
- [ ] Fail, implement, pass, commit "Add the colour bands, colour grading and curve sections".

### Task 10: Pellicola and the save sheet

**Files:** Create `src/ui/banco/FilmPanel.tsx`, `SaveSheet.tsx` (+ tests). Modify `Banco.tsx`, `banco.css`.

**Interfaces — Produces:**

```ts
export function FilmPanel(props: { draft: Draft; base: Look | null; profiles: { uuid: string; name: string; group: string }[]; onDraft(next: Draft): void }): JSX.Element
export type SaveAction = { kind: 'new'; card: Draft['card'] } | { kind: 'update'; card: Draft['card'] } | { kind: 'restore' } | { kind: 'delete' }
export function SaveSheet(props: { draft: Draft; base: Look | null; onAction(a: SaveAction): void; onClose(): void }): JSX.Element
```

`BancoProps` gains `profiles`. FilmPanel: "Quantità" (0..200, shown as a percentage, key edits `profileAmount` through `editFilm`), "Nessuna pellicola", then the profiles grouped by `group` (sorted by group, then name), each group a `<details>`, open for the group of the current profile, the current one with `aria-current="true"`. SaveSheet (same sheet pattern and focus handling as `src/ui/sala/ReelSheet.tsx`, title "Salva il look"): fields Titolo (required), Anno (empty or 1888..2100), Fotografia, Regia, Note, prefilled from `draft.card`; buttons "Salva come nuovo look"; "Aggiorna «title»" only when `base` exists; "Ripristina l'originale" only when `base?.importedOriginal` exists; "Elimina questo look" only when `base?.origin === 'created'`; restore and delete ask for a confirmation inline ("Elimina" / "Tieni"). Escape and the backdrop close it.

- [ ] Tests first: picking a profile calls `onDraft` with its uuid and name and leaves `settings` equal; "Nessuna pellicola" sets `profileUuid` null; the current profile's group is open and marked; an empty title disables both save buttons; year "abc" shows "Anno non valido" and disables them; each button reports its `SaveAction`; "Aggiorna" absent when `base` is null; delete needs the second tap.
- [ ] Fail, implement, pass, commit "Add the film picker and the save sheet".

### Task 11: Wire the banco into the sala

**Files:** Modify `src/ui/sala/Sala.tsx`, `Sala.test.tsx`, `PhotoStage.tsx` (+test), `sala.css`, `tests/e2e/smoke.mjs`. Create `src/ui/sala/useDrafts.ts` (+test).

**Interfaces — Produces:**

```ts
export function useDrafts(): { drafts: ReadonlyMap<string, Draft>; loaded: boolean; set(d: Draft): void; drop(key: string): void }
// PhotoStage gains: compare?: { recipe: RenderRecipe; label: string }   // what a press shows; default: original, "Originale"
//                   maxHeight?: string                                   // CSS length for --sala-photo-max; default 50dvh
```

`useDrafts` reads `db.getDrafts()` once, keeps the map in state, and writes each `set` to `db.putDraft` 400 ms after the last change to that key (and at once on `visibilitychange` to hidden and on unmount); `drop` deletes at once.

Sala changes:
- Bottom bar with a photo open: reel button, "Banco", "Esporta". `mode: 'sala' | 'banco'`.
- The look on the photo: when the applied frame has a draft, the stage recipe comes from `createDraftRecipes().get(lookOfDraft(draft, base))`, scaled by Intensità in sala mode and unscaled in banco mode; the card title gets "· modificato"; export uses it. Slider moves redraw without a dip (same `dipKey`) and are coalesced to one draw per animation frame.
- Banco mode: `FilmStrip`, `LookCard`, Intensità and the sala's bottom bar are replaced by `<Banco>`; the top bar is the banco's; `PhotoStage` gets `maxHeight="40dvh"` and `compare={{ recipe: <saved look's recipe>, label: 'Prima' }}`. Entering pushes a history entry (`history.pushState`) and `popstate` leaves; "‹ Sala" calls `history.back()`. Entering creates the draft with `draftOf` only at the first change (a draft equal to its base is dropped on leaving).
- White balance: `onWhiteBalance` calls `session.setWhiteBalance` and redraws; on leaving the banco, if it changed, the strip renderer gets `setPhoto(reduced.image, session.camera)` so the frames follow.
- Save actions: `new` → `db.putLook(asNewLook(draft with the card, base, crypto.randomUUID(), now))`, drop the draft, reload the looks, switch to that look's reel, centre and apply it, leave the banco; `update` → `db.putLook(asUpdate(...))`, drop, reload, stay on the frame; `restore` → `db.putLook(restoreOriginal(base))`, drop, reload; `delete` → `db.deleteLook`, drop, reload, centre on "Originale". A failed write shows the message in the existing alert line and keeps the draft.
- An import (`libraryVersion` change) calls `forget()` on the draft recipes.

- [ ] Tests first (`Sala.test.tsx`, existing mocks): "Banco" absent before a photo, present after; entering hides the strip and shows the tablist; moving Esposizione draws a recipe whose first layer has that exposure, with no dip (one draw); leaving shows "· modificato" on the card and the strip again; a draft stored in the database before render marks its look "· modificato" once the strip rests on it (Review Focus 1); exporting with a draft passes the edited recipe; "Salva come nuovo look" from "Originale" with title "Prova" stores a look in `OWN_GROUP` that appears as an option of the strip (Review Focus 2) and the draft is gone from `db.getDrafts()`; `popstate` leaves the banco; a press on the photo in the banco draws the saved look's recipe and shows "Prima". `useDrafts.test`: debounce, flush on hidden, drop.
- [ ] Fail, implement, pass. Add to `tests/e2e/smoke.mjs` a step `banco` after the export step (real files): open the banco, press ArrowRight five times on "Esposizione", check the photo canvas changed (compare two screenshots of the canvas), save as a new look named "Prova e2e", find the option "Prova e2e" on the strip, then delete it through the sheet. Run `npm run e2e`: all steps pass.
- [ ] Commit "Open the banco from the sala and keep its drafts".

### Task 12: Documentation and whole-flow check

**Files:** Modify `CLAUDE.md` (layout: `src/domain/banco`, `src/ui/banco`, drafts store, schema version 2; status of stage 3; what awaits the phone trial), `docs/notes/2026-12-fidelity.md` (one paragraph: white balance is implemented by the DNG method and unmeasured against Lightroom).

- [ ] Run `npm test`, `npm run typecheck`, `npm run build`, `npm run test:gpu`, `npm run e2e`; all pass. Commit "Document the banco di sviluppo".

### Task 13: Phone trial (the user)

- [ ] After the user asks for a push: on the phone, open a photo, enter the banco, and report: whether sliders follow the finger; whether the photo at 40 % height is large enough; white balance at a warm and a cold value; save a new look, update one, restore it; kill the app with unsaved edits and reopen. Record the answers in `CLAUDE.md` and fix what the user asks for.
