# Fotogramma, Engine Part: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The export can give the photo a cinema shape (format, bars, caption, size, whole sensor), computed by pure
geometry and painted by the existing tiled export; the screen that chooses the shape is a later plan.

**Architecture:** `src/domain/frame` turns an image's size and framing plus a `FrameChoice` into a `FrameLayout` in
whole pixels. `exportJpeg` takes the choice and a caption text, renders the layout's picture area in tiles through the
unchanged renderer, fills the rest with black and draws the caption on its 2D output canvas.

**Tech Stack:** TypeScript, WebGL2 renderer (unchanged), Vitest, node:test + Playwright GPU tests.

**Spec:** `docs/superpowers/specs/2026-12-20-fotogramma-design.md` (binding, up to "The screen").

## Global Constraints

- With no choice given, or the neutral choice (`format: 'original', bars: false, caption: false, fullSensor: false,
  offset: 0, size: 'full'`), the export is pixel for pixel today's: same canvas size, same tiles, same bytes going to
  the encoder. The existing GPU export tests pass unchanged.
- Shaders and the renderer's interface do not change. No UI in this plan: `Sala.tsx` and the session keep calling the
  export as today (the session only passes through optional new options, unused by the UI).
- Ratios: 16:9 = 16/9, 1.85:1 = 1.85, 2.39:1 = 2.39, 4:5 = 0.8, 1:1 = 1. Caption bar threshold 4 % of the file's
  height; added band 7 % of the picture's height; text height 2.2 % of the file's long edge, at least 12 pixels;
  caption colour `#d8d4cc` on black `#000`; sizes `'full' | 3840 | 2048`, never enlarging.
- No user photo or value from one in the repository; tests use synthetic images. Never read `samples/` or
  `tools/local.json`.
- English code, comments and commits; comment and Markdown lines at most 120 characters; commit after each task with
  an imperative subject and your model's `Co-Authored-By` trailer; never push.
- Checks: `npm test`, `npm run typecheck`; Task 2 also `npm run test:gpu`.

## Review Focus

1. Rounding: for every format, framing and size the picture and the bars must tile the file exactly (no gap, no
   overlap, no negative or zero size), also on odd dimensions (Task 1 property-style test over many sizes).
2. A portrait framing with a wide format, and a landscape framing with 4:5: the cut axis changes (Task 1).
3. A reduced size must not show seams at tile borders or a shifted picture (Task 2 GPU test).
4. A caption longer than the file is wide must shrink to fit, not overflow or wrap (Task 2).
5. The neutral choice must leave today's export untouched, including the vignette's centre (Task 2 GPU test).

---

### Task 1: The geometry

**Files:**
- Create: `src/domain/frame/frame.ts`, `src/domain/frame/frame.test.ts`.

**Interfaces (Produces):**

```ts
import type { Crop } from '../../engine/decode/orient'   // { left, top, width, height }; move nothing

export type FrameFormat = 'original' | '16:9' | '1.85:1' | '2.39:1' | '4:5' | '1:1'
export const FRAME_FORMATS: FrameFormat[]            // in that order
export interface FrameChoice {
  format: FrameFormat
  bars: boolean
  caption: boolean
  fullSensor: boolean
  offset: number            // -1..1, clamped; NaN counts as 0
  size: 'full' | 3840 | 2048
}
export const NEUTRAL_FRAME: FrameChoice
export function isNeutralFrame(choice: FrameChoice): boolean
export interface Rect { x: number; y: number; width: number; height: number }
export interface FrameLayout {
  source: Crop                                  // area of the image to render, whole image pixels
  canvas: { width: number; height: number }     // the file
  picture: Rect                                 // where the source lands in the file
  caption: { centreX: number; centreY: number; textHeight: number; maxWidth: number } | null
}
export function layoutFrame(image: { width: number; height: number; crop: Crop }, choice: FrameChoice, hasCaption: boolean): FrameLayout
/** "TITLE · YEAR" upper-cased; the title alone without a year; null without a title. */
export function captionText(title: string | null, year: number | null): string | null
/** '' for 'original', otherwise ' 16x9', ' 1.85', ' 2.39', ' 4x5', ' 1x1': the suffix of the export's file name. */
export function frameSuffix(format: FrameFormat): string
```

