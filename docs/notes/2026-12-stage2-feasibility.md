# Stage 2 feasibility: the "sala di proiezione" strip

Can the app show the opened photo rendered in every look (36 looks today) as a strip of thumbnails, with the renderer
as it is? Measured on 2026-12-17 on the PC, not on the phone. **The phone is the open question**: the two PC backends
below bracket it from both sides and neither is a phone GPU.

## Method

`node tools/stage2/thumbnails.mjs --backend d3d11 --quality-all` and `node tools/stage2/thumbnails.mjs --backend
swiftshader` (the script skips itself without `tools/local.json`). It drives the GPU harness
(`window.__harness.thumbnailBench` and `thumbnailQuality` in `src/harness/main.ts`) with the 36 presets of the group
"RNI CINEMA · Fotografia d'autore" and their film profiles from `tools/local.json` (33 distinct profiles, every colour
table 32 divisions), and one sample photo, DSC02047, decoded at half size (3120x2084, framing 2752x2064). The full
output is written to `samples/stage2/thumbnails-<backend>.json` (git-ignored).

- Backends. Headless Chromium (Playwright's, version 160) renders WebGL with **SwiftShader**, a software renderer on
  the CPU, unless told otherwise; this is also what `npm run test:gpu` has been running on. `--backend d3d11` passes
  `--use-angle=d3d11 --ignore-gpu-blocklist`, and the page then reports the PC's **NVIDIA GeForce RTX 4070 Ti SUPER**
  through ANGLE's Direct3D 11 backend (a desktop GPU many times faster than a phone's).
- Sizes. Thumbnail long edges 320, 640, 960 and 1920 pixels: 320 and 640 CSS pixels at a device pixel ratio of 1 and 3
  (320x240, 640x480, 960x720, 1920x1440 for the 4:3 framing).
- The current way. One renderer; `setImage` with the half-size decode and `setCamera` with the Adobe Standard
  profile once; then for each look `buildRecipe`, `setRecipe`, `render` of the whole framing at thumbnail size (the
  renderer scales in its base pass), `readPixels`. Times per thumbnail: recipe (CPU), setRecipe (CPU side of the
  uploads), render until the GPU is done, read-back. Delivery by `drawImage` of the WebGL canvas into a 2D canvas was
  timed as an alternative to `readPixels`.
- Waiting for the GPU. `gl.finish()` does not wait for the GPU in Chromium: draws timed with it took microseconds
  and the work surfaced later. The script instead reads one pixel that depends on the work (the canvas just copied from
  the result, or the target just drawn). In the "attributed" run every draw is followed by such a read and timed by
  pass (luminance maps, the passes at thumbnail size, the rest), which slows the render down; the "plain" runs (two,
  to show the spread) wait only once per thumbnail.
- First thumbnail = renderer creation + `setImage` + `setCamera` + the first look. The decode (about 0.45-0.5 s on
  the PC) and parsing all 36 looks and profiles (about 35-40 ms, done once at import in the app) are not included.
- Quality. For each of the four sample photos, each look (grain off) and each long edge: the reference is the half-size
  render of the framing at its own size, area-averaged down to the thumbnail (on sRGB-encoded values, as the comparison
  tool averages); against it, (a) the renderer's own render at thumbnail size (the current way) and (b) the render of a
  reduced copy of the framing (the half-size camera data area-averaged to thumbnail size on the CPU, then rendered at its
  own size). CIEDE2000 per pixel, mean and 95th percentile per look.

## Times (36 thumbnails, milliseconds)

RTX 4070 Ti SUPER (d3d11), second plain run; the attributed run's split of the render in brackets.

| Long edge | First | Total | Recipes | setRecipe | Render [maps / passes / other] | Read-back | drawImage instead |
|---|---|---|---|---|---|---|---|
| 320 | 77 | 405 | 203 | 40 | 107 [55 / 49 / 73] | 10 | 23 |
| 640 | 73 | 442 | 204 | 40 | 132 [59 / 72 / 84] | 22 | 44 |
| 960 | 85 | 517 | 216 | 40 | 177 [69 / 104 / 92] | 40 | 73 |
| 1920 | 139 | 1036 | 217 | 59 | 384 [73 / 263 / 142] | 324 | 274 |

The first plain run gave totals of 533, 351, 386 and 795 ms; its first thumbnail at 320 took 229 ms because the first
renderer of the page compiled its shaders (161 ms; 8 ms afterwards). Uploading the half-size image (`setImage`) took
33-43 ms.

SwiftShader (software), second plain run; attributed split in brackets.

| Long edge | First | Total | Recipes | Render [maps / passes / other] | Read-back | Reduced copy: resample + 36 thumbnails |
|---|---|---|---|---|---|---|
| 320 | 1083 | 5036 | 226 | 4723 [4687 / 381 / 211] | 12 | 975 |
| 640 | 1364 | 6329 | 277 | 5933 [4355 / 1276 / 244] | 28 | 2555 |
| 960 | 1418 | 8154 | 294 | 7711 [4619 / 2710 / 270] | 57 | 4947 |
| 1920 | 1686 | 16252 | 238 | 15669 [4719 / 10761 / 453] | 260 | 16615 |

