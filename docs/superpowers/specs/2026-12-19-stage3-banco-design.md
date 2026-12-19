# rawCinema stage 3: banco di sviluppo (design)

Date: 2026-12-19. Parent design: `2026-12-16-rawcinema-design.md` (goal 3, screen 3). Mockup:
`docs/design/stage2/08-banco.html`, shown to the user and accepted as the direction ("si va bene").
Marks: **[user]** said or chosen by the user; **[call]** Claude's decision, open to correction.

## Intent

The app today does one thing: open a photo, pick a look, export. The user finds it "ancora tanto incompleta" and
chose to build the editor before the cinema export **[user]**. The banco di sviluppo turns the app into a tool: with a
photo open, the user can change everything a look is made of, to fix this photo or to build a look worth keeping.

## Goals

1. From the sala, open the banco on the look being shown and change it with the photo in view. **[user, mockup]**
2. Expose the whole set of controls the engine implements, not a handful, ordered so that a phone screen stays
   legible. **[user]**
3. Every slider's track shows what moving it does (dark to light, cold to warm, green to magenta, the band's own
   colour). **[user]**
4. Choose the base RNI film profile from all imported profiles, grouped as RNI groups them, and set its amount.
   **[user]**
5. White balance (temperature, tint) for the open photo. The engine has none today. **[user accepted the proposal]**
6. Save the result as a new look with an editable card, or update the look it started from. Edits also work without
   saving: they apply to the open photo and are exported with it. **[user, mockup]**

## Non-goals (this stage)

- Applying corrections (RNI toolkit presets) on top of a look. **[call, told to the user]**
- Backup or export of the looks. **[call, told to the user]**
- Editing point tone curves by dragging points; the curves section edits the four parametric regions and shows the
  resulting curve. A look's existing point curves keep working unchanged. **[call, told to the user]**
- Remembering a photo's edits after another photo is opened or the app is closed (no photo catalogue, parent design).
- Local adjustments, crop, lens corrections, noise reduction, sharpening (parent design).
- Tuning the sliders against Lightroom: it waits for the user's reference exports and changes nothing here. The user
  was told that slider effects resemble Lightroom's but are unmeasured.
- The cinema export (fotogramma), the next stage.

## Anti-goals

- Losing work silently: no gesture may throw away unsaved edits without the user having asked for it.
- A wall of sixty sliders in one scroll.
- A slow photo: the picture must follow the finger while a slider moves.
- Any purchased file, preset or value copied from them in the repository (project rule); tests use synthetic data.

## Constraints

- Same stack and rules as stages 1 and 2: React 19, TypeScript, WebGL2 renderer, IndexedDB, Italian interface, the
  "Sala buia" look (`src/ui/sala/sala.css` variables), system fonts, nothing fetched at run time.
- Phone first: 412 CSS px wide, touch, targets at least 44 px, the system gesture bar respected.
- During the full-size export no other WebGL context is alive (stage 2 rule).
- `prefers-reduced-motion` respected; controls reachable by keyboard and named for assistive technology.

## Approaches considered

1. **A separate full-screen editor** with its own photo canvas. Rejected: a second copy of the decoded photo and a
   second renderer on a phone, and the photo would jump between screens.
2. **A sheet over the sala** holding a few sliders at a time. Rejected by the user's own requirement: the full set of
   controls needs the room, and the earlier small "Regola" mockup was declined for the same reason.
3. **A mode of the sala screen (chosen)**: the photo stays where it is, on the same canvas and photo session; the
   strip, the card and Intensità give way to the banco's sections. One renderer, no jump, and the sala's code for
   opening, drawing and exporting is reused. **[call, shown in the mockup]**

## How it works

### Entering and leaving

- The sala's bottom bar gains a "Banco" button between the reel button and "Esporta", enabled when a photo is open.
  **[call]**
- In the banco the top bar shows "‹ Sala" on the left, the look's title with "· modificato" once anything differs
  from the saved look, and "Salva" on the right (mockup). Below the photo: a row of section names that scrolls
  sideways, then the controls of the chosen section in the scrolling area, then a bottom bar with "Annulla tutto".
- The photo is at most 40 % of the screen height in the banco so that five or six sliders fit below it. **[call]**
- The system back gesture in the banco returns to the sala (a history entry is pushed on entering). **[call]**
- Starting from the frame "Originale" is allowed: the banco then starts from a look with no film profile and neutral
  controls, and only "Salva come nuovo look" is offered. **[call]**

