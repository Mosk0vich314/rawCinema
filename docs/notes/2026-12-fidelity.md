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
is off, so the seed does not affect these numbers), `--refs all|base|looks|cal`, `--drop` and calibration references
(see Task 11-E below), `--label NAME` and `--set KEY=VALUE`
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

## Task 11-E: where the remaining difference comes from (2026-12-17)

**Still provisional.** No base export exists, so nothing below was tuned: no constant of `src/engine/tuning.ts` and no
field of `defaultRecipeOptions` changed. Every number comes from `npm run compare` (seed 1, grain off) on the four
look exports, unless a scratch script is named. Starting point, reproduced first
(`npm run compare -- --refs looks --label 11e-repro`): mean of the four means 6.55, mean p95 13.08, the same per
reference as in Task 11-D.

### Tool additions

- `--drop look.GROUP`, `--drop profile.GROUP` (repeatable) set one group of controls of the look's or the film
  profile's layer back to neutral for that run; `--drop table` leaves the colour table out. Groups
  (`src/domain/compare/ablation.ts`): exposure, contrast, highlightsShadows, whitesBlacks, clarityTextureDehaze,
  curves (point and parametric together, they are one lookup table), hsl, vibranceSaturation, grade, calibration,
  vignette, grayscale, all. The settings checks still run on the whole look.
- Each measured reference also reports the difference by tonal band of the reference (thirds of L*: shadows below
  33.3, midtones to 66.7, highlights above) and for the centre (the middle half of the frame each way) and the corners
  (blocks of a fifth of the width and height): share of pixels, mean CIEDE2000 and ΔL* (render − reference).
- Calibration references: `<photo>-cal-<control><signed value>.jpg` (more controls joined by `_`), rendered with
  those settings alone and no film profile, and `<photo>-cal-film-<any text>.jpg`, rendered with the film profile
  the export's XMP names, at the export's amount, and no slider. Short control names: exposure, contrast, highlights,
  shadows, whites, blacks, texture, clarity, dehaze, vibrance, saturation, vignette, parametricshadows,
  parametricdarks, parametriclights, parametrichighlights, shadowhue, shadowsat, midtonehue, midtonesat,
  highlighthue, highlightsat, balance, blending, `hue-`/`sat-`/`lum-<band>`, curveblack (+N lifts the black end of
  the master point curve to N) and curvewhite (−N lowers the white end to 255 − N); any other name starting with a
  capital letter is taken as a crs setting name. The usual settings check then verifies that the export applied
  exactly these settings and nothing else. `--refs cal` measures only these. Checked end to end with three
  temporary copies of a look export renamed `cal-shadows+50`, `cal-film-test` and `cal-bogus` (deleted after):
  the first was refused with the look's sliders and film profile listed as mismatches, the second rendered with the
  export's film profile and no slider (with `--allow-mismatch`: 4.22, the same as `--drop look.all` on that photo),
  the third was reported as an error.

### Part 1: the base pass against Adobe's DNG SDK 1.7.1

Source: `dng_sdk_1_7_1.zip` (the archive named in `src/engine/baseCurve.ts`), files `dng_render.cpp`,
`dng_reference.cpp`, `dng_negative.cpp`, `dng_color_spec.cpp`, `dng_color_space.cpp`, `dng_big_table.cpp`.
`dng_render_task::ProcessArea` applies, per pixel: camera RGB to linear ProPhoto with the camera white
(`RefBaselineABCtoRGB`: each camera channel clipped at the camera white, whose largest entry is 1, then the matrix,
then pinned to 0..1), the profile's HueSatMap (`RefBaselineHueSatMap`), the ProfileGainTableMap (none here), the
exposure ramp (`dng_function_exposure_ramp` on each channel), the profile's LookTable, the tone curve
(`RefBaselineRGBTone`, the curve being `dng_function_exposure_tone` followed by the profile's curve or
`dng_tone_curve_acr3_default`), the profile's RGBTables (`ProcessRGBTables`), then the output matrix and gamma.
`base.frag.glsl` follows the same order. What matches, checked line by line: the camera-white clipping (LibRaw
with highlight mode 0 clips white-balanced values whose multipliers are normalised to green, which is the same thing
when green is the largest entry of the camera neutral, as in all four photos; reasoning, not measured), the
hue/saturation/value interpolation of both maps (linear encoding: the a6700 Adobe Standard profile has no
ProfileHueSatMapEncoding or ProfileLookTableEncoding tag), the tone curve table and its hue-preserving application,
the amount formula of the RGB table (`RefRGBtoRGBTable3D`: `r + amount * (r0 - r)`, pinned), and the output matrices
(`dng_space_sRGB`, `dng_space_ProPhoto`, `SetMatrixToPCS`).

