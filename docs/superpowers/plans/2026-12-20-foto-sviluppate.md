# Developed Photos as Input Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The sala opens JPEGs (and any still image the browser decodes) and, for a DNG LibRaw cannot decode, the
full-size JPEG preview inside it, and takes them through strip, banco and export like a RAW.

**Architecture:** One entry point `decodePhoto` routes a file by its first bytes to LibRaw or to a new "developed"
path: the browser decodes, the pixels are read from a Display P3 canvas, linearised to the engine's 16-bit input, and
a `CameraTransform` flagged `developed` carries the matrix to ProPhoto and switches the base curve off. The session
remembers the source of the open photo and every later decode uses it.

**Tech Stack:** TypeScript, React 19, WebGL2, Vitest (jsdom), node:test + Playwright for the GPU and e2e tests.

**Spec:** `docs/superpowers/specs/2026-12-20-foto-sviluppate-design.md` (binding; read it with the task).

## Global Constraints

- No user photo, and no value copied from one, enters the repository. Tests build their JPEG, ICC profile and TIFF
  shells in code. Never read, print or copy the contents of `samples/` or `tools/local.json` into any committed file,
  commit message or report; the e2e test may open the files named in `tools/local.json` at run time.
- An ARW must render exactly as before: do not change `decodeRaw`'s output, the shaders, or the engine's input format
  (linear RGB, 16 bits, 3 values per pixel). Existing GPU tests pass unchanged.
- The source field is `source: 'raw' | 'developed' | 'preview'`. The camera flag is `developed?: boolean` on
  `CameraTransform`. The size limit is 60 megapixels (`DEVELOPED_MAX_PIXELS = 60_000_000`).
- Italian UI strings, exactly:
  - note, developed: `Foto già sviluppata (JPEG): i look sono pensati per i RAW, qui la resa è indicativa.`
  - note, preview: `Questo DNG non si può ancora decodificare: uso l'anteprima JPEG che contiene. I look sono pensati per i RAW, qui la resa è indicativa.`
  - note, reduced: `La foto supera i 60 megapixel: è stata ridotta a <width>x<height>.`
  - banco hint for a developed or preview photo: `Il bianco di una foto già sviluppata è deciso nel file`
  - start screen hint: `dalla galleria: RAW o JPEG`; file input label: `Foto da aprire`
  - failure: `Non riesco ad aprire questo file. Scegli un RAW della fotocamera o una JPEG.`
