# rawCinema Stage 1 (Engine) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A bare but working web app that imports the user's RNI film profiles, their "RNI CINEMA" looks and Adobe's a6700 camera profile, opens a Sony a6700 ARW, renders it with one look on the GPU, measures its distance from Lightroom, and exports a full-resolution JPEG.

**Architecture:** Pure TypeScript in `src/domain` parses Adobe files and prepares numeric recipes (tested with Vitest). `src/engine` decodes the RAW in a worker with LibRaw (WebAssembly) and renders with WebGL2 in passes: camera colour to linear ProPhoto with the Adobe camera profile, base tone curve, one adjustment pass per settings layer, the RNI colour table, then grain, vignette and sRGB output. GPU code is tested through a harness page driven by Playwright; fidelity is measured by a local comparison tool against the user's Lightroom exports.

**Tech Stack:** React 19, TypeScript, Vite 7, vite-plugin-pwa, Vitest (jsdom, fake-indexeddb), Playwright, idb, fflate, libraw-wasm 1.6.0, WebGL2.

**Spec:** `docs/superpowers/specs/2026-12-16-rawcinema-design.md` (read it first; `CLAUDE.md` holds measured facts and file locations).

## Global Constraints

- No purchased RNI file, no user preset, no Adobe `.dcp` file and no user photo is ever committed. Fixtures are synthetic. Real files are read only from paths in the git-ignored `tools/local.json` and from `samples/`.
- Tests that need real files skip themselves when `tools/local.json` or the file is missing, so `npm test` passes on a clean clone.
- Interface text in Italian; code, comments, commit messages and documents in English.
- No backend, no analytics, no network request other than the app's own static files.
- Vite `base` is `/rawCinema/`.
- Commit after every task step that says "Commit"; never push. Pushing, changing GitHub Pages settings and anything on the user's phone need the user.
- Lens corrections are a recorded renunciation: do not implement them and do not treat their absence as a bug.
- Every constant that approximates an Adobe slider lives in `src/engine/tuning.ts` with its initial value; nothing is tuned outside Task 11.
- Grain uses a seeded generator; the default seed is 1 and the comparison tool reports the seed.
- Python on this PC is `py -3.13` or `python`; Node is 24.

## Facts the plan relies on (observed 2026-12-16)

- LibRaw metadata for the sample files: image 6240x4168, `raw_inset_crops[0] = {cleft: 370, ctop: 20, cwidth: 5504, cheight: 4128}` (the camera's 4:3 framing, equal to Lightroom's 5504x4128); an unused crop entry has `cleft = 65535` and `cwidth = 0`. `color_data.cam_mul = [1883, 1024, 2756, 1024]` for DSC01985, whose Lightroom "As Shot" white balance is 3000 K, tint +11.
- Adobe Standard profile for the a6700 (`.dcp`, little-endian TIFF-like, magic `IIRC`): ColorMatrix1/2, ForwardMatrix1/2, CalibrationIlluminant1 = 17 (Standard A), CalibrationIlluminant2 = 21 (D65), ProfileHueSatMapDims 90x30x1 with two data tables, ProfileLookTableDims 36x8x16 with data, no ProfileToneCurve, no BaselineExposureOffset.
- RNI table text: alphabet `0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?\`'|()[]{}@%$#`; each 5 characters are one little-endian uint32 written least-significant digit first (a final group of n characters gives n-1 bytes); the first 4 decoded bytes are the uncompressed length, the rest is a zlib stream. Payload: uint32 x4 (1, 1, 3, divisions), then divisions^3 x 3 uint16 stored as differences (mod 65536) from the identity value of each node, red index slowest and blue fastest, then uint32 x3 (primaries, gamma, gamut), then float64 x2 (minimum and maximum amount). `spikes/decode_rni_table.py` is the working reference.
- The four reference exports use base profile "Adobe Standard", white balance "As Shot", sharpening 40, colour noise reduction 25, and their XMP packet lists every `crs:` setting.

## Review Focus

1. A look whose RNI profile was not imported: the photo renders with the look's own sliders and the screen says the profile is missing; nothing crashes. (Task 10)
2. A picked file that is not a decodable RAW (a JPEG, a truncated ARW): an Italian error message, and the app stays usable for the next file. (Task 6)
3. WebGL2 or float render targets unavailable, or the GL context lost when Android suspends the tab: a clear message in the first case, a re-render after `webglcontextrestored` in the second. (Task 7)
4. Importing the same archive twice, or an archive with unrelated files among 676 profiles: no duplicates, unrelated files counted and skipped, the page stays responsive. (Task 5)
5. A portrait photo, or a photo from a camera set to 3:2: the default framing follows the image orientation, and with no camera crop the full frame is used. (Task 6)

---

### Task 1: Project scaffold

**Files:**
- Create: `package.json`, `vite.config.ts`, `tsconfig.json`, `tsconfig.app.json`, `tsconfig.node.json`, `index.html`, `src/main.tsx`, `src/App.tsx`, `src/App.test.tsx`, `src/test-setup.ts`, `src/vite-env.d.ts`, `tools/local.example.json`, `README.md`
- Modify: `.gitignore` (add `tools/local.json`, `samples/compare/`), `CLAUDE.md` (commands and layout section)

**Interfaces:**
- Produces: npm scripts `dev`, `build` (`tsc -b && vite build`), `preview`, `typecheck`, `test` (`vitest run`), `test:gpu`, `compare`, `e2e`; folders `src/domain`, `src/engine`, `src/data`, `src/ui`; `tools/local.json` shape `{ "rniDir": string, "presetsDir": string, "dcpPath": string, "samplesDir": string }`.