Differences, each measured on the four references with the difference put in for that run only (temporary edits of
`base.frag.glsl` or `renderer.ts`, reverted after each run; `git status` clean afterwards):

1. **The exposure ramp's black.** `dng_render::Render` starts from `fShadows = 5`, and `dng_render_task::Start`
   sets the ramp's black to Shadows × ShadowScale × Stage3Gain × 0.001 = 0.005 of white (ShadowScale and Stage3Gain
   are 1 for these files), with a quadratic toe of radius min(0.5 × black, white / 16) = 0.0025. The SDK turns it off
   only for output-referred files or a profile whose DefaultBlackRender is None; the a6700 profile has no
   DefaultBlackRender tag (Auto). The renderer has no black there. Measured with the SDK ramp in the base pass:
   mean 6.55 → 5.55 (black 0.0025: 5.91; 0.01: 5.33); see the table below. Not adopted: `fShadows = 5` is the
   default of the SDK's reference renderer (the old Camera Raw "Shadows" slider), while Lightroom's process version
   2012 has a Blacks slider at 0 whose internal black is not in the SDK. The base exports decide it.
2. **Negative exposure.** The SDK's ramp uses white = 1 / 2^max(0, exposure); a negative total exposure darkens
   through `dng_function_exposure_tone` in the tone curve, which keeps white at white. The renderer multiplies
   linearly, which also darkens white. No effect on the four references (none of their looks or film profiles sets
   Exposure2012, and the profile's offset is 0), so not run. Over the 36 looks, no look sets Exposure2012 and one of
   the 33 film profiles sets a positive value. Whether Lightroom's Exposure2012 is the SDK's exposure parameter is
   not in the SDK.
3. **Baseline exposure.** The SDK adds the negative's BaselineExposure to the profile's BaselineExposureOffset
   (`dng_negative::TotalBaselineExposure`). An ARW carries no BaselineExposure tag; Adobe's per-camera value is in
   Camera Raw's own data, not in the SDK, so it is unknown. The renderer applies only the profile's offset (0).
   Sensitivity (`extraExposure`, table below): Paris, Texas and Il conformista are best at 0 and turn darker than
   the reference at −0.25 (ΔL* −1.43, −0.92); Blade Runner 2049 and Roma improve down to −0.5 (Roma 8.14 → 3.14).
   The references disagree, so a single camera offset cannot be read from them.
4. **Position of an RGB table.** The SDK applies a camera profile's RGBTables after the tone curve, before the output
   conversion. The renderer applies a film profile's table after the slider layers (`afterLayers`). Putting the table
   straight after the base pass (the nearest equivalent, since the SDK has no sliders) gave 7.47 (lookFirst) and 7.67
   (profileFirst) against 6.55, worse on Roma and Il conformista. Where Lightroom applies a creative profile's table
   relative to the sliders is not in the SDK.

Not in the SDK, so not checked against a primary source: Lightroom's process-version-2012 base tone curve (the
renderer uses the ACR 3 default curve of the SDK), Exposure2012, Contrast2012, Highlights2012, Shadows2012,
Whites2012, Blacks2012, Clarity2012, Dehaze, Texture, the parametric and point curves, HSL, colour grading, vibrance
and saturation, the calibration sliders, post-crop vignette, and sharpening and noise reduction (the references were
exported with sharpening 40 and colour noise reduction 25; the renderer has neither). No defect proven by the SDK was
found, so the engine is unchanged.