With the RTX the reduced copy changed little (totals 389, 463, 621 and 1379 ms, of which the CPU resample took 71, 107,
201 and 664 ms).

Observations:

- **Recipes are the largest item on the RTX** at every size up to 960: about 210 ms for 36 looks. Almost all of it is
  decoding the colour tables (`decodeRgbTable`: 211 ms for the 36 tables, 3 ms for the two settings layers of every
  look, timed separately in the same page). The tables do not depend on the photo.
- **The luminance maps are shared across looks only while the summed exposure stays the same.** All 36 looks use a
  local control (highlights, shadows, clarity, texture or dehaze), and their layers sum to 2 distinct exposures. The
  renderer keeps one pair of maps keyed by the base pass (exposure included), so in preset order it built them 4 times
  for 36 looks (each time the exposure changed from the previous look); 2 builds would be the minimum.
- **The maps do not shrink with the thumbnail.** They are built from the whole image at a long edge of up to 2048 pixels
  (FINE_MAP_LONG_EDGE) and 512, so their cost is the same at 320 as at 1920. On SwiftShader one build took about 1.1-1.2 s
  and the maps were about 89 % of the render time at 320; on the RTX about 14-18 ms per build. Fed a reduced copy, the renderer
  builds them at the copy's size, which is why the reduced copy was 5 times faster on SwiftShader at 320 and no faster at
  1920.
- **The passes scale with the thumbnail's pixels**: on the RTX about 1.4 ms per thumbnail at 320 and 7 ms at 1920
  (attributed, so including a wait per draw); on SwiftShader about 11 ms at 320 and 300 ms at 1920.
- **Read-back is negligible up to 960 and not at 1920** (about 8-9 ms and 11 MB per thumbnail). `drawImage` of the WebGL
  canvas cost about the same at 1920 and less at 320-640 on the RTX.

## Quality: reduced copy against the current way

Mean CIEDE2000 against the area-averaged full render, averaged over the 36 looks (in brackets the worst look's mean),
for the four photos:

| Long edge | Current way (renderer scales the half-size image) | Reduced copy |
|---|---|---|
| 320 | 1.06-2.10 (worst 2.07-4.95) | 0.26-0.57 (worst 0.45-1.08) |
| 640 | 0.83-1.62 (worst 1.70-4.39) | 0.21-0.44 (worst 0.37-1.03) |
| 960 | 0.67-1.33 (worst 1.41-3.80) | 0.20-0.40 (worst 0.34-1.00) |
| 1920 | 0.30-0.57 (worst 0.58-1.53) | 0.20-0.36 (worst 0.33-0.88) |

The 95th percentiles of the current way reach 3.8-7.7 at 320, those of the reduced copy 1.0-1.9.

The worry was that rendering small would change the look, since local contrast depends on scale. It does not, by
these numbers: the reduced copy stays within a mean of about 0.6 of the properly downscaled full render. It is the
current way that differs visibly: its base pass samples the half-size image bilinearly at each thumbnail pixel, with
no averaging over the pixels in between, so fine detail and noise alias (8.6 source pixels per thumbnail pixel along each
axis at 320). The same applies, more mildly, to the workbench preview, which renders the 2752-pixel framing into a canvas as
wide as it is on screen (about 1440 device pixels if it spans the S25 Ultra's screen, comparable to the 1920 row). Not measured: whether the difference is visible to
the user on the phone's screen.

## Design consequences for Stage 2

1. **Render thumbnails from a reduced, averaged copy of the framing**, not by asking the renderer to scale the
   half-size image. It is closer to the true downscale (mean 0.2-0.6 against 0.3-2.1) and makes the luminance maps
   cheap, which on a slow GPU is most of the cost (5 times faster at 320 on SwiftShader). The resample on the CPU in
   JavaScript took 70-170 ms at 320 and 660-780 ms at 1920 on the PC; doing it once per photo and size, or on the GPU
   (an averaging pass or mipmaps), is a Stage 2 choice to measure.
2. **Decode each look's colour table once and keep it**, since it is the largest CPU cost (about 6 ms per look on the
   PC, 210 ms for the strip) and does not depend on the photo: cache the decoded tables (or the whole recipes) for the
   session, or store them decoded at import. 33 of 36 looks have their own profile, so sharing tables between looks
   saves little.
3. **Order the work so the maps are built once per exposure and the first thumbnails come early**: sort or group looks
   by summed exposure (or keep one map pair per exposure), render the thumbnails in view first, and keep finished
   thumbnails as encoded images or bitmaps rather than RGBA arrays (36 thumbnails at 960x720 are 100 MB as RGBA, at
   1920x1440 400 MB). At a device pixel ratio of 3, 320 CSS pixels (960 device pixels) costs about half of 640.

## To measure on the phone

The PC numbers say the strip is cheap on a desktop GPU (under 0.6 s up to 960) and slow in software (5-8 s up to 960,
most of it maps); the phone lies somewhere between and only the phone can say where. Needed: time of the first
thumbnail and of all 36 at 960 device pixels, with the maps at 2048 against a reduced copy; one colour-table decode on
the phone's CPU; read-back against `drawImage`; peak memory with the strip and the workbench open together; and
whether the WebGL context survives (no loss) while the strip renders. The harness is not deployed, so this needs a
timing readout in the Stage 2 build (or a debug page).