- [ ] **Step 1:** Create the project with the same dependency versions as `../pawfolio/package.json`, plus `fflate` and `libraw-wasm@1.6.0`. Copy pawfolio's Vite, PWA and Vitest configuration pattern; `base: '/rawCinema/'`; `optimizeDeps.exclude: ['libraw-wasm']`; `worker.format: 'es'`. Root `index.html` replaces nothing: the spike keeps living under `spikes/`.
- [ ] **Step 2:** Write `src/App.test.tsx`: renders `<App />` and expects the heading text `rawCinema` and a button named `Apri foto`.
- [ ] **Step 3:** Run `npm test`. Expected: FAIL (no App).
- [ ] **Step 4:** Implement the minimal `App`. Run `npm test`, `npm run typecheck`, `npm run build`. Expected: all pass, `dist/` contains `manifest.webmanifest` and `sw.js`.
- [ ] **Step 5:** Write `tools/local.example.json` with the four keys and placeholder paths; document in `README.md` and `CLAUDE.md` how to fill `tools/local.json` (locations are listed in `CLAUDE.md`).
- [ ] **Step 6:** Commit: `Scaffold the web app`.

### Task 2: Read Adobe settings files and the RNI colour table

**Files:**
- Create: `src/domain/crs/parseXmp.ts`, `src/domain/crs/parseXmp.test.ts`, `src/domain/crs/rgbTable.ts`, `src/domain/crs/rgbTable.test.ts`, `src/domain/crs/rgbTable.testutil.ts`, `src/domain/crs/real-files.test.ts`

**Interfaces:**
- Produces:

```ts
export type CurvePoints = [number, number][];            // 0..255 pairs as written in the file
export interface CrsFile {
  presetType: string;                                    // "Look" (film profile) or "Normal" (look)
  uuid: string; name: string; group: string; description: string;
  values: Record<string, number>;                        // numeric crs attributes, key without "crs:", e.g. Contrast2012
  flags: Record<string, boolean>;                        // "True"/"False" attributes, e.g. ConvertToGrayscale
  curves: { master?: CurvePoints; red?: CurvePoints; green?: CurvePoints; blue?: CurvePoints };
  lookRef?: { name: string; uuid: string; amount: number };   // from the nested crs:Look
  table?: { id: string; encoded: string };               // crs:RGBTable id and its crs:Table_<id> text
}
export function parseCrsXmp(text: string): CrsFile;      // throws Error("not a crs settings file") otherwise
export interface RgbTable {
  divisions: number; samples: Uint16Array;               // absolute values, length divisions^3*3, red index slowest
  primaries: number; gamma: number; gamut: number; minAmount: number; maxAmount: number;
}
export function decodeRgbTable(encoded: string): RgbTable;
export function sampleRgbTable(t: RgbTable, rgb: [number, number, number]): [number, number, number]; // trilinear, 0..1
```

- [ ] **Step 1:** In `rgbTable.testutil.ts` write `encodeRgbTable(t: RgbTable): string`, the exact inverse of the format in "Facts" (use `fflate.zlibSync`).
- [ ] **Step 2:** Write `rgbTable.test.ts`: (a) an identity table with `divisions = 2` round-trips, `samples` equals `[0,0,0, 0,0,65535, 0,65535,0, 0,65535,65535, 65535,0,0, 65535,0,65535, 65535,65535,0, 65535,65535,65535]` and the tail is `primaries 0, gamma 1, gamut 0, minAmount 0, maxAmount 2`; (b) for a `divisions = 3` table whose node (2,0,0) is set to (65535, 32768, 0), `sampleRgbTable(t, [1,0,0])` is within 1e-4 of `[1, 0.50001, 0]` and `sampleRgbTable(t, [0.5,0.5,0.5])` is `[0.5,0.5,0.5]` within 1e-4; (c) text containing a character outside the alphabet, and a payload whose declared length differs from the inflated length, both throw.
- [ ] **Step 3:** Write `parseXmp.test.ts` with two inline synthetic files modelled on the structure in the spec: a "Normal" file with `crs:Contrast2012="12"`, `crs:Highlights2012="-25"`, `crs:ConvertToGrayscale="False"`, name "1972 · Titolo Finto", group "Gruppo Finto", a description, `crs:ToneCurvePV2012` with points `0, 2` / `128, 132` / `255, 251`, identity red/green/blue curves, and a nested `crs:Look` with `crs:Name="Pellicola Finta"`, `crs:Amount="1.000000"`, a UUID; and a "Look" file with `crs:RGBTable="ABC"` and `crs:Table_ABC` produced by `encodeRgbTable`. Assert every field of `CrsFile`, that `values.Contrast2012 === 12`, `values.Exposure2012 === 0.65` for `"+0.65"`, that string attributes such as `ToneCurveName2012` are absent from `values`, and that an identity curve is returned as `undefined`.
- [ ] **Step 4:** Run `npm test`. Expected: FAIL.
- [ ] **Step 5:** Implement `decodeRgbTable`, `sampleRgbTable` and `parseCrsXmp` (parse with `DOMParser`, `application/xml`; namespace `http://ns.adobe.com/camera-raw-settings/1.0/`). Identity value of node index i is `Math.round(i * 65535 / (divisions - 1))`.
- [ ] **Step 6:** Write `real-files.test.ts` (skipped without `tools/local.json`): every `.xmp` under `rniDir` with `presetType === 'Look'` and a table decodes to `divisions === 32`; the 36 files of group "RNI CINEMA · Fotografia d'autore" under `presetsDir` each have a `lookRef` whose UUID is among the profiles found. Print the distinct `(primaries, gamma, gamut)` triples found.
- [ ] **Step 7:** Run `npm test`. Expected: PASS, the real-files test passes on this PC. Commit: `Parse Adobe settings files and RNI colour tables`.

### Task 3: Read the Adobe camera profile and compute the camera transform

**Files:**
- Create: `src/domain/dcp/parseDcp.ts`, `src/domain/dcp/parseDcp.test.ts`, `src/domain/dcp/dcp.testutil.ts`, `src/domain/dcp/cameraTransform.ts`, `src/domain/dcp/cameraTransform.test.ts`

**Interfaces:**
- Produces:

