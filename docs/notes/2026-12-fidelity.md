# Fidelity against Lightroom exports

**PROVISIONAL (Task 11, part A).** The four unedited ("base") exports do not exist yet, so the base rendering has not
been measured. Every number below comes from the four look exports only. No constant in `src/engine/tuning.ts` and
no field of `defaultRecipeOptions` was changed: tuning look sliders before the base rendering is measured would hide
base-rendering errors inside slider constants. Part B (base exports, then the order choice and tuning) follows once the
files exist.

## The tool

`npm run compare` (`tools/compare/run.mjs`) does, for each `<photo>-<name>.jpg` in `samplesDir` with `<photo>.ARW`
beside it:

1. `<name>` `base` means an unedited export (no look). Any other `<name>` is a look title: the preset name after
   `YYYY · `, searched among the presets of `presetsDir`, preferring the group "RNI CINEMA · Fotografia d'autore".
   The look's film profile is the settings file whose UUID is the one in the look's `crs:Look`, searched in
   `presetsDir` and then `rniDir`.
2. It reads the XMP packet of the reference (`tools/compare/readExportSettings.mjs`) and checks that what the export
   says was applied is what will be rendered: the look's settings and the film profile's own settings, each turned into
   renderer parameters with `layerFromSettings`, must be equal (to 1e-5); the film profile's UUID and amount must match;
   white balance must be "As Shot" and the camera profile "Adobe Standard"; and the export's colour-table id must equal
   the table digest of the film profile (`tools/compare/tableDigest.mjs`, see the finding below). A reference that
   fails a check is listed with its problems and not measured (`--allow-mismatch` measures it anyway, marked).
3. It decodes the ARW at half size, renders the camera's default crop (2752x2064 at half size, the framing of the
   5504x4128 exports) with grain off and the given options, box-downscales the render by 2 and the reference by 4 to
   1376x1032 (averages of sRGB-encoded values), and computes CIEDE2000 per pixel on sRGB (D65) values
   (`src/domain/compare/ciede2000.ts`). It reports the mean, the 95th percentile, the mean L* of each image and their
   difference.
4. It prints a line for each expected base file that is missing, writes `samples/compare/<label>/report.json` and one
   PNG per reference (render | reference | CIEDE2000 map, black 0 to white 20 and above), and copies the latest report
   to `samples/compare/report.json` (all git-ignored).

Options: `--order lookFirst|profileFirst`, `--table-position afterLayers|betweenLayers`, `--seed N` (default 1; grain
is off, so the seed does not affect these numbers), `--refs all|base|looks`, `--label NAME` and `--set KEY=VALUE`
(repeatable). `KEY` is a constant of `src/engine/tuning.ts`, overridden for that run only (the file is not edited;
the tool checks that the page sees the new value), or `extraExposure`, stops added to the camera profile's baseline
exposure offset in the base pass. The camera's own baseline exposure is not applied by the renderer; `extraExposure`
exists to explore that effect, not to correct it.

To re-run the sixteen results below (seed 1):

```
npm run compare -- --refs looks --order lookFirst --table-position afterLayers --seed 1
npm run compare -- --refs looks --order lookFirst --table-position betweenLayers --seed 1
npm run compare -- --refs looks --order profileFirst --table-position afterLayers --seed 1
npm run compare -- --refs looks --order profileFirst --table-position betweenLayers --seed 1
```

Running `lookFirst afterLayers` twice (once with the defaults, once with explicit options) gave identical numbers.

## Settings checks (2026-12-16)

All four look exports passed every check: the look's and the film profile's settings found in the folders equal what
each export says was applied, white balance "As Shot", camera profile "Adobe Standard". Base exports missing:
`DSC01985-base.jpg`, `DSC02029-base.jpg`, `DSC02047-base.jpg`, `DSC02052-base.jpg`.

Finding: the colour-table id in an export's XMP is not the id written in the film profile file. It is the MD5 of the
table's inflated payload (the bytes after zlib inflation, header and tail included). This held for all four
references, so the tool compares that digest.