- Code, comments, commit messages and docs in English; lines at most 120 characters in Markdown and comments. Commit
  after each task with an imperative English subject and the trailer
  `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. Never push.
- Checks: `npm test`, `npm run typecheck`; tasks touching the engine also `npm run test:gpu`; Task 4 also
  `npm run e2e`.

## Review Focus

1. A JPEG whose EXIF orientation is 6 or 8 must come out upright with width and height swapped, at half and at full
   size (Task 2 GPU test).
2. A file with a Display P3 profile must be converted once: neither clipped to sRGB nor converted twice (Task 2 GPU
   test).
3. An export must never come from another source than the one on screen: with `source` given, `decodePhoto` takes
   that path only (Task 2 unit test, Task 3 session test).
4. A truncated or hostile TIFF (offsets outside the file, a directory loop, huge counts) must make the reader return
   "nothing found", not throw or hang (Task 1 unit tests).
5. A photo above 60 megapixels must be reduced by a whole factor and say so; one exactly at the limit must not
   (Task 1 unit test for the factor, Task 3 for the note).

---

### Task 1: Pure logic and the developed camera

**Files:**
- Create: `src/domain/photo/tiff.ts`, `src/domain/photo/jpegSize.ts`, `src/domain/photo/developed.ts`, their
  `.test.ts` files, and a test helper `src/domain/photo/tiff.testutil.ts` that builds synthetic TIFF files.
- Modify: `src/domain/dcp/cameraTransform.ts` (the flag), `src/engine/gl/renderer.ts` (honour it),
  `tests/gpu/base.test.mjs` (one test).

**Interfaces (Produces):**

```ts
// tiff.ts
export interface TiffPreview { offset: number; length: number; width: number; height: number }
export interface TiffInfo {
  isDng: boolean                 // IFD0 has DNGVersion (50706)
  rawCompression: number | null  // Compression of the main image: NewSubfileType 0, the largest if several
  orientation: number            // IFD0 tag 274, 1 when absent or outside 1..8
  preview: TiffPreview | null    // largest image with Compression 7, one strip or one tile, no JPEGTables (347)
}
/** null when bytes is not a TIFF (II*\0 or MM\0*). Never throws; unreadable parts count as absent. */
export function readTiffInfo(bytes: ArrayBuffer): TiffInfo | null
// jpegSize.ts
/** Size in the first SOF marker (SOF0..SOF15 except DHT, JPG, DAC), not oriented; null when none is found. */
export function jpegSize(bytes: ArrayBuffer): { width: number; height: number } | null
// developed.ts
export const DEVELOPED_MAX_PIXELS = 60_000_000
export type DevelopedSpace = 'display-p3' | 'srgb'
/** 256 entries: the 8-bit sRGB-encoded value to linear, scaled to 0..65535 and rounded. */
export const SRGB_TO_LINEAR16: Uint16Array
/** Smallest whole k >= 1 with ceil(w / k) * ceil(h / k) <= DEVELOPED_MAX_PIXELS. */
export function reductionFactor(width: number, height: number): number
/** Linear RGB of the space (D65) to linear ProPhoto (D50, Bradford), row-major. */
export function developedCamera(space: DevelopedSpace): CameraTransform
export type PhotoRoute = 'developed' | 'preview' | 'raw' | 'raw-then-preview' | 'raw-then-developed'
/** Where a file goes by its first bytes (spec, "One decode entry point"). */
export function routePhoto(bytes: ArrayBuffer): PhotoRoute
```

`developedCamera` returns `temperature: 6504, tint: 0`, `hueSatDims: [1, 1, 1]`, an empty `hueSat`,
`baselineExposureOffset: 0`, `hasToneCurve: false`, `developed: true`. `routePhoto`: JPEG signature -> 'developed';
TIFF that is a DNG with `rawCompression === 52546` and a preview -> 'preview'; TIFF that is a DNG with a preview ->
'raw-then-preview'; any other TIFF -> 'raw'; anything else -> 'raw-then-developed'.

- [ ] **Step 1: Write the failing tests** (Vitest):
  - `tiff.test.ts`: with `tiff.testutil.ts` build little- and big-endian files. Cases: a DNG-like file (IFD0 raw,
    Compression 52546, DNGVersion, Orientation 6, SubIFD with a one-strip JPEG 800x600) gives `isDng true`,
    `rawCompression 52546`, `orientation 6`, that preview with the right offset and length; the same big-endian; two
    JPEG candidates: the larger wins; a preview in two strips, in several tiles, or with tag 347: `preview null`; no
    SubIFDs: `preview null`; not a TIFF: `null`; file cut in the middle of a directory, an IFD offset beyond the file,
    a SubIFD pointing at IFD0 (loop), a count of 0xFFFFFFFF: no throw, returns within the test's default timeout.
  - `jpegSize.test.ts`: a hand-built byte sequence SOI, APP1 (EXIF filler), DQT, SOF0 with 2252x4000 gives
    `{ width: 4000, height: 2252 }`; SOF2 likewise; no SOF: `null`; truncated segment: `null`; not a JPEG: `null`.
  - `developed.test.ts`: `SRGB_TO_LINEAR16[0] === 0`, `[255] === 65535`, `[128]` within 1 of 14148 (0.21586),
    monotonic; `reductionFactor(8160, 6120) === 1`, `(10000, 6000) === 1`, `(10001, 6000) === 2`,
    `(16320, 12240) === 2`, `(30000, 20000) === 4`; each camera maps [1, 1, 1] to [1, 1, 1] within 1e-4;
    `developedCamera('srgb').cameraToProPhoto` times the engine's ProPhoto-to-sRGB matrix (find it in
    `src/engine/gl/colorSpace.ts` or where the harness's `constants().proPhotoToSrgb` takes it) is the identity
    within 1e-4; the P3 camera maps P3 red [1, 0, 0] to a ProPhoto colour whose components are all >= -1e-6 and whose
    first component is larger than that of the sRGB camera's red; `routePhoto` for each of its five outcomes.
- [ ] **Step 2: Run** `npx vitest run src/domain/photo` - Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the three modules. In the TIFF reader bound every loop (at most 16 directories, 512
  entries each) and check every offset against the file length.
- [ ] **Step 4: The flag.** Add `developed?: boolean` to `CameraTransform` with the comment "The image is already
  developed (a JPEG): the renderer applies no base curve to it." In `renderer.ts` the base pass's
  `u_baseCurveEnabled` becomes `recipe.baseCurveEnabled && !camera?.developed`; the blurred maps' cache key
  (it holds `recipe.baseCurveEnabled`) uses the same value.
- [ ] **Step 5: GPU test** in `tests/gpu/base.test.mjs`: through the existing `renderPatch` harness call, a mid-grey
  patch with a camera built in the test that has `developed: true` renders equal (within 1) to the same patch with
  the recipe's base curve disabled, and differs from the patch with a non-developed camera. If `renderPatch` cannot
  take such a camera or recipe flag, extend the harness minimally.
- [ ] **Step 6: Run** `npm test`, `npm run typecheck`, `npm run test:gpu` - Expected: all pass.
- [ ] **Step 7: Commit** "Add the TIFF preview reader, the JPEG size reader and the developed camera".

### Task 2: The developed decode and the entry point

**Files:**
- Create: `src/engine/decode/developed.ts`, `src/engine/decode/decodePhoto.ts`, `src/engine/decode/decodePhoto.test.ts`,
  `tests/gpu/developed.test.mjs`.
- Modify: `src/engine/decode/decoder.ts` (the two new fields on `RawImage`, set by `decodeRaw`),
  `src/harness/main.ts` (harness calls for the new GPU test).

**Interfaces:**
- Consumes (Task 1): `readTiffInfo`, `jpegSize`, `SRGB_TO_LINEAR16`, `reductionFactor`, `developedCamera`,
  `routePhoto`, `DevelopedSpace`.
- Produces:

```ts
// decoder.ts: RawImage gains
source: PhotoSource          // 'raw' from decodeRaw
reducedBy: number            // 1 from decodeRaw
// decodePhoto.ts
export type PhotoSource = 'raw' | 'developed' | 'preview'
export interface DecodedPhoto extends RawImage { space: DevelopedSpace | null }  // null for 'raw'
export async function decodePhoto(bytes: ArrayBuffer, opts: { half: boolean; source?: PhotoSource }): Promise<DecodedPhoto>
// developed.ts
/** orientation: the EXIF code to apply when the encoded image carries none (a DNG preview); omitted: the file's own. */
export async function decodeDeveloped(encoded: Blob, opts: { half: boolean; orientation?: number; size?: { width: number; height: number } | null }): Promise<DecodedPhoto>
```

Behaviour of `decodePhoto`: without `source` it follows `routePhoto` ('raw-then-preview' and 'raw-then-developed'
try `decodeRaw` and take the second path only when it throws; when both fail the error thrown is the `DecodeError`
of the RAW attempt). With `source` it takes that path only: 'raw' -> `decodeRaw`; 'developed' -> `decodeDeveloped`
on the whole file; 'preview' -> `readTiffInfo` and `decodeDeveloped` on the preview's bytes with the TIFF's
orientation, a `DecodeError` when there is no preview. Every failure of the developed path is a `DecodeError`. The
caller's `bytes` stay intact (`decodeRaw` gets a copy, as today).

Behaviour of `decodeDeveloped`: the result is upright; `width` and `height` are the upright size divided by
`reducedBy` (rounded up) and, when `half`, by 2 more (rounded up); `reducedBy` is `reductionFactor` of the full
size (from `size` when given, read with `jpegSize` by `decodePhoto`, otherwise from the decoded bitmap);
`data` is linear 16-bit RGB through `SRGB_TO_LINEAR16` of pixels read from a 2D canvas (or OffscreenCanvas) asked
for `colorSpace: 'display-p3'`; `space` is the colour space the context reports
(`getContextAttributes().colorSpace`), 'srgb' when it is not 'display-p3'. Pixels are read in horizontal bands of at
most 512 rows, the band canvas being only that tall, with a yield to the event loop between bands. `neutral`
[1, 1, 1], `rgbCam` null, `crop` the whole image, `model` and `lens` '', `iso` 0. The bitmap is closed and the
canvas emptied on every path. How orientation and scaling are obtained (`createImageBitmap` options or drawing) is
yours to choose; the GPU test decides whether it is right in Chromium.

- [ ] **Step 1: Unit tests** in `decodePhoto.test.ts` (Vitest, with `decodeRaw` and `decodeDeveloped` mocked through
  `vi.mock`): each route calls what it should; 'raw-then-developed' falls back only when `decodeRaw` throws; when
  both throw the RAW error is the one thrown; `source: 'raw'` on a JPEG calls only `decodeRaw` and its error is not
  followed by a fallback; `source: 'preview'` on a TIFF without preview throws `DecodeError`; `source: 'preview'`
  passes the TIFF's orientation and exactly the preview's bytes.
- [ ] **Step 2: Run** `npx vitest run src/engine/decode` - Expected: FAIL.
- [ ] **Step 3: Implement** `decodePhoto.ts` and `developed.ts`; set `source: 'raw'`, `reducedBy: 1` in
  `decodeRaw` and fix every place that builds a `RawImage` by hand (tests, harness).
- [ ] **Step 4: Harness.** Add to `src/harness/main.ts`:
  - `makeJpeg(spec: { width; height; rgb: [number, number, number] | 'quadrants'; orientation?: number; p3?: boolean }): Promise<string>`
    (base64): draws on a canvas (a uniform colour, or four quadrants red, green, blue, white from the top left,
    clockwise), encodes at quality 1, and splices in an APP1 EXIF segment carrying only Orientation and/or APP2
    `ICC_PROFILE` with a minimal Display P3 matrix profile built in code (P3 primaries adapted to D50, the sRGB
    parametric curve).
  - `decodePhotoSummary(source: { base64: string }, opts: { half: boolean; source?: PhotoSource }): Promise<{ width; height; source; space; reducedBy; corners: number[][]; centre: number[] }>`
    (linear values divided by 65535, the four corner pixels inset by 10 % from each edge, and the centre).
  - `renderDeveloped(source: { base64: string }): Promise<{ width; height; centre: number[] }>`: `decodePhoto` at
    full size, `developedCamera(space)`, the neutral recipe, the 8-bit sRGB output at the centre.
- [ ] **Step 5: GPU tests** in `tests/gpu/developed.test.mjs` (pattern of `tests/gpu/whiteBalance.test.mjs`):
  - identity: uniform JPEGs of [128, 128, 128], [200, 60, 40] and [30, 90, 160], no profile, 64x48:
    `renderDeveloped`'s centre is within 3 of the input on every channel.
  - colour space: a uniform [255, 0, 0] JPEG with `p3: true` decodes with `space 'display-p3'` and a centre within
    0.03 of [1, 0, 0]; the same without profile decodes to within 0.03 of [0.8225, 0.0332, 0.0171] (sRGB red in
    linear Display P3). If the page reports `space 'srgb'`, fail with a message saying so.
  - orientation: the quadrants JPEG, 80x40, with orientation 1, 6 and 8: for 6 and 8 the decoded size is 40x80 at
    full and 20x40 at half size, and the quadrant colours sit where a viewer applying EXIF puts them (6: the stored
    left edge is the displayed top; 8: the stored left edge is the displayed bottom); assert by the dominant channel
    of each corner.
  - preview: a synthetic little-endian DNG shell built in the test file (IFD0: DNGVersion, Compression 52546,
    Orientation 6, junk raw bytes; SubIFD: the quadrants JPEG as one strip): `decodePhotoSummary` gives
    `source 'preview'`, the rotated size and corners; with `source: 'raw'` it rejects.
- [ ] **Step 6: Run** `npm test`, `npm run typecheck`, `npm run test:gpu` - Expected: all pass, the earlier GPU
  tests unchanged.
- [ ] **Step 7: Commit** "Decode developed photos and DNG previews through one entry point".

### Task 3: Session, export and screens

**Files:**
- Modify: `src/ui/sala/usePhotoSession.ts`, `src/engine/export/exportJpeg.ts`, `src/ui/sala/Sala.tsx`,
  `src/ui/banco/Banco.tsx`, the tests beside them, `tests/e2e/smoke.mjs` (only the label `File RAW da aprire` ->
  `Foto da aprire`), and any other test naming the changed strings.

**Interfaces:**
- Consumes: `decodePhoto`, `PhotoSource`, `DecodedPhoto`, `developedCamera`.
- Produces: `Photo.source: PhotoSource`; `exportJpeg(bytes, recipe, camera, opts)` with `opts.source?: PhotoSource`;
  `BancoProps.developed: boolean` (true for 'developed' and 'preview').

- [ ] **Step 1: Failing tests** (follow how `usePhotoSession`, `Sala` and `Banco` are tested today; mock
  `decodePhoto` where `decodeRaw` is mocked now):
  - opening a photo whose decode has `source 'developed'`: no camera profile is read from the database, the
    renderer's camera has `developed: true`, `photo.asShot` is null, `photo.source` is 'developed', the note is the
    developed sentence exactly.
  - `source 'preview'`: the preview sentence exactly.
  - `reducedBy 2` on a 5000x3000 developed result opened at half size: the note is the developed sentence, a space,
    and the reduced sentence with the full-size reduced dimensions (those of the export, not of the half preview).
  - the export passes `source` to `exportJpeg`, which passes it to `decodePhoto`; the preview rebuilt after the
    export is decoded with the same `source`.
  - a RAW opens exactly as before (existing tests stay green without edits other than the mock's name and the two
    new fields).
  - Banco: with `developed` true and `asShot` null the hint is the new sentence; with `developed` false and
    `asShot` null it is still "Serve il profilo della fotocamera".
  - Sala: the start screen shows "dalla galleria: RAW o JPEG"; the input's label is "Foto da aprire"; a failed open
    shows the new failure sentence.
- [ ] **Step 2: Run** the touched test files - Expected: FAIL.
- [ ] **Step 3: Implement.** In `loadPreview` call `decodePhoto(bytes.slice(0), { half: true, source })` where
  `source` is the open photo's when the preview is rebuilt and undefined on a first open; for a non-raw result use
  `developedCamera(image.space ?? 'srgb')`, no white-balance basis, and the notes above. In `exportJpeg.ts` replace
  `decodeRaw` by `decodePhoto` with `opts.source` and update the header comment. Update the strings.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run test:gpu` - Expected: all pass.