| Run (`--refs looks`, lookFirst, afterLayers unless named; labels `11e-exp-*` and `11e-extraExposure*`; mean / p95 / ΔL*) | Blade Runner 2049 | Paris, Texas | Roma | Il conformista | Mean of means | Mean of p95 |
|---|---|---|---|---|---|---|
| SDK ramp, black 0.005 | 6.68 / 19.09 / +1.30 | 2.99 / 7.43 / -1.03 | 7.49 / 15.85 / +4.66 | 5.02 / 7.45 / -0.55 | 5.55 | 12.46 |
| SDK ramp, black 0.0025 | 8.12 / 19.79 / +2.56 | 2.79 / 7.29 / -0.08 | 7.82 / 16.27 / +5.15 | 4.92 / 7.50 / +0.17 | 5.91 | 12.71 |
| SDK ramp, black 0.01 | 5.25 / 17.50 / -0.07 | 3.88 / 8.73 / -2.49 | 6.80 / 14.98 / +3.62 | 5.40 / 7.64 / -1.77 | 5.33 | 12.21 |
| table straight after the base pass, lookFirst | 10.06 / 17.91 / +5.58 | 3.14 / 7.44 / +0.44 | 9.67 / 19.89 / +7.05 | 7.03 / 9.76 / -0.55 | 7.47 | 13.75 |
| table straight after the base pass, profileFirst | 10.31 / 17.26 / +5.21 | 3.14 / 7.44 / +0.44 | 10.22 / 21.09 / +7.58 | 7.03 / 9.76 / -0.55 | 7.67 | 13.89 |
| `--refs looks --set extraExposure=-0.5` | 7.99 / 16.35 / +2.85 | 4.48 / 10.99 / -3.77 | 3.14 / 13.11 / -0.75 | 5.82 / 8.89 / -2.52 | 5.36 | 12.33 |
| `--refs looks --set extraExposure=-0.25` | 9.01 / 18.33 / +3.83 | 3.14 / 7.73 / -1.43 | 5.70 / 13.97 / +2.77 | 5.13 / 7.54 / -0.92 | 5.74 | 11.89 |
| `--refs looks --set extraExposure=0.25` | 11.38 / 22.75 / +6.18 | 4.49 / 9.54 / +3.62 | 10.09 / 20.55 / +7.97 | 5.43 / 9.95 / +3.10 | 7.85 | 15.70 |
| `--refs looks --set extraExposure=0.5` | 12.73 / 25.18 / +7.55 | 6.57 / 12.98 / +6.33 | 11.66 / 23.95 / +9.93 | 6.58 / 14.43 / +5.58 | 9.38 | 19.13 |

### Part 2: what drives the error

**Ablation** (`npm run compare -- --refs looks --drop <group> --label 11e-drop-<group>`, lookFirst, afterLayers;
mean, its change, p95, ΔL*). Groups whose removal changed nothing on any reference (the four looks and profiles do
not use them, or not in a way the renderer sees): `look.exposure`, `look.calibration`, `look.grayscale`, `profile.exposure`, `profile.whitesBlacks`, `profile.grade`, `profile.vignette`, `profile.grayscale`.