`DSC02047-Roma.jpg` was exported with a lens profile on (`crs:LensProfileEnable="1"`); the other three with it off.
Lens corrections are a recorded renunciation, so Roma's geometry and corner brightness may differ from the render for
that reason alone.

## Results: four orders on the four look exports (PROVISIONAL)

| Order | Table position | Reference | Lens profile | Mean ΔE00 | p95 ΔE00 | Mean L* render | Mean L* reference | ΔL* (render − reference) |
|---|---|---|---|---|---|---|---|---|
| lookFirst | afterLayers | DSC01985-Blade Runner 2049.jpg | off | 23.70 | 43.95 | 26.86 | 6.64 | 20.23 |
| lookFirst | afterLayers | DSC02029-Paris, Texas.jpg | off | 22.56 | 42.86 | 56.73 | 31.25 | 25.48 |
| lookFirst | afterLayers | DSC02047-Roma.jpg | on | 17.31 | 43.55 | 47.71 | 29.81 | 17.90 |
| lookFirst | afterLayers | DSC02052-Il conformista.jpg | off | 25.77 | 46.88 | 51.57 | 22.26 | 29.31 |
| lookFirst | betweenLayers | DSC01985-Blade Runner 2049.jpg | off | 23.94 | 45.01 | 27.09 | 6.64 | 20.45 |
| lookFirst | betweenLayers | DSC02029-Paris, Texas.jpg | off | 22.56 | 42.86 | 56.73 | 31.25 | 25.48 |
| lookFirst | betweenLayers | DSC02047-Roma.jpg | on | 16.83 | 43.79 | 47.07 | 29.81 | 17.26 |
| lookFirst | betweenLayers | DSC02052-Il conformista.jpg | off | 25.77 | 46.88 | 51.57 | 22.26 | 29.31 |
| profileFirst | afterLayers | DSC01985-Blade Runner 2049.jpg | off | 23.68 | 43.83 | 26.46 | 6.64 | 19.82 |
| profileFirst | afterLayers | DSC02029-Paris, Texas.jpg | off | 22.56 | 42.86 | 56.73 | 31.25 | 25.48 |
| profileFirst | afterLayers | DSC02047-Roma.jpg | on | 15.51 | 44.23 | 45.38 | 29.81 | 15.57 |
| profileFirst | afterLayers | DSC02052-Il conformista.jpg | off | 25.77 | 46.88 | 51.57 | 22.26 | 29.31 |
| profileFirst | betweenLayers | DSC01985-Blade Runner 2049.jpg | off | 22.27 | 42.24 | 25.57 | 6.64 | 18.93 |
| profileFirst | betweenLayers | DSC02029-Paris, Texas.jpg | off | 22.64 | 43.19 | 56.13 | 31.25 | 24.89 |
| profileFirst | betweenLayers | DSC02047-Roma.jpg | on | 15.01 | 45.11 | 44.57 | 29.81 | 14.76 |
| profileFirst | betweenLayers | DSC02052-Il conformista.jpg | off | 25.96 | 47.54 | 51.38 | 22.26 | 29.13 |

Mean over the four references:

| Order | Table position | Mean of the four means | Mean of the four p95 |
|---|---|---|---|
| lookFirst | afterLayers | 22.33 | 44.31 |
| lookFirst | betweenLayers | 22.27 | 44.63 |
| profileFirst | afterLayers | 21.88 | 44.45 |
| profileFirst | betweenLayers | 21.47 | 44.52 |

## Other runs

Two more runs, both checks of the `--set` plumbing rather than tuning (nothing was kept): an extra exposure of -1.5
stops, to see how much of the difference is overall brightness, and `CONTRAST_STOPS=0.9` instead of 0.6, to see that
an overridden constant reaches the renderer.