```ts
export interface DcpProfile {
  cameraModel: string; profileName: string;
  illuminant1: number; illuminant2: number;               // EXIF light source codes
  colorMatrix1: number[]; colorMatrix2: number[];         // 9 numbers, XYZ to camera
  forwardMatrix1: number[]; forwardMatrix2: number[];     // 9 numbers, white-balanced camera to XYZ D50
  hueSatDims: [number, number, number]; hueSatData1: Float32Array; hueSatData2: Float32Array;
  lookTableDims?: [number, number, number]; lookTableData?: Float32Array;
  toneCurve?: Float32Array; baselineExposureOffset: number;   // 0 when the tag is absent
}
export function parseDcp(bytes: ArrayBuffer): DcpProfile;  // throws Error("not a camera profile") otherwise
export interface CameraTransform {
  temperature: number; tint: number;                      // as-shot estimate, for display only
  cameraToProPhoto: number[];                             // 9 numbers, white-balanced camera RGB to linear ProPhoto
  hueSatDims: [number, number, number]; hueSat: Float32Array;       // interpolated between the two illuminants
  lookTableDims?: [number, number, number]; lookTable?: Float32Array;
  baselineExposureOffset: number;
}
export function neutralFromCamMul(camMul: number[]): [number, number, number];   // green normalised to 1
export function cameraTransform(dcp: DcpProfile, neutral: [number, number, number]): CameraTransform;
```

- [ ] **Step 1:** In `dcp.testutil.ts` write `buildDcp(tags)` producing a minimal valid file (header `IIRC`, one IFD) with the tag numbers and types of the DNG specification: 50708, 50721, 50722, 50778, 50779, 50936, 50937, 50938, 50939, 50940, 50964, 50965, 50981, 50982, 51109.
- [ ] **Step 2:** Write `parseDcp.test.ts`: a built file round-trips every field; a file without 50940 and 51109 gives `toneCurve === undefined` and `baselineExposureOffset === 0`; a JPEG header throws. Add a real-file test (skipped without `tools/local.json`): `dcpPath` gives `illuminant1 17`, `illuminant2 21`, `hueSatDims [90,30,1]`, `lookTableDims [36,8,16]`, `profileName "Adobe Standard"`.
- [ ] **Step 3:** Write `cameraTransform.test.ts`: `neutralFromCamMul([1883,1024,2756,1024])` is `[0.5438, 1, 0.3716]` within 1e-4; with a profile built from invented, clearly synthetic colour matrices (illuminants 17 and 21; the test fixture uses invented matrices, never values from a real camera profile), a neutral computed from those matrices for a known warm white point gives back that temperature and tint; a camera-neutral grey `[0.5,0.5,0.5]` maps through `cameraToProPhoto` to equal channels within 1e-3; with identical hue/sat tables the interpolated table equals them.
- [ ] **Step 4:** Run `npm test`. Expected: FAIL.
- [ ] **Step 5:** Implement following the DNG specification, chapter "Mapping Camera Color Space to CIE XYZ Space": find the correlated colour temperature by iterating between the two colour matrices, interpolate forward matrices and hue/sat tables linearly in inverse temperature (2856 K for code 17, 6504 K for code 21, clamped), then multiply by the XYZ D50 to linear ProPhoto matrix. Temperature and tint use the standard Robertson method.
- [ ] **Step 6:** Run `npm test`. Expected: PASS. Commit: `Parse camera profiles and derive the camera transform`.

### Task 4: Look model

**Files:**
- Create: `src/domain/look/look.ts`, `src/domain/look/look.test.ts`

**Interfaces:**
- Consumes: `CrsFile`, `CurvePoints` (Task 2).
- Produces:

```ts
export interface LookSettings { values: Record<string, number>; flags: Record<string, boolean>; curves: CrsFile['curves']; }
export interface Look {
  id: string;                         // the preset's crs:UUID for imported looks, crypto.randomUUID() for created ones
  origin: 'imported' | 'created'; modifiedInApp: boolean;
  title: string; year: number | null; cinematographer: string; director: string; description: string;
  profileUuid: string | null; profileName: string; profileAmount: number;
  settings: LookSettings; importedAt: string; updatedAt: string;   // ISO dates
}
export function parseCard(name: string, description: string): Pick<Look, 'title' | 'year' | 'cinematographer' | 'director' | 'description'>;
export function lookFromPreset(file: CrsFile, now: string): Look;
export function mergeImport(existing: Look[], incoming: Look[]): { looks: Look[]; added: number; refreshed: number; kept: number };
```

- [ ] **Step 1:** Write `look.test.ts`: `parseCard("1972 · Titolo Finto", "Fotografia: Nome Uno · Regia: Nome Due · Profilo base: RNI Pellicola Finta. Testo libero.")` gives year 1972, title "Titolo Finto", cinematographer "Nome Uno", director "Nome Due", description "Testo libero."; `"1979 · Titolo — Sottotitolo"` keeps the whole title after the first " · "; a name without a year gives `year: null` and the whole name as title; a description not following the pattern is kept whole with empty names. `mergeImport`: a new id is added; an existing id with `modifiedInApp: false` is replaced and counted as refreshed; with `modifiedInApp: true` it is left untouched and counted as kept; `origin: 'created'` looks are never touched; order of existing looks is preserved, new ones are appended sorted by year then title.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL. Implement. Run again. Expected: PASS.
- [ ] **Step 3:** Commit: `Add the look model and re-import rule`.

### Task 5: Storage and import

**Files:**
- Create: `src/data/db.ts`, `src/data/db.test.ts`, `src/data/importFiles.ts`, `src/data/importFiles.test.ts`, `src/ui/ImportPanel.tsx`, `src/ui/ImportPanel.test.tsx`
- Modify: `src/App.tsx`

**Interfaces:**
- Consumes: `parseCrsXmp`, `parseDcp`, `lookFromPreset`, `mergeImport`.
- Produces:

