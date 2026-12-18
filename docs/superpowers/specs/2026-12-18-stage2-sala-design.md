# rawCinema Stage 2: sala di proiezione

Date: 2026-12-18. Status: draft, waiting for the user's approval. Parent design:
`docs/superpowers/specs/2026-12-16-rawcinema-design.md` (its markers apply here too: **[user]** decided by the user,
**[call]** Claude's choice the user has not confirmed and can overrule, **[verify]** an assumption not yet checked).

## Intent

The sala di proiezione is the centre of the app: the user opens a photo and browses their cinematic looks on it. In
the user's words: see the photo, scroll the filters "like on a film strip", and have the photo "dipped" ("intinta")
into each filter. **[user]** It replaces the bare Stage 1 screen (`src/ui/Workbench.tsx`: a look drop-down above a
canvas) and is the first screen with a designed appearance.

## Goals

1. A film strip of frames directly under the photo. Each frame is the opened photo rendered in one look. **[user]**
2. The "bagno di sviluppo": when the strip comes to rest on a frame, that look rises over the photo from the bottom
   edge to the top, like a print being lowered into a bath (mockup option A). **[user]**
3. Under the strip, the card of the look in the centre frame: year, title, cinematographer ("Fotografia"), director
   ("Regia"), base film profile ("Profilo base"), the user's description. **[user]**
4. An "Intensità" control that scales the whole look from 0 (base rendering) to 100 (the look as written), and
   compare-with-original while the photo is held down. (Both from the parent design; shown working in the mockups.)
5. One group of looks ("bobina", reel) on the strip at a time; the bottom bar opens a list of the reels with the
   number of looks in each, and choosing one reloads the strip (mockup option A of `04-bobina.html`). **[user]**
6. The visual direction "Sala buia": near-black neutral background, a single amber accent, serif titles. **[user]**
7. Export of the full-resolution JPEG keeps working exactly as in Stage 1, reached from the bottom bar.
8. The build shows how long the strip takes on the phone, so the user can report it (see "Measuring on the phone").

## Non-goals

- Per-photo adjustments ("Regola": exposure, temperature, tint). The user was shown a small version inside this stage
  (`05-regola.html`, option b) and chose to leave it out (option a). **[user]** It comes with a later stage; whether
  the banco di sviluppo is built before the Fotogramma stage is decided then. The three sliders of that mockup are
  not the scope of the banco: the user wants the full set of controls there, each slider themed to its parameter
  (recorded in the parent design, screen 3). **[user]**
- The cinema export (Fotogramma: wide crops, bars, caption). The bottom bar has "Esporta", the plain export.
- A "Preferiti" reel fed by a star on the card. Proposed to the user, not answered: left out. **[call]**
- Applying corrections (RNI toolkit presets) on top of a look, editing the card fields, creating looks.
- Changing reel with a vertical gesture on the strip (mockup option B, not chosen). **[user]**
- Tuning against Lightroom (Task 11 part B of the Stage 1 plan); it proceeds separately and changes nothing here.

## Anti-goals

- A frame that shows something other than what then rises over the photo. The strip exists so the user can see the
  photo in each look; an approximate thumbnail would break that.
- Interface colour next to the photo. The surfaces around the photo stay neutral (no tint) so they do not bias the
  judgement of a look; the amber accent is for small marks only (selected frame, year, slider), never a surface.
- Anything that makes the photo itself feel slow: the photo and the card must respond even while the strip is still
  filling in.

## Constraints

- Everything in the parent design: Galaxy S25 Ultra, portrait use with one thumb where possible, Italian interface
  text, code and documents in English, no RNI file, preset or photo in the repository.
- About 450 looks are expected after import on the phone (36 of the user's, the rest RNI's), in several preset
  groups, plus 55 corrections that are not looks (`isCorrection` in `src/domain/look/look.ts`). These are the
  figures the Stage 1 import panel is expected to show (207 film profiles, 450 looks, 55 corrections), so all of
  them are records of the `looks` store, i.e. `PresetType="Normal"` presets that name a film profile; no film
  profile has to be turned into a look in this stage. The names and sizes of the RNI groups are not known in this
  document: it was written on a PC without the user's files. **[verify]** The plan's first task is a scan of
  `presetsDir` and `rniDir` (through `tools/local.json`, on the PC that has them) that prints the groups and their
  sizes, without copying names from the files into the repository beyond what the notes already hold.
- Memory on the phone is the limit already met in Stage 1: the export destroys the preview renderer first so that two
  WebGL contexts never coexist (`onExport` in `Workbench.tsx`). Stage 2 must keep that rule.
- The strip's cost on the phone is unmeasured. On the PC (`docs/notes/2026-12-stage2-feasibility.md`): 36 thumbnails
  take about 0.4-0.5 s on a desktop GPU and 5-8 s in software up to a long edge of 960 pixels.

## Approaches considered

1. **Real frames, rendered by the engine from a reduced copy of the photo.** Each frame is a true render of the look.
   Follows the three consequences of the feasibility notes: render from a reduced, area-averaged copy of the framing
   (closer to the true downscale and makes the luminance maps cheap), decode each film profile's colour table once
   and keep it, order the work so maps are rebuilt as rarely as possible and the frames in view come first.
2. **Approximate frames**: only the colour table on the thumbnail, skipping the locally adaptive controls. Faster,
   but the frame would not match the photo after the dip. Rejected: it is the first anti-goal.
3. **Frames without an image**: title and year only, and only the large photo is rendered. Lightest, but it removes
   what the user asked for. Kept only as the fallback for a reel too large for the phone (see "Large reels").

**Chosen: 1 [call]** (the user spoke about the result and left the how to Claude).

## The screen

Mockups, all standalone HTML with fake looks made of CSS filters on a placeholder photo:
`docs/design/stage2/01-pellicola.html` (gesture, option A chosen), `02-disposizione.html` (layout, option 2 chosen),
`03-aspetto.html` (appearance, option I chosen), `04-bobina.html` (reels, option A chosen), `05-regola.html`
(option a chosen: no adjustments in this stage). The left phone of `05-regola.html` is the closest picture of the
whole Stage 2 screen. The mockups fix the arrangement and the character, not exact sizes, fonts or colour values.

Top to bottom, portrait **[user]** for the order, **[call]** for the details:

```
+--------------------------------+
| ‹ Apri                rawCinema|   top bar: back to open another photo
+--------------------------------+
|                                |
|            PHOTO               |   camera framing (4:3 landscape or 3:4 portrait)
|   (hold: original)             |
+--------------------------------+
| o o o o o o o o o o o o o o o  |   sprocket holes
| [fr] [fr] [FRAME] [fr] [fr]    |   strip: scrolls sideways, snaps, centre frame marked
| o o o o o o o o o o o o o o o  |
+--------------------------------+
| 1972                           |
| The Godfather                  |   card of the centre frame
| Fotografia ... Regia ...       |
| Profilo base ...               |
| description                    |
+--------------------------------+
| Intensità  ----------o--  100  |
+--------------------------------+
| RNI CINEMA ▾       |  Esporta  |   bottom bar: reel list, export
+--------------------------------+
```

- **Strip.** Scrolls horizontally with snapping; the frame in the centre is the current one. Tapping a frame scrolls
  it to the centre. The first frame of every reel is "Originale" (no look). **[call]** Frames follow the order of
  `groupLooks` (year, then title). Under each frame, its title.
- **While scrolling, the card follows at once; only the photo waits.** The card always shows the centre frame, and the
  dip starts shortly after the strip stops on a new frame (about 0.15 s in the mockup). **[call]**, proposed to the
  user and not objected to.
- **The dip.** The new look is revealed over the old one from the bottom edge upwards, with a thin light line at the
  moving edge, in about 0.8 s. If the user moves on before it ends, the running dip is dropped and the next one
  starts from what is on screen. With "reduce motion" set on the device the look simply replaces the old one.
  **[call]**
- **Card.** Fields from the `Look` model. Empty fields are left out (RNI's own looks carry no cinematographer or
  director); a look with no year shows only its title. The notes Stage 1 shows under the photo (missing film
  profile, unsupported table, missing camera profile) appear on the card in a muted line. **[call]**
- **Intensità.** 0 to 100, default 100, kept when the look changes and reset when a photo is opened. **[call]** It
  applies to the large photo only; the frames always show the looks at 100. **[call]** Implementation: the parent
  design's rule (film profile amount and look sliders scaled together); `scaleLayer` in
  `src/domain/recipe/layer.ts` already scales a settings layer, the table amount scales alongside. Known limit,
  accepted for this stage: `scaleLayer` keeps a black-and-white look fully monochrome for every value above 0, so
  such a look does not fade gradually into colour; a gradual fade would be engine work. **[call]**
- **Compare.** While a finger is held on the photo, the base rendering (no look) is shown with a small "Originale"
  label; releasing brings the look back. No dip animation for this. **[call]**
- **One selection.** There is a single current look: the frame at rest in the centre of the strip is the look on the
  photo, on the card, and the one "Esporta" uses. Card and photo differ only for the moment between the strip moving
  and the dip. **[call]**
- **Reels.** The left button of the bottom bar shows the current reel's name and opens a sheet from the bottom listing
  every group returned by `groupLooks` with its number of looks; choosing one closes the sheet and reloads the strip.
  If the chosen reel contains the current look the strip opens centred on it; otherwise it opens on its first frame,
  "Originale", and the photo dips to the original, following the rule above. **[call]** The app starts on the first
  group (`groupLooks` puts the user's dated cinema looks first) and remembers the last reel between sessions.
  **[call]** Looks without a group go in a reel named "Altri look" as today.
- **Another photo.** Opening another photo keeps the reel, the current look and the strip position (the same look is
  often tried on several photos of an outing); only Intensità returns to 100. **[call]**
- **When the screen does not fit.** The photo is shown whole and never taller than about half the screen: a portrait
  (3:4) photo is therefore narrower than the screen, centred, with the background at its sides. Top bar, photo, strip,
  Intensità and bottom bar never scroll; the card takes the space that is left and scrolls inside itself when its
  text is longer. **[call]**
- **Large reels.** A reel is rendered in the background until all its frames are done: the frames in or near the
  visible part first, then the rest outwards from there, re-prioritised when the user scrolls. Finished frames are
  kept (as encoded images or bitmaps, not raw RGBA) while the photo stays open, up to a cap on the number of kept
  frames; beyond it the frames farthest from the centre are dropped and rendered again when approached. The strip
  only mounts the frames near the visible part, so a reel of hundreds of looks does not slow scrolling. A frame not
  yet rendered shows its title on a dark frame. **[call]**
- **Two passes.** The stage is built once with a provisional cap (the builder's guess), then the user reports the
  readout from the phone, and only then the cap is fixed and, if the numbers call for it, a title-only mode for very
  large reels is added as a follow-up task. The plan ends its first pass at "ready for the phone". **[call]**
- **Opening and export.** "‹ Apri" opens the file picker as today; with no photo open the screen shows the open
  button and, as today, the import panel. **[call]** "Esporta" runs the Stage 1 export unchanged (current look at
  the current Intensità), with its progress, share sheet and download fallback; the strip's frames are dropped
  before the full-size decode if memory requires it and rebuilt afterwards.
- **Appearance, "Sala buia".** Near-black neutral background; one amber accent; the look's title in a serif face,
  everything else in a plain sans-serif; the year small, spaced and amber above the title; frames not in the centre
  are dimmed. Exact fonts (they must be bundled with the app or system fonts: no font is fetched from a network at
  run time, the app works offline) and colour values are left to the builder within this character.

## How the frames are made **[call]**

- One reduced copy of the photo's framing per opened photo, area-averaged from the half-size decode, at the frame's
  size in device pixels. Whether it is averaged on the CPU or on the GPU is the builder's choice after measuring.
- The frames are rendered by the same engine as the photo, grain off (grain at thumbnail size is noise, and the
  feasibility comparison was made without it), one look after the other, yielding to the browser between frames so
  scrolling and the dip stay smooth.
- Decoded colour tables (or whole recipes) are cached for the session; looks are ordered or their maps keyed so the
  luminance maps are rebuilt as rarely as possible.
- Whether the frames share the photo's WebGL context or use a second one is the builder's choice, with the constraint
  above: during export no other context is alive, and a lost context must recover as the preview does today.
- The large photo keeps rendering from the half-size decode as in Stage 1. For the dip the new look's render and the
  previous one must both be on screen for the length of the animation.

## Measuring on the phone

The build carries a small readout the user can open (a line of text is enough): time to the first frame, time until
the visible frames are ready, time for the whole reel, number of frames, frame size in device pixels, and whether a
WebGL context was lost. It is how the open question of the feasibility notes gets answered, and what decides the
memory budget and whether the title-only fallback is needed. Not required in this stage: measuring peak memory
(the browser gives a web page no reliable figure for it).

## Testing

Existing habits of the repository: Vitest for pure logic and components (grouping into reels, the card's handling of
empty fields, intensity scaling, the order of frame rendering), the GPU tests for anything that draws, and the e2e
smoke run extended to the new screen (open, stop on a look, export). What cannot be checked without the user's files
(real looks, real photos, the phone) is listed for the user to try at the end of the stage.

## Left to the builder

Component structure and state management; how the dip is drawn (two canvases, a bitmap of the previous render, or a
shader); frame size; CPU or GPU downscale; cache form and the provisional cap; exact timings and easing; fonts and colour
values within "Sala buia"; where the import panel lives once a photo is open; how the readout is opened.

## Open risks

- The strip may be too slow or too heavy on the phone for large reels; the readout and the fallback exist for this.
- RNI's group names and sizes are unknown here; a group of several hundred looks would make "one reel at a time"
  insufficient on its own, and reels would then need a further split (for example by RNI's sub-groups). **[verify]**
- Lightroom fidelity is unchanged by this stage: frames and photo show the engine's current, untuned rendering.