| Run | Reference | Mean ΔE00 | p95 ΔE00 | ΔL* |
|---|---|---|---|---|
| `--refs looks --order lookFirst --table-position afterLayers --set extraExposure=-1.5` | DSC01985-Blade Runner 2049.jpg | 13.45 | 25.15 | 8.31 |
| `--refs looks --order lookFirst --table-position afterLayers --set extraExposure=-1.5` | DSC02029-Paris, Texas.jpg | 7.21 | 13.40 | 3.85 |
| `--refs looks --order lookFirst --table-position afterLayers --set extraExposure=-1.5` | DSC02047-Roma.jpg | 9.33 | 19.45 | 7.49 |
| `--refs looks --order lookFirst --table-position afterLayers --set extraExposure=-1.5` | DSC02052-Il conformista.jpg | 6.54 | 10.43 | 4.44 |
| (mean of the four) | | 9.13 | 17.11 | |
| `--refs looks --order lookFirst --table-position afterLayers --set CONTRAST_STOPS=0.9` | DSC01985-Blade Runner 2049.jpg | 23.75 | 44.01 | 20.20 |
| `--refs looks --order lookFirst --table-position afterLayers --set CONTRAST_STOPS=0.9` | DSC02029-Paris, Texas.jpg | 22.48 | 42.94 | 25.35 |
| `--refs looks --order lookFirst --table-position afterLayers --set CONTRAST_STOPS=0.9` | DSC02047-Roma.jpg | 17.42 | 43.68 | 17.98 |
| `--refs looks --order lookFirst --table-position afterLayers --set CONTRAST_STOPS=0.9` | DSC02052-Il conformista.jpg | 25.75 | 47.31 | 29.23 |
| (mean of the four) | | 22.35 | 44.49 | |

## Observations (what the side-by-side images show)

- `DSC01985-Blade Runner 2049` (lookFirst, afterLayers): the render is a warm orange-brown image with lifted shadows in
  which the whole tunnel is readable; the reference is almost black except the lit rock faces and the sleepers. The
  difference map is near white (20 or more) nearly everywhere.
- `DSC02029-Paris, Texas` (lookFirst, afterLayers): the render is much lighter and hazier, with a washed-out sky and
  yellow-green foliage; the reference is darker and more contrasted, with deep shadows in the hill and the flowers and
  a sky that keeps its tone around the sun. Edges line up; there is no visible shift between the two.
- `DSC02047-Roma` (lookFirst, afterLayers, black and white): the render is lighter overall (sky light grey against
  mid grey). The render shows a light halo along the edges of the dark trees and of the mountain against the sky that
  the reference does not have. The reference has a dark round spot near the top centre of the sky that the render does
  not have.
- `DSC02052-Il conformista` with `extraExposure=-1.5`: overall brightness and colours (dark greens, teal water, pale
  sky) are close; the reference's trees and their reflection are darker and more contrasted than the render's. The
  difference map is mid grey over the midtones (roughly 8 to 12) and lighter along foliage edges.

## Interpretation

- The render is brighter than Lightroom on all four references, by 14.8 to 29.3 L* (mean L* of the render minus that
  of the reference, over the sixteen rows). The brief expected the opposite sign (renders darker because the camera's baseline exposure is not
  applied). Brightness dominates the numbers: with -1.5 stops of extra exposure the mean over the four drops from 22.33
  to 9.13 and the residual L* difference is still positive (+3.9 to +8.3). Whether the cause is the base rendering
  (tone curve, exposure scaling of the decoded data, baseline exposure) or the look sliders cannot be told without the
  base exports; this is exactly what part B measures first.
- The order and table position cannot be chosen from these numbers. The spread of the mean over the four is 0.86
  (21.47 to 22.33) against errors of about 22, and two references (`Paris, Texas`, `Il conformista`) give the same
  numbers in three of the four combinations: their film profiles carry no setting that changes the renderer's
  parameters, so only the table position relative to the look layer matters for them. Only `Blade Runner 2049` and
  `Roma` inform the order, and the ranking may change once the brightness difference is fixed.