| Dropped | Blade Runner 2049: mean (change), p95, ΔL* | Paris, Texas: mean (change), p95, ΔL* | Roma: mean (change), p95, ΔL* | Il conformista: mean (change), p95, ΔL* |
|---|---|---|---|---|
| nothing | 10.14 (0.00), 20.47, +4.94 | 3.02 (0.00), 7.46, +1.03 | 8.14 (0.00), 16.70, +5.63 | 4.91 (0.00), 7.68, +0.95 |
| `look.contrast` | 9.53 (-0.61), 19.95, +4.26 | 3.29 (+0.27), 7.76, +1.42 | 8.17 (+0.03), 16.75, +5.70 | 4.95 (+0.03), 7.86, +1.51 |
| `look.highlightsShadows` | 9.58 (-0.56), 19.65, +4.40 | 2.97 (-0.05), 7.31, +1.15 | 7.57 (-0.57), 14.98, +4.72 | 4.95 (+0.04), 7.87, +1.40 |
| `look.whitesBlacks` | 9.03 (-1.11), 20.17, +3.45 | 3.25 (+0.23), 7.68, +1.56 | 7.74 (-0.40), 16.15, +5.31 | 5.01 (+0.09), 7.99, +1.73 |
| `look.clarityTextureDehaze` | 10.25 (+0.11), 20.98, +4.81 | 3.02 (0.00), 7.46, +1.03 | 8.09 (-0.05), 16.33, +5.52 | 4.92 (+0.01), 7.71, +0.93 |
| `look.curves` | 6.27 (-3.87), 18.27, +0.09 | 3.02 (0.00), 7.46, +1.03 | 8.14 (0.00), 16.70, +5.63 | 4.91 (0.00), 7.68, +0.95 |
| `look.hsl` | 9.83 (-0.31), 20.17, +4.93 | 2.93 (-0.09), 7.24, +0.97 | 8.27 (+0.13), 16.91, +5.77 | 4.90 (-0.01), 7.64, +0.95 |
| `look.vibranceSaturation` | 10.49 (+0.35), 20.77, +4.95 | 2.90 (-0.12), 7.03, +1.05 | 8.14 (0.00), 16.70, +5.63 | 4.94 (+0.02), 7.69, +0.95 |
| `look.grade` | 5.34 (-4.80), 15.54, +5.07 | 3.87 (+0.85), 9.72, +0.58 | 8.14 (0.00), 16.70, +5.63 | 5.56 (+0.64), 7.50, +0.64 |
| `look.vignette` | 10.43 (+0.29), 21.09, +5.34 | 3.15 (+0.13), 7.67, +1.60 | 8.14 (0.00), 16.70, +5.63 | 5.13 (+0.21), 8.43, +2.18 |
| `look.all` | 4.36 (-5.78), 13.42, -1.21 | 4.22 (+1.20), 9.53, +2.11 | 7.40 (-0.74), 14.99, +4.65 | 6.37 (+1.46), 9.34, +3.75 |
| `profile.contrast` | 10.80 (+0.66), 20.76, +5.86 | 3.02 (0.00), 7.46, +1.03 | 8.30 (+0.16), 17.01, +5.92 | 4.91 (0.00), 7.68, +0.95 |
| `profile.highlightsShadows` | 8.68 (-1.46), 18.69, +3.36 | 3.02 (0.00), 7.46, +1.03 | 8.36 (+0.22), 16.78, +5.88 | 4.91 (0.00), 7.68, +0.95 |
| `profile.clarityTextureDehaze` | 9.98 (-0.16), 20.00, +4.65 | 3.02 (0.00), 7.46, +1.03 | 8.14 (0.00), 16.70, +5.63 | 4.91 (0.00), 7.68, +0.95 |
| `profile.curves` | 11.06 (+0.92), 20.57, +5.11 | 3.02 (0.00), 7.46, +1.03 | 6.82 (-1.32), 15.26, +4.29 | 4.91 (0.00), 7.68, +0.95 |
| `profile.hsl` | 11.29 (+1.15), 21.28, +5.12 | 3.02 (0.00), 7.46, +1.03 | 8.14 (0.00), 16.70, +5.63 | 4.91 (0.00), 7.68, +0.95 |
| `profile.vibranceSaturation` | 10.14 (0.00), 20.47, +4.94 | 3.02 (0.00), 7.46, +1.03 | 9.07 (+0.93), 18.30, +6.67 | 4.91 (0.00), 7.68, +0.95 |
| `profile.calibration` | 10.17 (+0.03), 20.48, +4.96 | 3.02 (0.00), 7.46, +1.03 | 8.14 (0.00), 16.70, +5.63 | 4.91 (0.00), 7.68, +0.95 |
| `profile.all` | 11.37 (+1.23), 19.85, +4.33 | 3.02 (0.00), 7.46, +1.03 | 8.29 (+0.15), 16.51, +6.00 | 4.91 (0.00), 7.68, +0.95 |
| `table` | 11.63 (+1.49), 16.99, +5.89 | 6.11 (+3.09), 13.23, -1.16 | 6.82 (-1.32), 15.03, +4.88 | 7.40 (+2.48), 11.15, +0.85 |

