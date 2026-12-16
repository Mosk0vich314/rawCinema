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