```ts
export interface StoredProfile { uuid: string; name: string; group: string; settings: LookSettings; tableEncoded: string | null; }
export interface StoredCamera { model: string; profileName: string; bytes: ArrayBuffer; }
export const db: {
  putProfiles(p: StoredProfile[]): Promise<void>; getProfile(uuid: string): Promise<StoredProfile | undefined>;
  listProfiles(): Promise<Pick<StoredProfile, 'uuid' | 'name' | 'group'>[]>;
  getLooks(): Promise<Look[]>; putLooks(l: Look[]): Promise<void>;
  putCamera(c: StoredCamera): Promise<void>; getCamera(model: string): Promise<StoredCamera | undefined>;
};
export interface ImportReport { profiles: number; looksAdded: number; looksRefreshed: number; looksKept: number; cameras: number; skipped: number; errors: string[]; }
export function importFiles(files: File[], onProgress?: (done: number, total: number) => void): Promise<ImportReport>;
```

- [ ] **Step 1:** Write `db.test.ts` (fake-indexeddb): round-trips for each store; `putProfiles` with the same uuid twice leaves one record; database name `rawcinema`, version 1, stores `profiles` (key `uuid`), `looks` (key `id`), `cameras` (key `model`).
- [ ] **Step 2:** Write `importFiles.test.ts` with synthetic files: a zip (built with `fflate.zipSync`) holding two "Look" xmp, one "Normal" xmp and a `readme.txt`, plus a loose `.dcp` built with `buildDcp`: report is `{profiles: 2, looksAdded: 1, looksRefreshed: 0, looksKept: 0, cameras: 1, skipped: 1, errors: []}`; importing the same files again gives `looksAdded: 0, looksRefreshed: 1` and the stores hold no duplicates; every "Normal" xmp is imported whatever its group; a corrupt xmp adds one entry to `errors` and does not stop the rest; `onProgress` is called with a final `(total, total)`.
- [ ] **Step 3:** Run `npm test`. Expected: FAIL. Implement: unzip with `fflate.unzip` (async), walk entries by extension (`.xmp`, `.dcp`, nested `.zip` one level), write profiles in batches of 50 per transaction, yield to the event loop between batches.
- [ ] **Step 4:** Write `ImportPanel.test.tsx`: a file input labelled `Importa profili, look e profilo fotocamera` accepting `.zip,.xmp,.dcp`; after import it shows `Profili pellicola: 2`, `Look aggiunti: 1`, `File ignorati: 1`; with no camera profile stored it shows the hint `Manca il profilo Adobe della fotocamera: i colori di base saranno approssimati.`
- [ ] **Step 5:** Implement `ImportPanel`, mount it in `App`. Run `npm test` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 6:** Commit: `Store and import profiles, looks and camera profiles`.

### Task 6: RAW decoding

**Files:**
- Create: `src/engine/decode/decoder.ts`, `src/engine/decode/orient.ts`, `src/engine/decode/orient.test.ts`, `gpu-harness.html`, `src/harness/main.ts`, `tests/gpu/serve.mjs`, `tests/gpu/decode.test.mjs`
- Modify: `vite.config.ts` (second entry `gpu-harness.html`, served in dev and in a separate `build:harness` output that is never deployed), `package.json` (`test:gpu`: `node --test tests/gpu/`)

**Interfaces:**
- Produces:

```ts
export interface Crop { left: number; top: number; width: number; height: number; }
export interface RawImage {
  width: number; height: number; data: Uint16Array;       // RGB, 3 values per pixel, linear, camera colour space, white balance applied
  neutral: [number, number, number]; crop: Crop;          // crop in this image's pixels, after orientation; full frame when the camera gives none
  model: string; lens: string; iso: number;
}
export class DecodeError extends Error {}
export function decodeRaw(bytes: ArrayBuffer, opts: { half: boolean }): Promise<RawImage>;
export function orientCrop(crop: Crop, flip: number, sensorWidth: number, sensorHeight: number): Crop;   // LibRaw flip codes 0, 3, 5, 6
export function cropFromMetadata(meta: { width: number; height: number; flip: number; raw_inset_crops?: { cleft: number; ctop: number; cwidth: number; cheight: number }[] }, half: boolean): Crop;   // width and height here are the unrotated sensor size
```
- Harness: `window.__harness` object on `gpu-harness.html`; this task adds `decodeSample(name: string, half: boolean): Promise<{width, height, crop, neutral, model, mean: [number, number, number]}>` which fetches `/samples/<name>` (served by `tests/gpu/serve.mjs` from `samplesDir`). Later tasks add methods to the same object.

- [ ] **Step 1:** Write `orient.test.ts`: for a 6240x4168 sensor and crop `{370, 20, 5504, 4128}`: flip 0 returns it unchanged; flip 3 gives `{left: 366, top: 20, width: 5504, height: 4128}`; flip 6 (90° clockwise) gives `{left: 20, top: 370, width: 4128, height: 5504}`; flip 5 (90° counter-clockwise) gives `{left: 20, top: 366, width: 4128, height: 5504}`. `cropFromMetadata` with that crop entry and `half: true` gives `{185, 10, 2752, 2064}`; with a first entry of `{cleft: 65535, ctop: 65535, cwidth: 0, cheight: 0}` or no entries (a camera set to 3:2) it gives the full frame `{0, 0, 6240, 4168}`, and for flip 6 the full frame `{0, 0, 4168, 6240}`. Run, FAIL, implement, PASS.
- [ ] **Step 2:** Implement `decodeRaw` with `libraw-wasm`: settings `{useCameraWb: true, outputColor: 0, outputBps: 16, noAutoBright: true, gamm: [1, 1], highlight: 0, halfSize: opts.half, userQual: 3}`; read `metadata(true)`; crop from `cropFromMetadata`; always `dispose()`; any failure rejects with `DecodeError`.
- [ ] **Step 3:** Write `tests/gpu/serve.mjs` (starts `vite` programmatically with the harness entry, adds a middleware serving `/samples/` from `samplesDir`, launches Playwright Chromium, exports `withHarness(fn)`) and `tests/gpu/decode.test.mjs` (skipped without `tools/local.json`): `decodeSample('DSC01985.ARW', true)` gives 3120x2084, crop `{185, 10, 2752, 2064}`, model containing `ILCE-6700`, neutral within 1e-3 of `[0.5438, 1, 0.3716]`; decoding the bytes of a JPEG rejects with `DecodeError`; a second decode after a failure succeeds.
- [ ] **Step 4:** Run `npm run test:gpu`. Expected: PASS on this PC.
- [ ] **Step 5:** Commit: `Decode RAW files in a worker`.