### The working copy

- Entering the banco makes a working copy of the look (film profile reference, amount, settings, card fields).
  Controls change the working copy; the saved look changes only through "Salva".
- The working copy is kept per look id: leaving the banco, moving along the strip, coming back to that frame or
  opening another photo all keep it. It ends only when it is saved or when "Annulla tutto" is confirmed.
  **[call: look edits are about the look, so they survive a change of photo]**
- Working copies are stored on the device (a new IndexedDB store, written shortly after each change), and read back
  when the app starts: Android may discard the page while the share sheet or the file picker is in front, and the
  anti-goal forbids losing edits that way. White balance, which belongs to the photo, is not stored.
  **[call, from the builder check]**
- While a look has a working copy, the sala shows the edited version on the photo for that frame, marks the card
  title with "· modificato", and exports the edited version. The strip thumbnails keep showing the saved looks.
  **[call]**
- White balance belongs to the photo, not to the look: it is not part of the working copy, is never saved into a
  look, applies under every look of the strip, and goes back to "as shot" when another photo is opened. **[call]**
- Intensità stays a sala control: the banco shows the working copy at full strength; back in the sala the edited look
  is scaled like any other. **[call]**

### Sections and controls

Seven sections, in this order (names as shown). Ranges are Lightroom's; keys are the crs setting names the engine
already reads in `layerFromSettings` (`src/domain/recipe/layer.ts`).