- The halo seen in `Roma` points at the local-contrast controls (highlights, shadows, dehaze, clarity, which use the
  blurred luminance maps); the dark spot in the reference is probably a sensor dust spot that Lightroom shows and the
  render does not, or the lens profile's correction, but this was not checked.

What these results cannot rule out: a misreading of the reference JPEG. Its values were read without colour management
(the embedded profile is sRGB); a check with Pillow on `DSC01985-Blade Runner 2049.jpg` gave mean RGB 20.3, 19.8, 13.6
after a 4x box reduction, consistent with the tool's mean L* of 6.6 for that reference.


## Task 11-D: why the renders were brighter than Lightroom (2026-12-16)

**Superseded numbers.** Every result above this section (the sixteen rows, the means of the four orders and the two
"other runs") was measured with a decoder that handed the renderer gamma-encoded data. They are kept as the record of
that state; the numbers below replace them.

### Observations

- Reproduced first (`npm run compare -- --refs looks --label 11d-before`, lookFirst, afterLayers, seed 1): the same
  numbers as the first four rows above (mean of the four means 22.33, ΔL* +17.90 to +29.31).
- Independent reference for the base rendering: each ARW embeds a full-size (5504x4128) camera JPEG
  (libraw-wasm `thumbnailData()`). Mean L* (box-reduced to 1376x1032, no colour management) of that JPEG against the
  app's base render (Adobe Standard, no look, grain off, half-size decode, camera framing):

  | Photo | Camera JPEG | App base before | App base after | LibRaw sRGB (BT.709 gamma, no tone curve) |
  |---|---|---|---|---|
  | DSC01985 | 4.76 | 17.34 | 5.32 | 2.62 |
  | DSC02029 | 36.56 | 54.77 | 31.75 | 20.38 |
  | DSC02047 | 39.05 | 56.01 | 33.67 | 19.48 |
  | DSC02052 | 33.38 | 54.94 | 27.15 | 17.19 |

  Medians of L* (camera JPEG / before / after): DSC01985 1.42 / 10.85 / 2.19, DSC02029 23.33 / 49.07 / 16.78,
  DSC02047 55.09 / 78.22 / 47.84, DSC02052 25.87 / 51.80 / 18.33. Before the fix the base render was brighter than
  the camera's own JPEG by 12.6 to 21.6 mean L*, which is far beyond the usual difference between a camera JPEG and a
  raw converter's default.
- Bisection on the pipeline (linear statistics over the camera framing for each stage) showed that the brightness was
  already wrong at the first stage, the data the decoder returns: for DSC02052 the decoded green median was 0.1025 of
  white while the sensor's green median (LibRaw `rawImageData()`, black 512 subtracted, divided by 16383 - 512) was
  0.0229. The ratio decoded / sensor was not constant: in DSC01985, median 4.49 for sensor values 0.005-0.02, 4.17 for
  0.02-0.08 and 2.95 for 0.08-0.5. That is the shape of the BT.709 curve (0.45 power, toe slope 4.5), LibRaw's default
  output gamma: 1.099 x 0.0925^0.45 - 0.099 = 0.277, the decoded value measured for a sensor value of 0.0925.