### Task 7: Renderer, base pass

**Files:**
- Create: `src/engine/gl/renderer.ts`, `src/engine/gl/glutil.ts`, `src/engine/gl/shaders/base.frag.glsl`, `src/engine/gl/shaders/fullscreen.vert.glsl`, `src/engine/gl/shaders/output.frag.glsl`, `src/engine/baseCurve.ts`, `src/engine/baseCurve.test.ts`, `src/engine/tuning.ts`, `tests/gpu/base.test.mjs`
- Modify: `src/harness/main.ts`

**Interfaces:**
- Consumes: `RawImage`, `CameraTransform`.
- Produces:

```ts
export class RendererUnavailable extends Error {}         // WebGL2 or EXT_color_buffer_float missing
export interface Renderer {
  setImage(img: { width: number; height: number; data: Uint16Array }): void;   // camera-space linear RGB
  setCamera(t: CameraTransform | null): void;             // null: identity matrix and no hue/sat map (approximate colours)
  setRecipe(r: RenderRecipe): void;                       // RenderRecipe is defined in Task 8; until then the recipe is empty
  render(view?: { x: number; y: number; width: number; height: number; outWidth: number; outHeight: number }): void;
  readPixels(): Uint8Array;                               // RGBA, sRGB encoded, of the last render
  onContextRestored(cb: () => void): void; destroy(): void;
}
export function createRenderer(canvas: HTMLCanvasElement | OffscreenCanvas): Renderer;
export function baseCurve(x: number): number;             // Adobe's default tone curve, 0..1 to 0..1
```
- Harness adds `renderPatch(spec: {camera?: 'identity', exposure?: number, baseCurve?: boolean, pixels: number[][]}): Promise<number[][]>` (renders a tiny synthetic image and returns sRGB 0..255 triples) and `renderSample(name, options): Promise<{width, height, png: string}>`.

- [ ] **Step 1:** Write `baseCurve.test.ts`: `baseCurve(0) === 0`, `baseCurve(1) === 1`, strictly increasing over 1025 samples, `baseCurve(0.18) > 0.18`. Implement `baseCurve` from the 1025-entry table of `dng_tone_curve_acr3_default` in Adobe's DNG SDK source (`dng_render.cpp`), fetched from the published SDK, with linear interpolation; record the source URL and SDK version in a comment. Run. Expected: PASS.
- [ ] **Step 2:** Write `tests/gpu/base.test.mjs`: with an identity camera transform and the base curve disabled, patches `[0,0,0]`, `[0.18,0.18,0.18]`, `[1,1,1]` (linear) come out as sRGB `[0,0,0]`, `[118,118,118]`, `[255,255,255]` within ±1; a neutral patch stays neutral (channel spread ≤ 1) with the real camera transform when `tools/local.json` exists; exposure +1 turns linear 0.18 into the sRGB value of 0.36 (`[162,162,162]` ±1); a saturated ProPhoto colour outside sRGB is clipped, not wrapped; `createRenderer` on a canvas whose `getContext('webgl2')` returns null throws `RendererUnavailable`; after `WEBGL_lose_context.loseContext()` then `restoreContext()` the callback fires and a new `render()` gives the same pixels as before.
- [ ] **Step 3:** Run `npm run test:gpu`. Expected: FAIL.
- [ ] **Step 4:** Implement. Passes, all in RGBA16F targets: (1) `base`: camera RGB × `cameraToProPhoto`, hue/sat map as a 3D texture indexed by hue, saturation, value of the linear ProPhoto colour (DNG specification, "ProfileHueSatMap"), exposure gain `2^(exposure + baselineExposureOffset)`, profile look table the same way, then `baseCurve` applied per channel through a 1025-wide LUT texture; (2) `output`: linear ProPhoto to linear sRGB matrix, clip, sRGB encoding. Keep textures and programs across renders; rebuild them all in the context-restored handler.
- [ ] **Step 5:** Run `npm run test:gpu`. Expected: PASS. Save `renderSample('DSC02047.ARW')` to `samples/compare/base-DSC02047.png` and look at it: a plausible photo, not tinted.
- [ ] **Step 6:** Commit: `Add the WebGL renderer with the camera profile and base tone curve`.

### Task 8: Settings layers, global controls

**Files:**
- Create: `src/domain/recipe/curves.ts`, `src/domain/recipe/curves.test.ts`, `src/domain/recipe/layer.ts`, `src/domain/recipe/layer.test.ts`, `src/engine/gl/shaders/adjust.frag.glsl`, `tests/gpu/adjust.test.mjs`
- Modify: `src/engine/gl/renderer.ts`, `src/engine/tuning.ts`, `src/harness/main.ts`

**Interfaces:**
- Consumes: `LookSettings`.
- Produces:

