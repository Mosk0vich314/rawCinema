# rawCinema: design

Date: 2026-12-16. Status: approved by the user on 2026-12-16. `rawCinema` is a working name.

Statements marked **[user]** were decided by the user. Statements marked **[call]** are Claude's choices that the
user has not explicitly confirmed and can overrule. Statements marked **[verify]** are assumptions not yet checked.

## Intent

A personal phone app that joins the user's two passions, cinema and photography. The user opens a RAW photo from
their Sony a6700 on their phone, sees it rendered in their own cinematic looks, refines it, and exports it in a
cinema-like form. They want it because they like having an app of their own that they can shape freely. It is for
one person, not for distribution, and it is not meant to replace or imitate Lightroom. **[user]**

## Goals

1. Open an ARW from the phone's gallery or files and show it quickly. **[user]**
2. "Sala di proiezione": below the photo, a strip shows the same photo rendered in every look of the user's
   collection; each look has a cinephile card (film, year, cinematographer, director, base film stock, the user's own
   description). The user picks a look by browsing. **[user]**
3. "Banco di sviluppo": a full editor. The user can change the base RNI film profile, move every slider the looks
   use, and save the result as a new look in the collection. **[user]**
4. "Fotogramma": export gives the photo a cinema shape: wide aspect ratios, black bars, optional caption with film
   and year, sizes ready to share. **[user]**
5. Use the RNI film emulation profiles the user purchased ("RNI All Films 5 - Pro") as the base layer of the looks,
   and the user's own Lightroom preset group "RNI CINEMA · Fotografia d'autore" (36 presets today, growing) as the
   starting collection. **[user]**
6. Rendering as close to Lightroom as practical. An identical result is not required: after import the looks belong
   to the app and may evolve. **[user agreed to the proposal]**

## Non-goals

- A photo library or catalogue, ratings, albums, sync between devices. **[call]**
- Working on a whole outing at once (grid, batch apply, batch export). The user was offered this and did not pick
  it. **[user]**
- Local adjustments (brushes, masks), healing, noise reduction and sharpening controls, geometry tools beyond the
  export crop. **[call]**
- **Lens corrections: a deliberate renunciation, accepted by the user on 2026-12-16.** Lightroom and the camera
  apply the lens's distortion, vignetting and chromatic-aberration corrections automatically; LibRaw does not, so
  photos in the app may look slightly warped or darker in the corners than in Lightroom. Agreed plan: accept it in
  stage 1, look at the real effect with the user's lenses, and add the correction later only if it bothers them.
  **[user]**
- Remembering the edit of each photo between sessions. An edit lives until the photo is closed; what persists is
  the look collection. **[call]**
- Reading the phone's own DNG files. LibRaw can do it, so it stays possible later, but it is not planned. **[call]**
- Writing looks back to Lightroom as `.xmp`. Possible later. **[call]**

## Anti-goals

- No purchased RNI file, no user preset and no user photo ever enters the repository or the published site. The
  repository and the site are public.
- No photo or look ever leaves the device unless the user exports or shares it. There is no backend and no analytics.
- It must not turn into a generic Lightroom clone: the looks and their cinema cards are the centre, sliders serve
  them.

## Constraints