- Cause: `src/engine/decode/decoder.ts` asked for linear output with `gamm: [1, 1]`. libraw-wasm 1.6.0
  (`libraw_wrapper.cpp`, `applySettings`, tag v1.6.0 on GitHub ybouane/LibRaw-Wasm) copies `gamm` into LibRaw's
  `params.gamm` only when the array holds 6 values, so the two-value array was ignored without any error and LibRaw kept
  its default curve (LibRaw documentation, libraw_output_params_t: "By default settings for rec. BT.709 are used:
  power 2.222 ... and slope 4.5 ... for linear curve set gamm[0]/gamm[1] to 1.0"; "Remaining 4 values are filled
  automatically"). The package's own typings declare `gamm` as a two-value tuple.
- Fix: `gamm: [1, 1, 0, 0, 0, 0]`. After it the decoded/sensor ratio is 0.9987 to 0.9999 in all three bands on all four
  files, so LibRaw's 16-bit output is linear with white level at 65535 and no maximum adjustment acted on these files.

### Comparison after the fix (seed 1)

| Order | Table position | Reference | Mean ΔE00 | p95 ΔE00 | ΔL* |
|---|---|---|---|---|---|
| lookFirst | afterLayers | DSC01985-Blade Runner 2049.jpg | 10.14 | 20.47 | 4.94 |
| lookFirst | afterLayers | DSC02029-Paris, Texas.jpg | 3.02 | 7.46 | 1.03 |
| lookFirst | afterLayers | DSC02047-Roma.jpg | 8.14 | 16.70 | 5.63 |
| lookFirst | afterLayers | DSC02052-Il conformista.jpg | 4.91 | 7.68 | 0.95 |

| Order | Table position | Mean of the four means | Mean of the four p95 |
|---|---|---|---|
| lookFirst | afterLayers | 6.55 | 13.08 |
| lookFirst | betweenLayers | 6.96 | 13.72 |
| profileFirst | afterLayers | 6.82 | 13.12 |
| profileFirst | betweenLayers | 7.33 | 13.07 |

Before the fix the same four rows gave a mean of 22.33 (lookFirst, afterLayers). No constant of
`src/engine/tuning.ts` and no field of `defaultRecipeOptions` was changed.

### Interpretation and what remains open

- The brightness excess came from the decoder, not from the camera profile, the base curve, the look sliders or the
  colour table: those stages were applied to data that was already too bright by a factor of about 3 in the midtones
  (1.6 stops) and 4.5 in the deep shadows (2.2 stops).
- After the fix the app's base render is somewhat darker than the camera's JPEG on three of four photos (by 4.8 to
  6.2 mean L*) and slightly brighter on the darkest one (+0.6). A camera JPEG is not Lightroom's default rendering, so
  this says nothing yet about the camera's baseline exposure; that needs the base exports (part B).
- `DSC01985-Blade Runner 2049` (+4.9 L*) and `DSC02047-Roma` (+5.6 L*, lens profile on) remain brighter than the
  reference. In both the look layers lift the shadows a lot (DSC01985: median linear luminance 0.0026 after the base
  pass, 0.0105 after the first layer, against 0.0049 in the reference). Whether that is the slider maths or the order
  is for part B; it was not investigated here.
- LibRaw's `adjust_maximum_thr` (default 0.75) lowers the white level to the brightest value in the frame when that
  is above 75 % of the white level, brightening a photo with no clipped pixel by up to 0.4 stops; Adobe keeps the
  camera's white level. The decoder now passes `adjustMaximumThr: 0` (the name libraw-wasm 1.6.0's
  `applySettings` reads, applied without any length or type check). Shown on a synthetic DNG ramp topping out at 85 %
  of the range above black (`tests/gpu/syntheticDng.mjs`): decoded / sensor green was 1.1765 (= 1 / 0.85) with the
  default and 0.99995 with 0. On the four sample photos nothing changed: they all have pixels at the white level, and
  the comparison (`--label 11d-fix1`, lookFirst, afterLayers, seed 1) gave the same mean, p95 and render L* to full
  precision as `11d-after` (6.55 / 13.08).
- The order and table position still cannot be chosen: the four means span 6.55 to 7.33.

## Full-resolution export against the half-size preview (Task 12)

`tests/gpu/export.test.mjs` exports `DSC02047.ARW` with no look (`exportJpeg`: full-size AHD decode, tiles of 2048,
JPEG quality 0.95) and compares it with the half-size preview of the same framing, both box-downscaled, CIEDE2000.
Measured once on this PC (Chromium, 2026-12-16), with a scratch script beside the test:

| Compared | Long edge 2752 (preview size) | 1376 | 688 |
|---|---|---|---|
| JPEG (0.95) against the preview | 1.82 (p95 5.16) | 0.97 (p95 2.92) | 0.53 |
| Full-size render, one piece, no JPEG, against the preview | 1.41 | 0.72 | 0.40 |
| JPEG (0.95) against that full-size render | 0.91 | 0.57 | 0.31 |