Rules (spec, "The geometry"): framing = `image.crop`, or the whole image with `fullSensor`. Source = the largest
rectangle of the format's ratio inside the framing ('original': the framing itself), whole pixels, placed by `offset`
along the axis that is cut, never outside the framing. Unscaled file: without bars the source's size; with bars the
framing's size with the picture centred on the padded axis (when the format's ratio equals the framing's within a
pixel: no bars). Caption only when `choice.caption && hasCaption`: in the bar below the picture when that bar's height
is at least 4 % of the file's height (centred in it); otherwise a band of `round(0.07 * picture.height)` pixels, at
least 24, is added below everything and the caption is centred in it; `textHeight = max(12, round(0.022 * long edge of
the file))` but never more than 60 % of the bar or band it sits in; `maxWidth` = 90 % of the file's width. Then the
whole layout is scaled by `min(1, size / long edge)` (for 'full': 1): canvas rounded, picture rounded and kept inside
the canvas with at least 1x1, caption values scaled; `source` is never scaled. With scale 1 nothing is rounded twice:
the neutral choice returns `source = crop`, `canvas` of the crop's size, `picture` = the whole canvas, no caption.

- [ ] **Step 1: Failing tests** in `frame.test.ts`:
  - neutral choice on `{ width: 6240, height: 4168, crop: { left: 368, top: 20, width: 5504, height: 4128 } }` (an
    invented framing of 4:3 inside 3:2): source equals the crop, canvas 5504x4128, picture the whole canvas, caption
    null; `isNeutralFrame(NEUTRAL_FRAME)` true and false when any field differs.
  - 2.39:1, no bars, same image: source 5504 wide, height `round(5504 / 2.39)` = 2303, top `20 + round((4128 - 2303)
    / 2)`; canvas 5504x2303. Offset -1: top 20; offset 1: top + height = 20 + 4128; offset 5 clamps to 1; NaN is 0.
  - 2.39:1 with bars: canvas 5504x4128, picture `{ x: 0, y: 912 or 913, width: 5504, height: 2303 }`, bars above and
    below differing by at most 1; caption (hasCaption true) centred in the lower bar: `centreX 2752`, `centreY` the
    middle of the lower bar, `textHeight 121` (2.2 % of 5504), `maxWidth 4954` (within 1).
  - 16:9 with bars and caption on the same image: the lower bar is (4128 - 3096) / 2 = 516 pixels, 12.5 % of the
    height, so the caption sits in it. 'original' with caption and no bars: a band of `round(0.07 * 4128)` = 289 is
    added, canvas 5504x4417, picture at y 0, caption centred in the band. caption true with hasCaption false: null and
    no band.
  - `fullSensor`: 'original' gives source `{ left: 0, top: 0, width: 6240, height: 4168 }`.
  - 4:5 on the landscape image cuts the width: source height 4128, width `round(4128 * 0.8)`, offset -1 left edge at
    the crop's left. A portrait framing `{ width: 4168, height: 6240, crop: whole }` with 2.39:1 cuts the height:
    source 4168 wide, `round(4168 / 2.39)` high.
  - size 3840 on the 2.39 with bars layout: canvas 3840x2880, picture scaled, source unchanged; size 2048 on a
    1000x800 image: nothing enlarged.
  - property loop: for widths and heights in [1, 2, 3, 7, 100, 101, 4127, 4128], every format, bars on and off,
    caption on and off, offsets -1, 0, 0.37, 1, sizes 'full' and 2048: source inside the image and at least 1x1;
    picture inside the canvas and at least 1x1; canvas at least 1x1; all numbers finite integers (caption centre and
    height may be fractional but finite); with bars and scale 1 the picture's cross-axis extent equals the canvas's.
  - `captionText('La notte chiara', 1962)` is `'LA NOTTE CHIARA · 1962'`; without year the title upper-cased; null
    title or empty title gives null. `frameSuffix` for each format.