```ts
export function pointCurveLut(points: CurvePoints | undefined, size?: number): Float32Array;   // default 256, natural cubic spline through the points, clamped 0..1, identity when undefined
export function parametricCurveLut(v: { shadows: number; darks: number; lights: number; highlights: number; shadowSplit: number; midtoneSplit: number; highlightSplit: number }, size?: number): Float32Array;
export interface LayerParams {
  exposure: number;                                   // EV
  contrast: number; highlights: number; shadows: number; whites: number; blacks: number;   // -1..1
  texture: number; clarity: number; dehaze: number; vibrance: number; saturation: number;   // -1..1
  curveLut: Float32Array;                             // 256 x 4 (master with parametric composed in, then red, green, blue)
  hsl: Float32Array;                                  // 8 bands x (hue, saturation, luminance), -1..1, order red, orange, yellow, green, aqua, blue, purple, magenta
  grade: { shadows: [number, number, number]; midtones: [number, number, number]; highlights: [number, number, number]; global: [number, number, number]; blending: number; balance: number }; // each triple: hue degrees, saturation 0..1, luminance -1..1
  calibration: { shadowTint: number; red: [number, number]; green: [number, number]; blue: [number, number] };   // hue, saturation, -1..1
  grayscale: boolean;
  grain: { amount: number; size: number; roughness: number };        // 0..1
  vignette: { amount: number; midpoint: number; feather: number; roundness: number };   // amount -1..1, others 0..1 (roundness -1..1)
}
export function layerFromSettings(s: LookSettings): LayerParams;      // maps the crs names; missing values are neutral
export function scaleLayer(p: LayerParams, k: number): LayerParams;   // k in 0..1 scales every departure from neutral (used by "Intensità" in stage 2)
export interface RenderRecipe {
  layers: LayerParams[];                               // applied in array order
  table: { table: RgbTable; amount: number } | null;
  tablePosition: 'afterLayers' | 'betweenLayers';      // betweenLayers: after layers[0]
  seed: number; baseCurveEnabled: boolean;
}
```

- [ ] **Step 1:** Write `curves.test.ts`: undefined points give the identity LUT (`lut[i] === i/255`); points `[[0,0],[128,160],[255,255]]` give `lut[128]` = 160/255 within 1e-6 and a monotone LUT; points `[[0,2],[255,251]]` give `lut[0] = 2/255`, `lut[255] = 251/255`; `parametricCurveLut` with all zeros is the identity, with `lights: 50` raises `lut[160]` and leaves `lut[0]` and `lut[255]` fixed.
- [ ] **Step 2:** Write `layer.test.ts`: `layerFromSettings` of empty settings equals `scaleLayer(anything, 0)` field by field (the neutral layer); `Contrast2012: 12` gives `contrast: 0.12`; `SplitToningShadowHue: 213, SplitToningShadowSaturation: 23` give `grade.shadows = [213, 0.23, 0]`; `SplitToningBalance: -17` gives `grade.balance: -0.17`; `ColorGradeBlending` missing gives `blending: 0.5`; `HueAdjustmentGreen: 8` lands at `hsl[3*3+0] = 0.08`; `GrainSize` missing gives `size: 0.25`, `GrainFrequency` missing gives `roughness: 0.5`; `PostCropVignetteMidpoint` and `Feather` missing give 0.5; sharpening keys are ignored; `scaleLayer(p, 0.5)` halves `contrast` and moves `curveLut` halfway to the identity.
- [ ] **Step 3:** Write `tests/gpu/adjust.test.mjs` on a 16-patch synthetic image (greys and the six primaries and secondaries at two lightnesses): a neutral layer changes no pixel by more than 1; two neutral layers likewise; `contrast: 0.5` darkens the patch at sRGB 64 and brightens the one at 192 and leaves 128 within 3; `whites: 0.5` raises the lightest grey more than the mid grey; `blacks: -0.5` lowers the darkest grey more than the mid grey; `saturation: -1` makes every patch neutral (spread ≤ 2); `vibrance: 0.5` increases the chroma of the low-chroma patches more than that of the primaries; `hsl` saturation −1 on the red band neutralises the red patch and leaves the blue patch within 2; hue +1 on the green band moves green towards aqua (blue channel rises); `grade.shadows = [240, 0.5, 0]` raises blue relative to red in the dark grey and changes the light grey by less than a third as much; `grayscale: true` gives neutral patches; a master curve LUT of `[[0,0],[128,160],[255,255]]` turns the grey at 128 into 160 ± 2; `exposure: 1` in a layer equals `exposure: 1` set in the base pass within 1.
- [ ] **Step 4:** Run `npm test` and `npm run test:gpu`. Expected: FAIL.
- [ ] **Step 5:** Implement. The adjust pass works on base-curved ProPhoto values encoded with the sRGB transfer curve, in this order: whites and blacks (levels), contrast (symmetric power sigmoid around 0.5), curve LUT, calibration, HSL (cosine-weighted bands centred at hues 0, 30, 60, 120, 180, 240, 270, 300 degrees; hue range ±30° at full value), vibrance and saturation, colour grading (luminance-weighted tints; `balance` shifts the shadow/highlight crossover, `blending` widens the overlap), grayscale. The summed `exposure` of all layers is applied in the base pass. Every strength constant goes in `tuning.ts` with a one-line comment.
- [ ] **Step 6:** Run both test commands. Expected: PASS. Commit: `Add settings layers with the global controls`.

### Task 9: Local-contrast controls, grain and vignette

**Files:**
- Create: `src/engine/gl/shaders/blur.frag.glsl`, `src/engine/gl/shaders/finish.frag.glsl`, `tests/gpu/local.test.mjs`
- Modify: `src/engine/gl/renderer.ts`, `src/engine/gl/shaders/adjust.frag.glsl`, `src/engine/tuning.ts`

**Interfaces:**
- Consumes: `LayerParams`, `RenderRecipe`.
- Produces: `Renderer.render` honours `highlights`, `shadows`, `texture`, `clarity`, `dehaze`, `grain`, `vignette`; the `view` argument renders any sub-rectangle with the blur maps, grain pattern and vignette computed in whole-image coordinates.