- Mean L* is the same within 0.05, so there is no level or colour shift; the difference is fine detail (full-size AHD
  demosaicing against LibRaw's half-size binning, noise) and JPEG compression, and it shrinks as both are downscaled.
- Tiled and one-piece full-size renders differ by at most 1 (of 255) on 2301 of 68 million values. (Fixed on
  2026-12-17: the shaders computed the image position as position / size * area, which is inexact when the size is not
  a power of two; they now scale first, and a tiled export is byte-identical to a one-piece render; see below.)
- JPEG quality 1.0 instead of 0.95 gives 0.33 against the full-size render but 22.5 MB instead of 4.5 MB.
- The brief's limit of 1.5 is therefore checked at long edge 1376, the comparison tool's size; at the preview's own
  size the decode difference alone (1.41) leaves no room for JPEG encoding.

## Export with a look, and colours without a camera profile (final review, 2026-12-17)

`tests/gpu/export.test.mjs` now also exports a 2600x1800 synthetic raw file (long edge above `FINE_MAP_LONG_EDGE`,
so the export builds reduced luminance maps while the half-size preview builds its own) through one layer with Shadows
+80, Highlights -60, Clarity +100, Texture +100, vignette -40 and an 8-division colour table, no grain:

- Tiled export against a one-piece render of the same full-size decode, both encoded as JPEG 0.95: identical bytes.
  Before the shader fix above the two JPEGs differed in 4150 channel values, by at most 4.
- Against the half-size preview at long edge 650 (a quarter of the full size, as for the real photo): mean CIEDE2000
  0.816, p95 1.444; the same image with no look gives 0.720, so the look adds about 0.1. The look itself moves the
  preview by a mean of 37.3. Each control alone changes the no-look figure by at most 0.034 (the table lowers it; the others add at most 0.006) (shadows 0.720, highlights
  0.708, clarity 0.725, texture 0.726, vignette 0.712, table 0.686, all against 0.720).
- A first version of the image with stripes about 8 pixels apart gave 1.84 with no look at all: the half-size and
  full-size decodes differ that much on such fine detail, so the stripes were widened to about 34 pixels; the limit of
  1.5 was not changed.
- Same look on `DSC02047.ARW` with the camera profile, at long edge 1376 (scratch script, not a test): mean 1.150, p95
  3.207, against 0.975 and 2.921 with no look.

Without a stored camera profile the renderer used the identity matrix on raw camera RGB. It now uses LibRaw's
camera-to-sRGB matrix (`rgb_cam`, which libraw-wasm 1.6.0 exposes in `color_data`), as design section 3b says: no
hue/saturation map, no look table, colours only approximate next to Adobe's profile. For the a6700 LibRaw has a
matrix (its rows sum to 1, as expected).

## First check on the phone (2026-12-17, reported by the user)

Galaxy S25 Ultra, the published app. Times are the user's estimates by eye, not measurements.

- Import of the RNI zip, the zip of the user's looks and the camera profile: "rather fast" (no figure).
- Opening a photo: about 1.5 s to the preview.
- Full-resolution JPEG export with one look: about 3 to 4 s, completed.
- Not checked: peak memory, a portrait photo, the export next to Lightroom's for the same photo and look.

Two findings from the check, both about the screen and not the rendering:

- Android's file picker hid `.zip` and `.dcp` files behind a search while the import input had an extension
  filter; the filter was removed.
- The look menu listed every "Normal" preset of the RNI zip together with the user's looks: 414 film presets and the
  55 presets of "RNI 5 TOOLKIT" ("Fade +1" and the like). The toolkit presets are corrections, not looks: they name no
  film profile and are meant to be added on top of a look. They are now stored but left out of the look menu, and the
  menu is grouped by preset group with the user's dated looks first. Applying corrections on top of a look is not
  built; it belongs to the stage that designs the editor.