- [ ] **Step 2: Run** `npx vitest run src/domain/frame` - Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `frame.ts`. If an expected number in Step 1 turns out to be arithmetically wrong, recompute
  it from the rules above, keep the rule, and say so in the report.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck` - Expected: pass.
- [ ] **Step 5: Commit** "Add the geometry of the fotogramma".

### Task 2: The shaped export

**Files:**
- Modify: `src/engine/export/exportJpeg.ts`, `src/engine/export/exportJpeg.test.ts`, `src/engine/export/tiles.ts` and
  its test (`exportFileName` gains the suffix), `src/ui/sala/usePhotoSession.ts` (pass-through only), its test,
  `src/harness/main.ts`, `tests/gpu/export.test.mjs` (or a new `tests/gpu/frame.test.mjs`).

**Interfaces:**
- Consumes (Task 1): `FrameChoice`, `NEUTRAL_FRAME`, `isNeutralFrame`, `layoutFrame`, `frameSuffix`.
- Produces:
  - `ExportOptions` gains `frame?: FrameChoice` and `caption?: string | null` (the text, already composed).
  - `exportFileName(photoName, lookTitle, format?: FrameFormat)`: the suffix goes before `.jpg`.
  - `PhotoSession.exportJpeg(recipe, lookTitle, hooks?, shape?: { frame: FrameChoice; caption: string | null })`.

Behaviour: after the decode, `layout = layoutFrame(image, frame ?? NEUTRAL_FRAME, Boolean(caption))`. The renderer
gets the image with `crop: layout.source` (the vignette's centre follows the kept picture; for the neutral choice this
is the image's own crop, as today). The output canvas has the layout's canvas size; when the picture does not cover it,
it is first filled with `#000`. Tiles are planned over the picture's size in output pixels (`planTiles(picture.width,
picture.height, EXPORT_TILE)`); each tile renders the matching part of the source (`x = source.left + tile.x *
source.width / picture.width` and so on; the view may be fractional) at the tile's output size and is put at
`picture.x + tile.x`, `picture.y + tile.y`. The caption, when the layout has one, is drawn after the last tile:
`fillStyle '#d8d4cc'`, `textAlign 'center'`, `textBaseline 'middle'`, font `<textHeight>px Georgia, "Times New Roman",
serif`, `letterSpacing` of 0.22 em where the 2D context supports it, and when `measureText` exceeds `maxWidth` the font
size is scaled down to fit (one line, never wrapped). Progress, context-loss handling and clean-up stay as they are.
For the neutral choice the code path must produce exactly what it produces today (integer tiles over the crop).

- [ ] **Step 1: Failing unit tests**: `exportFileName('DSC1.ARW', 'Look', '2.39:1')` is `'DSC1-Look 2.39.jpg'` and
  without format unchanged; the session passes `shape.frame` and `shape.caption` to `exportJpeg` and the format to the
  file name; with no shape the call is what it is today. In `exportJpeg.test.ts` (renderer and decode mocked as that
  file already does): with 2.39:1 and bars on a 400x300 image the output canvas is 400x300, the renderer's views cover
  exactly the source rectangle, `setImage` receives `crop` equal to the layout's source; with the neutral choice the
  views and canvas size equal those with no `frame` at all.
- [ ] **Step 2: Run** the touched unit tests - Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Harness and GPU tests.** Add a harness call `exportShaped(spec: { width; height; crop?; frame;
  caption?: string | null; recipe?: RecipeSpec }): Promise<{ width; height; png: string }>` that builds a synthetic
  image in the page (a smooth two-axis gradient with a few coloured blocks; encode it as a synthetic DNG or JPEG the
  way the existing export tests obtain their input), exports it through `exportJpeg` with the options and returns the
  decoded result as PNG; reuse what `tests/gpu/export.test.mjs` already has. Tests:
  - neutral: the export with `frame: NEUTRAL_FRAME` equals, pixel for pixel, the export with no frame.
  - 2.39:1 with bars: rows above and below the picture are black (every channel <= 2); the picture rows equal the
    same rows of the plain export within 2 per channel when the recipe has no vignette and no grain.
  - reduced size on an image wide enough for at least two tiles in output pixels (for example 5000x1250 source,
    2.39:1, size 2048 is one tile: use instead a 9000x3000 image at size 3840 so that the picture is 3840 wide): no
    column of the result differs from its neighbour by more than the gradient's own step plus 3 at the tile border x =
    2048, and the mean colour of each quarter matches the plain export's same quarter within 2.
  - caption: with bars and caption text 'PROVA · 1962', the lower bar holds pixels brighter than 100 and they all lie
    within the central 90 % of the width; with a 200-character caption the same holds; with caption null the bar is
    entirely black.
- [ ] **Step 5: Run** `npm test`, `npm run typecheck`, `npm run test:gpu` - Expected: all pass, earlier tests unchanged.
- [ ] **Step 6: Commit** "Export the photo in a cinema shape with bars and caption".