- Device: Samsung Galaxy S25 Ultra, Android. Camera: Sony Alpha a6700, ARW (6240x4168). **[user]**
- Photos arrive in the phone gallery through Sony's Creators' App; the app only has to open a file. **[user]**
- Interface text in Italian; code, comments, commits and documents in English (as in the user's other apps).
- Hosting: GitHub Pages, public, static, no custom HTTP headers.
- The user's sibling app `../pawfolio` is the reference for stack and repository habits.

## Approaches considered

1. **Installable web app (PWA)**, same stack as pawfolio, RAW decoding in the browser with LibRaw compiled to
   WebAssembly, colour work on the phone's GPU. Develops and tests on the PC, updates by reloading. Limits: exports
   go to Downloads or through the share sheet instead of straight into the gallery; the browser grants less memory
   than a native app.
2. **Native Android app.** Fastest and best integrated ("Open with", saves to the gallery). Needs Android Studio,
   sideloaded installs, slower iteration, hard to test from the PC, unlike every other app the user has.
3. **Web app wrapped as an Android app** (Capacitor or similar). Gallery access with web code, at the price of two
   toolchains. Reachable later from approach 1 without a rewrite.

**Chosen: 1 [user]**, with 3 as a possible later step. The user said a real Android app is the fallback if the web
route proves impossible. The spikes below removed the two doubts that could have forced that.

## What the spikes established

- `spikes/decode-arw`: `libraw-wasm` 1.6.0 decodes a6700 ARW files in the browser, also without cross-origin
  isolation (so on GitHub Pages as it is). PC (headless Chromium, 4 files): half size 0.5-0.7 s; full size 1.1-1.9 s
  bilinear, 1.9-3.4 s AHD. Phone (S25 Ultra, Brave, 1 file): half size about 1.6 s on first run including library
  start-up; full size 3.2 s AHD, 2.5 s bilinear. Peak memory was not measured.
- `spikes/decode_rni_table.py`: the colour table inside an RNI profile is readable. Encoding: Adobe's base-85
  text, then zlib, then a header (type 1, version 1, 3 dimensions, 32 divisions), 32x32x32x3 16-bit samples stored
  as differences from the identity table, then primaries, gamma and gamut codes and the minimum and maximum amount.
  Checked on one profile ("Kodak Portra 800 v2": codes 0, 1, 0; amount 0 to 2).
- A scan of the user's files (2026-12-16): the 36 looks reference 33 distinct RNI profiles, all present. Every look
  sets contrast, highlights and blacks; 35 set shadows and clarity; 34 grain; 31 vignette; 30 split toning; most use
  HSL; 12 a master tone curve; 17 texture; 15 dehaze. None sets exposure, white balance or calibration. Among the 33
  profiles, beyond the table: highlights (10), saturation (8), parametric curve (up to 6), shadows (5), point curves
  (4), HSL and calibration (1-2 each), exposure (1), and sharpening values (16), which the app ignores.
- The user's Lightroom exports in `samples/` (2026-12-16; four JPEGs, one look each: Blade Runner 2049, Paris
  Texas, Roma, Il conformista) carry their develop settings in the embedded XMP. Read from them: the base camera
  profile under every look is "Adobe Standard"; white balance is "As Shot"; all four have the same centred crop
  (CropLeft 0.055556, CropRight 0.944444, top 0, bottom 1), i.e. the camera is set to 4:3 and Lightroom honours it,
  giving 5504x4128 where LibRaw's full frame is 6240x4168 (3:2); lenses are a Sigma 18-50mm F2.8 DC DN (lens profile
  off) and a Sony E 70-350mm (lens profile on, in the Roma export). Base (unedited) exports are still missing.
- Adobe's own camera profiles for the a6700 are installed on the user's PC with Lightroom, for example
  `C:/Program Files/Adobe/Adobe Lightroom CC/Resources/CameraProfiles/Adobe Standard/Sony ILCE-6700 Adobe Standard.dcp`.

## How it is built

### Stack **[call, following pawfolio]**

React 19, TypeScript, Vite 7, vite-plugin-pwa, Vitest, Playwright for an end-to-end check, IndexedDB through `idb`,
deployment to GitHub Pages by a workflow on push to `main`. GitHub Pages currently serves the branch root for the
spike page; when the app lands, Pages switches to the workflow build and the spike URL may stop working.

### Two kinds of imported file

Both are Adobe `.xmp` settings files, told apart by `crs:PresetType`:

- **Film profile** (`PresetType="Look"`, RNI): its own slider values (for example exposure, highlights, HSL, a
  tone curve) plus the colour table, and a UUID.