1. **Pellicola**: "Quantità" (the look's profile amount, 0 to 200, shown as a percentage); the list of imported film
   profiles from `db.listProfiles()`, grouped by their group, groups collapsible, the current one marked, plus
   "Nessuna pellicola". Picking one redraws the photo at once and leaves the sliders as they are.
2. **Luce**: group "Bianco": Temperatura (kelvin), Tinta. Group "Tono": Esposizione (`Exposure2012`, -5 to +5 EV),
   Contrasto, Luci, Ombre, Bianchi, Neri (`Contrast2012`, `Highlights2012`, `Shadows2012`, `Whites2012`,
   `Blacks2012`, -100 to +100).
3. **Colore**: Vividezza (`Vibrance`), Saturazione (`Saturation`), a switch "Bianco e nero"
   (`ConvertToGrayscale`). Group "Calibrazione", closed by default: Tinta ombre (`ShadowTint`), and hue and
   saturation of the red, green and blue primaries (`RedHue`, `RedSaturation`, and so on).
4. **Bande**: eight colour dots (red, orange, yellow, green, aqua, blue, purple, magenta); the chosen band shows
   Tonalità, Saturazione, Luminanza (`HueAdjustment<Band>`, `SaturationAdjustment<Band>`,
   `LuminanceAdjustment<Band>`). A dot whose band differs from neutral carries a small mark.
5. **Curve**: a drawing of the resulting master curve (parametric composed with the look's point curve) and four
   sliders: Ombre, Scuri, Chiari, Luci (`ParametricShadows`, `ParametricDarks`, `ParametricLights`,
   `ParametricHighlights`). The split points keep the look's values.
6. **Viraggio**: four zones chosen like the bands (Ombre, Mezzitoni, Luci, Globale), each with Tonalità (0 to 360),
   Saturazione, Luminanza; then Fusione (`ColorGradeBlending`) and Bilanciamento (`SplitToningBalance`). Keys as in
   `layerFromSettings` (shadows and highlights use the older split-toning fields).
7. **Effetti**: Texture, Chiarezza, Foschia (`Texture`, `Clarity2012`, `Dehaze`); group "Grana": Quantità,
   Dimensione, Ruvidità (`GrainAmount`, `GrainSize`, `GrainFrequency`); group "Vignettatura": Quantità, Punto
   medio, Sfumatura, Rotondità (`PostCropVignetteAmount`, `...Midpoint`, `...Feather`, `...Roundness`).

A section whose controls differ from the saved look carries an amber dot next to its name (mockup).

The controls show and change the look's own settings only. The film profile's own sliders and curve, which the
engine stacks as a second layer, stay inside the profile and are not shown, as in Lightroom: a slider at 0 means the
look adds nothing there, not that the photo is neutral. The curve drawing is likewise the look's own curve.
**[call, from the builder check]**

### The themed slider

One slider component used everywhere: name on the left, track in the middle, value on the right (mockup). The track
is a gradient that states the effect; the gradients of the mockup are the starting point, and the hue tracks of
Bande and Viraggio take the colour of the chosen band or hue. Behaviour: drag anywhere on the track; a double tap
returns the control to the saved look's value (for white balance: as shot); the value is shown with Lightroom's
sign and decimals; the native range input stays underneath for keyboard and assistive technology. **[call]**

The photo is redrawn while the finger moves, at most once per animation frame. The decoded colour table of the
working copy's film profile is kept while only sliders change, so a slider move rebuilds the layers only.

### White balance

- Available when the camera profile (`.dcp`) is imported; without it the two sliders are disabled with the line
  "Serve il profilo della fotocamera" (the LibRaw fallback has no temperature). **[call]**
- Forward path, by the DNG specification's method already used in `src/domain/dcp/cameraTransform.ts`: temperature
  and tint give a white point (the inverse of that file's `robertson`), the white point gives a camera neutral through
  the interpolated colour matrices, and `cameraTransform(dcp, neutral)` gives the matrix for it.
- The decoded photo already has the as-shot white balance applied, so the new one is applied as per-channel gains
  (as-shot neutral divided by the new neutral) folded into the camera matrix given to the renderer. No new decode.
- Channels clipped by the sensor must stay white after the gains instead of taking a colour cast; how is left to the
  builder and checked with a synthetic clipped image.
- Sliders: Temperatura 2000 to 50000 K on a scale even in mired, Tinta -150 to +150; they start at the as-shot
  values the transform already estimates.
- The export uses the same white balance. The strip is re-rendered with it when the banco is left, not while the
  slider moves. **[call]**
- Closeness to Lightroom is unmeasured until the user's reference exports exist; recorded as an open risk.

### Saving

"Salva" opens a sheet (mockup) with the card fields: title, year, cinematographer, director, description; then:

- **Salva come nuovo look**: stores a new look (`origin: 'created'`, a new id) in the same group as the look it
  started from, so it appears on the reel the user is looking at, or in "I miei look" when started from "Originale".
  The strip reloads and rests on the new look; its working copy ends. The title is required; the proposed title is
  the old one. **[call]**
- A look created in the app is always a look: `isCorrection` (`src/domain/look/look.ts`), which today hides any
  look with no film profile and no year, must not apply to `origin: 'created'`. **[call, from the builder check]**
- **Aggiorna "<title>"**: overwrites the look it started from and sets `modifiedInApp`, which the import already
  respects ("Look modificati mantenuti"). Not offered from "Originale".
- The first update of an imported look keeps the imported version inside the record, and the sheet then offers
  **Ripristina l'originale**, which puts it back and clears `modifiedInApp`. Without this an updated Lightroom
  preset could never be recovered, not even by importing it again. **[call, from the builder check]**
- **Elimina questo look**, only for looks created in the app, after a confirmation. **[call: without it, trial looks
  could never be removed]**

"Annulla tutto" (bottom bar) drops the working copy after a confirmation and shows the saved look again.

### Compare

Holding the photo in the banco shows the saved look (label "Prima"), not the photo without a look as in the sala:
in the banco the question is what the edits changed. **[call]**

## Testing

- Vitest: the working copy and its difference from the saved look (which sections are marked), settings to recipe for
  every control, the white-balance forward path against `cameraTransform`'s own estimate (temperature and tint of a
  neutral, back to the same neutral), the clipped-highlight rule, saving (new, update, delete) on the fake IndexedDB,
  the slider component (drag, double tap, keyboard), each section.
- GPU tests where a control's rendering changes (white-balance gains).
- e2e (real files, PC): open the banco, move a slider, see the photo change, save as a new look, find it on the
  strip, export.
- The stage ends with a phone trial by the user, as the others did.

## Left to the builder

File layout under `src/ui/banco`, state management for working copies, the gradient of each track, how the film
list is virtualised if needed, how history is handled, the highlight rule under white-balance gains, test fixtures.

## Open risks

- White balance far from as shot may show colour errors the DNG method does not cover (the profile's hue/saturation
  tables are interpolated by temperature). Unmeasured until reference exports exist.
- Sixty controls redrawing a 3-megapixel preview per frame: expected fine from stage 2's timings, not measured.
- A photo at 40 % height may feel small for judging colour; decided at the phone trial.