- [ ] **Step 5: Commit** "Open developed photos in the sala and export them".

### Task 4: End to end and the project notes

**Files:**
- Modify: `tests/e2e/smoke.mjs`, `tools/local.example.json`, `CLAUDE.md`,
  `docs/superpowers/specs/2026-12-20-foto-sviluppate-design.md` (status line; rewrap its one line above 120
  characters).

- [ ] **Step 1:** `tools/local.example.json` gains two optional keys, `"phoneJpegPath"` and `"phoneDngPath"`, with
  placeholder paths. In `smoke.mjs` read them without failing when they are absent.
- [ ] **Step 2: A step `developed`** after `export-first-look`, always run when real files are imported: the page
  builds a 1200x900 JPEG on a canvas (a gradient with four coloured blocks), it is set on the input "Foto da
  aprire", the sala shows it, the developed note is visible, the strip's first frame renders, screenshot
  `sviluppata.png` in the screenshot folder, the export completes and its file name ends in `.jpg`; then, in the
  banco's Luce section, the new white-balance hint is visible.
- [ ] **Step 3: A step `phone-files`**, run only when the two keys name existing files (otherwise report SKIP like
  the other real-file steps): open the JPEG (developed note; export completes), open the DNG (preview note; export
  completes; the exported JPEG's long edge is 8160 or less and at least 4000). Print the time each open and export
  took. Print no file name, path or EXIF value.
- [ ] **Step 4:** `CLAUDE.md`: in "Commands and layout" mention `src/domain/photo` and `decodePhoto` in the layout
  and the two e2e steps in the e2e sentence; add a section "## Developed photos (2026-12-20)" after "The film shelf"
  section: what opens, how (P3 canvas, linearised, no base curve, the `developed` flag), the 60 megapixel limit, the
  optional keys of `tools/local.json`, the limits (indicative looks, 8 bits, no white balance, unmeasured against
  Lightroom, memory on the phone unmeasured), status "built on branch `foto-sviluppate`, not merged, not pushed, not
  seen on the phone"; under "Open items" add the true Expert RAW decode (JPEG XL DNG 1.7 with gain table map) as a
  separate project that starts with a spike, and the phone checks from the spec's last section. Set the spec's
  status to "built on branch `foto-sviluppate` (2026-12-20)".
- [ ] **Step 5: Run** `npm test`, `npm run typecheck`, `npm run test:gpu`, `npm run e2e` - Expected: all pass;
  report the e2e step list with PASS or SKIP and the printed times.
- [ ] **Step 6: Commit** "Cover developed photos end to end and describe them in CLAUDE.md".