- **Look** (`PresetType="Normal"`, the user's presets): slider values, tone curves, a name such as
  "1972 · The Godfather", a group, a description in Italian, and a reference to one film profile by name and UUID.
  The description usually starts "Fotografia: … · Regia: … · Profilo base: RNI …", then free text.

### Import and storage

The user imports once on the phone, from files they copy there: the RNI folder as a zip (or many `.xmp` files) and
the zip export of their preset group. The app parses them and stores them in IndexedDB. A look whose film profile
is missing is kept and shown as incomplete. The look collection (not the RNI profiles) can be exported and
re-imported as one JSON backup file. **[call]**

The app's own look model **[call]**: id, title, year, cinematographer, director, base film profile UUID and name,
description, the slider values, origin (imported or created in the app), dates. Title and year come from the preset
name; cinematographer and director are read from the description when it follows the pattern above, and are
editable in the app.

Re-import **[call]**: a look is identified by the UUID inside its preset file. Importing the group again adds the
new looks, refreshes those the user has not changed in the app, and leaves alone those changed in the app (the look
model carries a "modified in app" flag), reporting what it did. Looks created in the app are never touched.

### Rendering pipeline

1. **Decode** in a Web Worker with LibRaw: camera white balance, linear, 16 bit. Half size for everything on screen;
   full size only at export.
2. **Render** on the GPU with WebGL2 **[call]**: the decoded image is a floating-point texture, the film profile's
   table is a 32x32x32 3D texture with trilinear interpolation, and the slider maths are fragment shaders. The strip
   renders the same small image once per look.
3. **Controls implemented** are exactly the set the user's 36 presets and the RNI profiles use: white balance
   (temperature, tint; as shot by default), exposure, contrast, highlights, shadows, whites, blacks, texture,
   clarity, dehaze, vibrance, saturation, parametric tone curve, point tone curves (master, red, green, blue), HSL
   in eight colour bands, colour grading (shadows, midtones, highlights, global, blending, balance; the older
   split-toning fields map onto it), calibration (shadow tint; red, green, blue hue and saturation), look amount,
   grain (amount, size, roughness), vignette (amount, midpoint, feather, roundness), conversion to black and white.
3b. **Base camera rendering [call]**: in Lightroom the RNI profile sits on top of Adobe's camera profile for the
   a6700, not on LibRaw's own colour matrix; this is probably the largest single fidelity factor. The app therefore
   lets the user import the "Adobe Standard" profile for the a6700 (a `.dcp` file, DNG camera profile format,
   publicly documented) from their own Lightroom installation, the same way as the RNI files and with the same
   rule: never in the repository. The pipeline uses its colour matrices, hue/saturation tables and tone curve.
   Without it the app falls back to LibRaw's matrix and a generic tone curve and says so.
4. **Layering**: a look is the film profile (its own sliders, then its table, scaled by the look amount) combined
   with the look's sliders. **[verify]** the exact order in which Lightroom combines the two layers; the builder
   determines it by comparison with reference exports (below).
5. **Fidelity [verify]**: Adobe does not publish the maths of its sliders (highlights and shadows in particular are
   locally adaptive). The builder implements reasonable approximations, starting with the controls that carry the
   looks most (table, tone curves, exposure and contrast, HSL, colour grading, grain, vignette), and measures the
   distance from Lightroom. By the end of stage 1 every control in the list above exists, at least as an
   approximation, because all 36 looks use highlights, shadows and clarity; whether the result is good enough to
   move on is the user's judgement by eye, helped by the comparison numbers. Also to verify: the axis order of the table, and that codes 0 and 1 mean sRGB primaries
   with sRGB gamma.
6. **Reference comparison**: the user exports from Lightroom, for the four
   sample ARW files, the unedited rendering and three or four looks as full-quality JPEGs into the git-ignored
   `samples/` folder. A script renders the same files with the app's pipeline and reports the colour difference
   per image. The user agreed to make the exports and to the measure (2026-12-16).
   Export settings: JPEG, sRGB, quality 100, full size, lens corrections off where Lightroom allows it; sharpening
   and noise reduction stay at Lightroom's defaults because the comparison runs on a downscaled image; "unedited" means the Adobe Standard profile with all sliders at zero.
   (Proposed measure: mean and 95th percentile CIEDE2000 on a downscaled image.) The number is a guide for
   development, not a pass/fail gate, and no threshold is fixed in advance.

### Camera aspect ratio **[call]**

The user's camera is set to 4:3, while the ARW holds the full 3:2 sensor area. The app applies the aspect ratio
recorded by the camera as the default framing, as Lightroom does, and the Fotogramma screen can widen it back to
the full sensor area. "Full resolution" therefore means the full resolution of that framing (5504x4128 at 4:3).

### Export

Full resolution (6240x4168) is required **[user]**. Full-size decode, the same pipeline at full resolution (in tiles if a single texture is too large for the phone),
then the "fotogramma" shape, then a JPEG in sRGB. The file goes to the Android share sheet when available,
otherwise to Downloads. **[call]** Copying the original EXIF data into the export is left to the builder.

### Screens (Italian interface)

1. **Apri**: pick a photo; on first use, import profiles and looks.
2. **Sala di proiezione**: the photo, the strip of looks rendered on it, the card of the selected look, an "Intensità"
   control, and compare-with-original by holding the photo.
3. **Banco di sviluppo**: film profile picker (all imported RNI profiles, grouped as RNI groups them), the controls
   in sections, "save as new look" and "update this look", with the card fields editable. Asked by the user on
   2026-12-18 **[user]**: the banco exposes the whole set of controls listed under "Controls implemented", not a
   handful, and each slider is themed to the parameter it changes (for example a cold-to-warm track for temperature,
   green-to-magenta for tint, dark-to-light for exposure, the band's own colour for each HSL slider), so the track
   itself says what moving it does. How that is drawn is decided with mockups when the banco is designed.
4. **Fotogramma**: aspect ratio (original, 16:9, 1.85:1, 2.39:1, and others the builder finds useful), crop or
   letterbox with bars, optional caption, output size, export.

The visual direction (how it looks, type, colour) is not decided. It is chosen with the user through mockups
before the first screen is built, as was done for pawfolio (`../pawfolio/docs/design`).

**Intensity [call]**: the "Intensità" control of the Sala scales the whole look, film profile amount and look
sliders together, from 0 (base rendering) to 100 (the look as written), as Lightroom's preset amount does. The film
profile's own amount (0 to 2 in the files) is a separate control that lives in the Banco.

## Stages

Each stage gets its own implementation plan and ends with something the user can try on the phone. **[call]**

1. **Engine**: project scaffold, import of profiles and looks, decode, GPU pipeline, reference comparison, a bare
   screen that opens a photo, applies one look and exports a plain JPEG.
2. **Sala di proiezione**: visual direction, strip, cards, look amount, compare.
3. **Fotogramma**: the cinema export.
4. **Banco di sviluppo**: all controls exposed, film profile picker, creating and updating looks, backup.

## Left to the builder

File layout, state management, the shader structure, the zip library, how tiles are stitched, test fixtures (the
RNI files and the user's photos cannot be committed, so tests need synthetic tables and presets; an end-to-end
check with real files can only run locally), preview sizes, caching of rendered strip thumbnails, error messages.

## Open risks

- Fidelity of the approximated sliders may be visibly off for some looks; the comparison in stage 1 shows where.
- Working memory (RAM, not storage) on the phone at full-size export was not measured with the GPU pipeline in
  place. Stage 1 measures it early, before the export path is built on it.
- About 800 RNI profile files: import time and storage size on the phone are unmeasured.