By tonal band of the reference (shadows, midtones, highlights; mean CIEDE2000, ΔL*, share of pixels):

| Dropped | Reference | Shadows: mean, ΔL* | Midtones: mean, ΔL* | Highlights: mean, ΔL* |
|---|---|---|---|---|
| nothing | Blade Runner 2049 | 10.06, +4.83 (99 %) | 23.81, +23.30 (1 %) | 20.37, +16.19 (0 %) |
| nothing | Roma | 2.97, +1.41 (40 %) | 11.53, +8.58 (60 %) | 38.38, -42.95 (0 %) |
| `look.grade` | Blade Runner 2049 | 5.22, +4.95 (99 %) | 25.08, +24.80 (1 %) | 20.61, +17.11 (0 %) |
| `look.grade` | Roma | 2.97, +1.41 (40 %) | 11.53, +8.58 (60 %) | 38.38, -42.95 (0 %) |
| `look.curves` | Blade Runner 2049 | 6.17, -0.05 (99 %) | 22.76, +22.03 (1 %) | 20.80, +16.67 (0 %) |
| `look.curves` | Roma | 2.97, +1.41 (40 %) | 11.53, +8.58 (60 %) | 38.38, -42.95 (0 %) |
| `look.whitesBlacks` | Blade Runner 2049 | 8.93, +3.33 (99 %) | 24.06, +23.48 (1 %) | 20.87, +16.63 (0 %) |
| `look.whitesBlacks` | Roma | 3.02, +1.69 (40 %) | 10.82, +7.85 (60 %) | 38.52, -43.28 (0 %) |
| `profile.curves` | Blade Runner 2049 | 10.98, +5.00 (99 %) | 23.76, +23.21 (1 %) | 20.37, +16.19 (0 %) |
| `profile.curves` | Roma | 2.92, +1.44 (40 %) | 9.36, +6.31 (60 %) | 39.18, -43.43 (0 %) |
| `profile.highlightsShadows` | Blade Runner 2049 | 8.61, +3.26 (99 %) | 21.19, +20.69 (1 %) | 17.14, +14.45 (0 %) |
| `profile.highlightsShadows` | Roma | 2.97, +1.41 (40 %) | 11.90, +8.99 (60 %) | 38.25, -42.80 (0 %) |
| `table` | Blade Runner 2049 | 11.59, +5.81 (99 %) | 19.19, +19.53 (1 %) | 21.52, +20.89 (0 %) |
| `table` | Roma | 3.88, +3.64 (40 %) | 8.71, +5.83 (60 %) | 38.76, -43.31 (0 %) |
| `look.all` | Blade Runner 2049 | 4.23, -1.38 (99 %) | 25.28, +25.48 (1 %) | 20.93, +17.25 (0 %) |
| `look.all` | Roma | 2.39, +0.55 (40 %) | 10.68, +7.51 (60 %) | 39.10, -44.53 (0 %) |
| `profile.all` | Blade Runner 2049 | 11.31, +4.24 (99 %) | 20.69, +18.54 (1 %) | 17.20, +14.21 (0 %) |
| `profile.all` | Roma | 3.23, +2.03 (40 %) | 11.61, +8.78 (60 %) | 38.52, -42.95 (0 %) |

Scratch analysis of the side-by-side images of `11e-repro2` (the measured 1376-pixel images; `analyse.py`,
`scale.py`, `geom.py`, `vign.py` in the session scratch folder, Python with NumPy and Pillow): mean L*, a*, b* by
finer band of the reference L*, a search for a shift or scale between render and reference, and for Roma a fitted
scale and radial distortion.