- [ ] **Step 1:** Write `tests/gpu/local.test.mjs` on a synthetic 512x384 image (left half dark grey, right half light grey, a soft gradient band between, fine checker texture in one corner): `highlights: -1` darkens the light half by at least 10 and the dark half by at most 3; `shadows: 1` does the mirror; `clarity: 1` increases the difference across the band edge and leaves the means of both halves within 4; `texture: 1` increases the checker contrast and changes the flat areas by at most 1; `dehaze: 1` lowers the darkest values and raises saturation of a tinted patch; `vignette.amount: -1` darkens the corners by at least 40 and the centre by at most 2, and its shape is centred on the crop, not on the uncropped image; grain with `amount: 0.5`, seed 1, rendered twice is identical, and with seed 2 differs; rendering the image as four tiles through `view` and stitching equals the single render within 1 on every pixel, including across tile borders.
- [ ] **Step 2:** Run `npm run test:gpu`. Expected: FAIL.
- [ ] **Step 3:** Implement: two blurred luminance maps of the base pass, built once per image at a long edge of at most 2048 pixels (fine, radius about 0.4 % of the long edge) and 512 pixels (coarse, about 4 %), separable Gaussian. Highlights and shadows are exposure changes weighted by the coarse map; clarity and dehaze use the coarse map, texture the fine map; all sampled by whole-image coordinates. The `finish` pass adds grain (hash noise keyed on whole-image pixel position and seed, scaled by `size`, strongest in the midtones) and the vignette (highlight-priority style: an exposure falloff by distance from the crop centre), then sRGB output.
- [ ] **Step 4:** Run `npm run test:gpu`. Expected: PASS. Commit: `Add local-contrast controls, grain and vignette`.

### Task 10: Colour table and look recipes

**Files:**
- Create: `src/engine/gl/shaders/table.frag.glsl`, `src/domain/recipe/buildRecipe.ts`, `src/domain/recipe/buildRecipe.test.ts`, `tests/gpu/table.test.mjs`
- Modify: `src/engine/gl/renderer.ts`

**Interfaces:**
- Consumes: `Look`, `StoredProfile`, `decodeRgbTable`, `layerFromSettings`, `RenderRecipe`.
- Produces:

```ts
export interface RecipeOptions { order: 'profileFirst' | 'lookFirst'; tablePosition: 'afterLayers' | 'betweenLayers'; seed: number; }
export const defaultRecipeOptions: RecipeOptions;        // { order: 'lookFirst', tablePosition: 'afterLayers', seed: 1 } until Task 11 decides
export function buildRecipe(look: Look | null, profile: StoredProfile | null, options?: RecipeOptions): { recipe: RenderRecipe; profileMissing: boolean };
```

- [ ] **Step 1:** Write `buildRecipe.test.ts`: `look: null` gives no layers and no table; a look with its profile gives two layers in the order asked, the decoded table and `amount = look.profileAmount`; a look whose `profileUuid` is set but `profile` is null gives one layer, `table: null` and `profileMissing: true`; a profile whose `tableEncoded` is null gives `table: null` and `profileMissing: false`; an `amount` above the table's `maxAmount` is clamped.
- [ ] **Step 2:** Write `tests/gpu/table.test.mjs`: an identity table changes no pixel by more than 1 at any amount; a table that inverts red (node value 65535 − identity on the red axis) turns the red patch `[255,0,0]` into `[0,0,0]` ± 2 at amount 1 and leaves it unchanged at amount 0; at amount 0.5 the result is the midpoint ± 2; the table is applied to sRGB-encoded sRGB-primaries values (a test table that maps only the node nearest sRGB `[0.5,0.5,0.5]` affects the patch whose output is 128, not the one whose linear value is 0.5); `tablePosition: 'betweenLayers'` with a second layer of `saturation: -1` gives neutral output, while `'afterLayers'` with a tinting table does not.
- [ ] **Step 3:** Run both test commands. Expected: FAIL. Implement: the table is a 32x32x32 RGB16F 3D texture with linear filtering and half-texel scale and offset; amounts above 1 extrapolate, `out = in + amount * (table(in) − in)`.
- [ ] **Step 4:** Run both test commands. Expected: PASS. Commit: `Apply RNI colour tables and build look recipes`.

### Task 11: Comparison with Lightroom and tuning

**Files:**
- Create: `src/domain/compare/ciede2000.ts`, `src/domain/compare/ciede2000.test.ts`, `tools/compare/run.mjs`, `tools/compare/readExportSettings.mjs`, `docs/notes/2026-12-fidelity.md`
- Modify: `src/harness/main.ts`, `src/engine/tuning.ts`, `src/domain/recipe/buildRecipe.ts` (final `defaultRecipeOptions`), `CLAUDE.md`

**Interfaces:**
- Consumes: everything above.
- Produces: `npm run compare` writes `samples/compare/report.json` and one side-by-side PNG per reference image.

**Needs from the user before Step 4:** the four unedited exports (`DSC01985-base.jpg` and so on, profile "Adobe Standard", everything reset). The four look exports already exist.

- [ ] **Step 1:** Write `ciede2000.test.ts`: identical colours give 0; Lab `(50, 2.6772, −79.7751)` against `(50, 0, −82.7485)` gives 2.0425 ± 1e-4 (first pair of the Sharma, Wu and Dalal test data); sRGB white is Lab `(100, 0, 0)` within 1e-2. Implement `srgbToLab` (D65) and `ciede2000`. Run `npm test`. Expected: PASS.
- [ ] **Step 2:** Write `readExportSettings.mjs`: reads the XMP packet of a Lightroom JPEG and returns its `crs:` values, crop, look name and lens-profile flag.
- [ ] **Step 3:** Write `tools/compare/run.mjs`: for each `<photo>-<name>.jpg` in `samplesDir`, find the look whose title matches `<name>` among the presets in `presetsDir` (`base` means no look), decode the ARW at half size, render the default framing downscaled to a long edge of 1376 pixels with grain off, downscale the reference the same way, and report mean and 95th-percentile CIEDE2000, the options used and the seed. It accepts `--order`, `--table-position` and `--set key=value` for tuning constants so that variants can be compared without editing code. The report records, for each row, whether the reference had a lens profile on.
- [ ] **Step 4:** Run `npm run compare` on the base exports alone. Record the numbers in `docs/notes/2026-12-fidelity.md`. If the mean is above about 5, the base rendering is investigated first (white balance, camera transform, base curve, baseline exposure) before any look is tuned; record what was tried, including what did not help.
- [ ] **Step 5:** Run the four combinations of `--order` and `--table-position` on the four look exports. Record all sixteen results in the notes, choose the combination with the lowest mean over the four, set `defaultRecipeOptions` to it, and state in the notes how clear the margin was.
- [ ] **Step 6:** Tune the constants in `tuning.ts`, one control family at a time in the order contrast and levels, highlights and shadows, clarity and texture, colour grading, HSL; keep a change only when it lowers the mean over all references; record every run in the notes. Stop when a family's best change improves the mean by less than 0.1.
- [ ] **Step 7:** Write the final table of numbers and the side-by-side PNG paths in the notes and a five-line summary in `CLAUDE.md`. Commit: `Measure and tune fidelity against Lightroom exports`. The user looks at the side-by-side images and judges whether to move on; that judgement, not a threshold, ends the task.