Observations:

- `Blade Runner 2049`: 99 % of the reference lies below L* 33 (58 % below L* 5). The render is lighter and much
  warmer in every band: below L* 5 the render has L*, a*, b* = 5.7, 3.1, 4.7 against 3.6, −1.6, 1.5; between L* 10
  and 20, 25.3, 14.3, 22.4 against 13.7, 1.1, 8.4. The difference map is bright on the lit rock faces, the sleepers
  and the lamps and mid-grey over the dark tunnel walls. Dropping the look's colour grading halves the shadow error
  (10.06 → 5.22) without changing ΔL* (+4.95); dropping the look's point curve removes the lightness excess (ΔL*
  +4.94 → +0.09, mean 6.27). Render and reference line up (no shift in any block).
- `Roma` (black and white, exported with the lens profile on): the reference is magnified against the render. A
  pure scale fits best at 1.0375 (gradient correlation 0.21 → 0.60); a scale with one radial term fits better
  (scale 1.053, k1 +0.0425 on the radius normalised to the half diagonal; correlation 0.92). After that warp the
  lightness-only CIEDE2000 (exact for grey pixels; it reproduces the tool's 8.14 unwarped) drops from 8.14 to 6.61:
  about 1.5 of the error is geometry. The bright outlines along the trees, the ridge and the roof in the difference
  map are this misregistration. What remains is lightness: ΔL* +6.5 overall, the render's sky 9 to 14 L* lighter.
  In the sky band L* 50 to 66.7, ΔL* falls from +8.75 near the centre to +5.9 at 0.7 to 0.85 of the half diagonal,
  which fits a vignetting correction in the reference of about 3 L*; the band L* 35 to 50 does not fall steadily, so
  this is not a clean separation. The dark round spot near the top of the reference's sky shows in the map; the
  render has no spot there.
- `Paris, Texas` and `Il conformista`: the difference is small and spread. Paris, Texas's map is brightest along
  foliage edges (the references are sharpened, the render is not) and shows rings in the sky around the sun;
  Il conformista's map is mid-grey with blocky steps over the dark mountain and the water. Il conformista's render is
  warmer than the reference in the shadows (a* higher by about 2 to 3.5, b* by about 3 to 4.5) and the reference's
  greens are greener. No shift in any block for either.
- Centre against corners (tool breakdown, ΔL*): Blade Runner 2049 +4.56 / +4.62, Paris, Texas +1.18 / +1.23,
  Il conformista +1.02 / +0.01, Roma +8.80 / +2.50 (+9.82 / +3.14 after the warp above; Roma's corners are mostly
  dark trees and roofs, so part of that gap is content, not vignetting).

Interpretation (an ablation says which approximations weigh most on these four references, not which formula is
wrong; a group whose removal lowers the error may be right in kind and wrong in strength):

- The two largest contributors are the look's colour grading (Blade Runner 2049: −4.80; it helps on Paris, Texas
  and Il conformista, +0.85 and +0.64 when dropped) and the look's point curve (Blade Runner 2049: −3.87, where its
  black lift is what makes the render lighter). Both act on the shadows of a dark photo, where the renderer's
  additive grading tint (a colour shift) and its curve on sRGB-encoded ProPhoto (a lightness shift) appear to add
  more than Lightroom does.
- The colour table is the component that helps most where its maths can be judged: dropping it costs +3.09 and
  +2.48 on the two references whose film profiles carry no sliders, and +1.49 on Blade Runner 2049. On Roma dropping
  it lowers the error (−1.32), and so does dropping the profile's curves (−1.32), while dropping the profile's
  saturation raises it (+0.93): for that black-and-white profile the order of its saturation, curves and table is in
  question.
- Roma's error is part geometry (about 1.5 of 8.14, from the lens profile, a recorded renunciation), part a lighter
  sky that a vignetting correction explains only in small part.

**Orders and table positions, per reference** (mean / p95 / ΔL*):

| Run | Blade Runner 2049 | Paris, Texas | Roma | Il conformista | Mean of the four means | Mean of the four p95 |
|---|---|---|---|---|---|---|
| `--refs looks --order lookFirst --table-position afterLayers` | 10.14 / 20.47 / +4.94 | 3.02 / 7.46 / +1.03 | 8.14 / 16.70 / +5.63 | 4.91 / 7.68 / +0.95 | 6.55 | 13.08 |
| `--refs looks --order lookFirst --table-position betweenLayers` | 10.76 / 20.89 / +4.82 | 3.02 / 7.46 / +1.03 | 9.14 / 18.86 / +6.73 | 4.91 / 7.68 / +0.95 | 6.96 | 13.72 |
| `--refs looks --order profileFirst --table-position afterLayers` | 10.73 / 19.86 / +4.55 | 3.02 / 7.46 / +1.03 | 8.62 / 17.48 / +6.07 | 4.91 / 7.68 / +0.95 | 6.82 | 13.12 |
| `--refs looks --order profileFirst --table-position betweenLayers` | 10.14 / 17.18 / +5.21 | 3.14 / 7.44 / +0.44 | 9.01 / 17.90 / +6.23 | 7.03 / 9.76 / -0.55 | 7.33 | 13.07 |

Paris, Texas and Il conformista give the same numbers in three combinations (their film profiles have no setting
the renderer sees) and differ only when the table comes before the look's layer (`profileFirst` with
`betweenLayers`): worse for Il conformista (4.91 → 7.03), mixed for Paris, Texas (mean 3.02 → 3.14, ΔL* +1.03 →
+0.44). Roma is best with `lookFirst`, `afterLayers`. Blade Runner 2049 ties on the mean between `lookFirst`,
`afterLayers` and `profileFirst`, `betweenLayers` (10.14 each; p95 20.47 against 17.18). `lookFirst`,
`afterLayers` is the best or tied-best mean on all four, but the spread between combinations (at most 2.12, on Il
conformista) is smaller than the errors the slider approximations leave, so the four references do not settle the
order; a film profile export alone (below) does.

### Part 3: calibration exports (a proposal for the user)

**Use of controls** (scratch script `scan.mjs` over `presetsDir` and `rniDir`; counts and ranges only). The 36
looks of "RNI CINEMA · Fotografia d'autore" all name a film profile (33 distinct, all found, all with a colour table,
amount 100 in every look). Looks: Contrast 36 (range −15 to +30), Highlights 36 (−40 to −10), Blacks 36 (−25 to
+10), Shadows 35 (−25 to +30), Clarity 35 (−15 to +15), grain 34, post-crop vignette 31 (−30 to −5), shadow and
highlight grading wheels 30 each (saturation 5 to 32 and 5 to 40), midtone wheel 25 (saturation 2 to 25), HSL
saturation per band 10 to 27 looks (green and blue 27), Whites 22 (−12 to +25), Saturation 22 (−45 to +10), Vibrance
18 (+5 to +20), Texture 17, Dehaze 15, master point curve 12 (10 lift the black end, 11 lower the white end), grading
balance 10, blending 11, global wheel 1, Exposure 0. Film profiles' own sliders (of 33): sharpening 16, Highlights
10 (−50 to −15), Saturation 8 (−100 to +5), parametric curve 6, Shadows 5 (+5 to +35), point curve 4, Contrast 2,
calibration green hue 2 (red hue, blue hue and red saturation 1 each), HSL bands 1 or 2 each,
Exposure 1.

**Settings for every export.** One photo for the sliders, `DSC02029.ARW` (it spans deep shadows to bright sky and
has saturated colours); camera profile Adobe Standard, white balance As Shot, lens profile off, no crop change,
every other slider at zero including Sharpening and Color Noise Reduction (so that edges carry only the control under
test), full-size JPEG in sRGB as before, saved in `samples/` with the exact name. The values are round numbers inside
the ranges above, not copied from any look.