### Task 12: Bare screen and full-resolution export

**Files:**
- Create: `src/engine/export/exportJpeg.ts`, `src/engine/export/tiles.ts`, `src/engine/export/tiles.test.ts`, `src/ui/Workbench.tsx`, `src/ui/Workbench.test.tsx`, `tests/gpu/export.test.mjs`, `tests/e2e/smoke.mjs`
- Modify: `src/App.tsx`, `package.json` (`e2e`)

**Interfaces:**
- Consumes: `decodeRaw`, `createRenderer`, `buildRecipe`, `cameraTransform`, `db`.
- Produces:

```ts
export function planTiles(width: number, height: number, tile: number): { x: number; y: number; width: number; height: number }[];
export function exportJpeg(bytes: ArrayBuffer, recipe: RenderRecipe, camera: CameraTransform | null, opts?: { quality?: number; onProgress?: (fraction: number) => void }): Promise<Blob>;   // full-size decode, default framing, quality 0.95
export function exportFileName(original: string, lookTitle: string | null): string;   // "DSC01985-Titolo Finto.jpg", "DSC01985.jpg" without look; characters \ / : * ? " < > | removed
```

- [ ] **Step 1:** Write `tiles.test.ts`: `planTiles(5504, 4128, 2048)` returns 9 tiles that cover every pixel exactly once, the last column 1408 wide and the last row 32 high; `planTiles(100, 100, 2048)` returns one tile; `exportFileName` cases as in the comment above. Run, FAIL, implement, PASS.
- [ ] **Step 2:** Write `tests/gpu/export.test.mjs` (skipped without `tools/local.json`): exporting `DSC02047.ARW` with no look gives a JPEG blob that decodes to 5504x4128; its downscaled content matches the half-size preview render within a mean CIEDE2000 of 1.5; the worker and the full-size buffers are released (a second export in the same page succeeds).
- [ ] **Step 3:** Implement `exportJpeg`: full-size decode, blur maps from a downscaled copy, render tile by tile with `view`, copy each tile into a 2D canvas of the framing's size, `toBlob('image/jpeg', quality)`.
- [ ] **Step 4:** Write `Workbench.test.tsx` (renderer and decoder mocked): the screen shows `Apri foto`, a look selector listing stored looks by `year · title` with the first entry `Nessun look`, and `Esporta JPEG` disabled until a photo is open; choosing a look whose profile is missing shows `Profilo pellicola mancante: il look è reso senza la sua pellicola.`; a `DecodeError` shows `Non riesco ad aprire questo file. Scegli un file RAW della fotocamera.` and the open button stays usable; `RendererUnavailable` shows `Questo browser non supporta la grafica necessaria (WebGL2).`; after export the blob is passed to `navigator.share` when `navigator.canShare({files})` is true, otherwise downloaded.
- [ ] **Step 5:** Implement `Workbench` and mount it in `App` next to `ImportPanel`. Preview uses the half-size decode scaled to the screen.
- [ ] **Step 6:** Write `tests/e2e/smoke.mjs` following `../pawfolio/tests/e2e/smoke.mjs`: build, serve `dist` under `/rawCinema/`, phone viewport, the page loads, reloads offline, shows the two buttons; when `tools/local.json` exists it also imports the real files, opens a sample, picks the first look and receives a download.
- [ ] **Step 7:** Run `npm test`, `npm run typecheck`, `npm run test:gpu`, `npm run e2e`. Expected: PASS. Commit: `Add the bare screen and full-resolution export`.

### Task 13: Publish and check on the phone

**Files:**
- Create: `.github/workflows/deploy.yml` (copy of pawfolio's: test, typecheck, build, deploy `dist`)
- Modify: `CLAUDE.md`, `README.md`, `HANDOFF.md` (replace with a short pointer to the spec, plan and notes)

- [ ] **Step 1:** Add the workflow; run `npm run build` and confirm no file from `samples/`, no `.xmp`, no `.dcp` is in `dist` (`find dist -iname "*.xmp" -o -iname "*.dcp" -o -iname "*.arw"` prints nothing). Commit: `Add the deploy workflow`.
- [ ] **Step 2 (needs the user):** ask before pushing and before switching GitHub Pages from "branch" to "GitHub Actions"; say that the spike URL stops working. After approval: push, switch (`gh api -X PUT repos/Mosk0vich314/rawCinema/pages -f build_type=workflow`), wait for the run, load the site with Playwright and check for console errors.
- [ ] **Step 3 (needs the user, on the phone):** the user copies a zip of the RNI folder, the zip of their preset group and the Adobe Standard `.dcp` to the phone, imports them, opens an ARW, picks a look, exports. Ask them to report: import time, time to first preview, whether full-size export completes, and how the exported photo looks next to Lightroom's. Record the answers in `docs/notes/2026-12-fidelity.md` and `CLAUDE.md`.
- [ ] **Step 4:** If full-size export fails on the phone, lower the tile size to 1024 and release the full-size decode buffer before `toBlob` (copy tiles straight to the canvas as they are rendered); re-test; record the outcome. Commit.

## Not in this plan

Stages 2 to 4 of the spec (Sala di proiezione and the visual direction, Fotogramma, Banco di sviluppo), the JSON backup of looks, and editing a look's card in the app. Each gets its own plan after this one is done and the user has judged the fidelity.