| # | File | What it decides |
|---|---|---|
| 1-4 | `DSC01985-base.jpg`, `DSC02029-base.jpg`, `DSC02047-base.jpg`, `DSC02052-base.jpg` | The base rendering before any slider: the camera's baseline exposure, whether a black like the SDK ramp's exists, Lightroom's base tone curve against the ACR 3 curve. Four photos, because the dark one and the bright ones constrain the black and the curve differently. |
| 5 | `DSC02029-cal-blacks-25.jpg` | Blacks (36 looks). |
| 6 | `DSC02029-cal-whites+25.jpg` | Whites (22 looks). |
| 7 | `DSC02029-cal-contrast+30.jpg` | Contrast's curve shape and pivot (36 looks). |
| 8 | `DSC02029-cal-highlights-50.jpg` | Highlights (36 looks, 10 profiles): strength, tonal range and the size of the local neighbourhood (halos). |
| 9 | `DSC02029-cal-shadows+30.jpg` | Shadows (35 looks, 5 profiles), the same questions. |
| 10 | `DSC02029-cal-curveblack+20.jpg` | The space the point curve works in (12 looks; its black lift is the largest single lightness effect on Blade Runner 2049). |
| 11 | `DSC02029-cal-shadowhue+220_shadowsat+30.jpg` | The shadow grading wheel (30 looks): strength, and how it fades towards black. |
| 12 | `DSC02029-cal-highlighthue+50_highlightsat+30.jpg` | The highlight wheel (30 looks). |
| 13 | `DSC02029-cal-midtonehue+40_midtonesat+20.jpg` | The midtone wheel (25 looks). |
| 14 | `DSC02029-cal-film-paris.jpg` | The film profile of Paris, Texas alone (amount 100, nothing else): that profile carries no slider the renderer sees, so this is its colour table alone, and where it sits against the base rendering. |
| 15 | `DSC02047-cal-film-roma.jpg` | The film profile of Roma alone: a black-and-white profile with its own saturation, contrast, highlights and curves plus a table, so this decides the order of a profile's own sliders and its table. |

Each export varies one control (a grading wheel's hue and saturation, and a film profile, count as one). The minimum
set is these 15; ten more would only be needed if a formula stays ambiguous after them: `cal-contrast-15`,
`cal-shadows-25` and `cal-curvewhite-20` (the other direction), `cal-exposure+1`, `cal-clarity+15`,
`cal-texture+15`, `cal-dehaze-15`, `cal-sat-green-40`, `cal-saturation-100` (black and white through saturation,
8 profiles) and `cal-vignette-30`. `npm run compare -- --refs cal` measures them with the current formulas and
`--refs base` the base exports; both checks refuse an export whose XMP shows any other setting.

### What the four look exports cannot decide

The camera's baseline exposure and the black of the base rendering (the references pull in opposite directions);
whether Lightroom's base tone curve is the ACR 3 curve; each slider's formula separately from the others (every look
moves a dozen controls at once); the order of a film profile's own sliders and its table, and the table's position
against the look's sliders (the combinations differ by less than the slider errors); and how much of Roma's lighter
sky is vignetting correction.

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

## White balance in the banco (2026-12-19)

The banco's temperature and tint sliders are built after the DNG specification's method (`whiteBalanceTransform` in
`src/domain/dcp/cameraTransform.ts`): the camera neutral of the chosen temperature and tint gives the colour
transform, and because the decode has already applied the as-shot balance, the gains between the two balances are
folded into the camera matrix. They are divided by the smallest gain, whose log2 goes into the baseline exposure offset,
so that mid-tones keep their exposure. A pixel the sensor clipped stays neutral but comes out slightly below white.
Nothing here has been measured against Lightroom: no export of the same photo at another temperature or tint exists
yet, the scale of the tint units is Adobe's as read from the DNG SDK and not checked against Lightroom's slider, and the
temperature range (2000 to 50000 K) and tint range (-150 to 150) are Lightroom's. A comparison needs Lightroom exports
of one photo at two or three temperatures and tints with everything else at default.
