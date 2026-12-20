# Developed photos as input (JPEG and the preview inside a DNG): design

Date: 2026-12-20. Status: approved by the user on 2026-12-20; built on branch `foto-sviluppate` (2026-12-20).

## Intent

The user also wants to develop photos taken with the phone (Galaxy S25 Ultra), in both of its modes: the standard
camera, which saves JPEG, and Samsung's Expert RAW, which saves DNG. Until now the app opens only what LibRaw reads.

## What was found (2026-12-20, with two files from the user's phone in the git-ignored `samples/`)

- The standard photo is a baseline JPEG, 4000x2252, with EXIF orientation and an embedded Samsung ICC profile.
- The Expert RAW file is a DNG 1.7: LinearRaw (already demosaiced), 8160x6120, 14 bits, one strip compressed with
  JPEG XL (compression 52546). `libraw-wasm` 1.6.0 reads its metadata but returns no image (the decode spike ends in
  an error); its compiled code holds no JPEG XL decoder. The file also carries colour matrices, BaselineExposure 3.0,
  an OpcodeList2 and a ProfileGainTableMap (111 KB), which Samsung and Lightroom apply.
- The same DNG holds, in its first SubIFD, a full-size preview (NewSubfileType 1, 8160x6120, 8 bits, JPEG compression
  7, YCbCr, one strip of about 5 MB) developed by Samsung.

## Goals

1. A JPEG picked from the gallery opens in the sala like an ARW and goes through everything unchanged: strip, card,
   shelf, stacking, banco, full-size export.
2. A DNG that LibRaw cannot decode opens through its embedded full-size preview, and the app says so.
3. Any other still image the browser itself decodes (PNG, WebP, HEIC where the browser supports it) opens the same
   way, at no extra cost; nothing is promised for them.

## Non-goals

- Decoding the raw data of an Expert RAW DNG (JPEG XL, gain table map, opcodes): a separate project that starts with
  its own spike on the phone (decoder, time, memory at 50 megapixels).
- Matching Lightroom on a JPEG. Nothing here is measured against Lightroom; the looks were made for RAW files and on a
  developed photo they are indicative.
- White balance in kelvin for developed photos. A coarse warmer/cooler control is left for later, if the user misses it.

## Anti-goals

- An ARW must render exactly as before: no change to the RAW path's output.
- A developed photo must not get the camera tone curve twice (the app's base curve on top of the one in the file).

## Approaches considered

1. **Chosen: developed photos now, the DNG preview as a bridge, true Expert RAW later.** The user gets both phone
   modes at once; nothing is thrown away when the raw decode arrives, because it only replaces the bridge.
2. JPEG only, DNG refused with a clear message. Simpler by one small parser, but Expert RAW files stay unusable.
3. Everything together. The easy part would wait for a hard part whose feasibility on the phone is unknown.

The user chose 1 on 2026-12-20.

## Design

### One decode entry point

A new `decodePhoto(bytes, { half, source? })` replaces the direct calls to `decodeRaw` in `usePhotoSession.ts` and
`exportJpeg.ts` (the harness keeps calling `decodeRaw` where it tests LibRaw). Without `source` (the first open) it
looks at the first bytes:

- JPEG signature (FF D8 FF): the developed path.
- TIFF signature: the TIFF reader below looks at the file first. A DNG (it has the DNGVersion tag) whose raw image
  uses a compression LibRaw's build cannot read (52546, JPEG XL) goes straight to its preview, without trying LibRaw.
  Every other TIFF-based file goes to LibRaw as today; if LibRaw throws on a DNG that has a usable preview, the
  preview is used; an ARW or any other RAW that fails gives the error as today.
- Anything else: LibRaw first; if it throws, the developed path (the browser may know the format); if that fails too,
  the error.

The result is today's `RawImage` plus a field `source: 'raw' | 'developed' | 'preview'` ('preview': the developed
picture taken from inside a DNG), `reducedBy` (1 when not reduced), `reduction` (why: `'megapixels'` or `'side'`,
null when not reduced), `space` (the colour space the picture was converted to, null for a RAW) and `full` (the
upright size a full-size decode gives, after reduction, which the card quotes). The session keeps the source in
`Photo` and passes it to every later decode of the same photo (the export, the preview rebuilt after an export):
with `source` given, `decodePhoto` takes that path only and never falls back, so that an export cannot quietly come
from another source than the one on screen. For a developed image `neutral` is [1, 1, 1], `rgbCam` null, `crop` the
whole image, `model`, `lens` and `iso` empty or zero.

### The developed path

- Decoding is the browser's (`createImageBitmap`), with the file's own orientation applied. The preview from a DNG
  may carry an EXIF block of its own: then its own Orientation applies (an Orientation stored as SHORT or LONG is read),
  and the DNG's Orientation tag is used only when the preview has none.
- Transparency (a PNG or WebP with an alpha channel) is flattened onto white before the pixels are read back.
- Colour: the pixels are read back from a 2D canvas created in the Display P3 colour space, so the browser itself
  converts from whatever profile the file embeds (Samsung's, sRGB, none) into one known space, and colours outside
  sRGB survive. No ICC profile is parsed by the app. Where the browser gives only an sRGB canvas, sRGB is used. Both
  spaces share the sRGB decoding curve.
- The 8-bit values become what the engine already takes: linear RGB, 16 bits, 3 values per pixel, through the sRGB
  curve (a 256-entry table). The engine's input format and the shared shaders do not change in this stage. An 8-bit
  source has 256 levels per channel whatever is done with it: lifted shadows will show steps sooner than on a RAW.
- The matrix from linear Display P3 (or sRGB), D65, to linear ProPhoto, D50, is the photo's "camera": a
  `CameraTransform` with that `cameraToProPhoto`, no hue/saturation map, no look table, baseline exposure offset 0,
  and a new flag `developed: true`.
- No base curve: the renderer applies the base curve only when the recipe enables it and the camera is not
  `developed`. Because the flag travels with the camera transform, the preview, the strip renderer and the export get
  it without further wiring. The look's tables and sliders then act on the linearised photo as they do on a RAW;
  their values were chosen for RAW files, which is why the result is called indicative.
- Half size (the preview on screen) is the upright image at half its width and height.
- Full size (the export) is converted in horizontal bands, so that at no time a second full-size 8-bit copy exists
  beside the bitmap and the 16-bit result; the conversion yields to the page between bands, or runs in a worker.
- Size limit (Claude's call): up to 60 megapixels a developed photo is used at its own size (this covers the 50 MP
  mode and the Expert RAW preview). A larger one (the 200 MP mode) is reduced by the smallest whole factor that brings
  it under the limit, and the app says so. For a JPEG the size is read from its frame header before decoding, so the
  browser is asked for the reduced size directly; for other formats it is known only after decoding. The longer side
  also has a limit, 16384 (`DEVELOPED_MAX_SIDE`), because the renderer refuses an image larger than the GPU's maximum
  texture size: a 17000x3500 picture (59.5 MP) is reduced by 2 though it is under the pixel limit, and the note then
  says it is too wide for the graphics.
- Ceiling: a JPEG whose frame header declares more than 250 megapixels (`DEVELOPED_CEILING_PIXELS`) is refused with a
  decode error before the browser is asked to decode it. The phone's 200 MP mode (16320x12240) passes.
- The export checks that its full-size decode is in the colour space the preview was converted to (the camera of a
  developed photo records it) and fails otherwise, instead of rendering with the wrong matrix.
- Memory: at 50 megapixels the 16-bit image is about 300 MB, beside a 200 MB bitmap while converting, against about
  156 MB for an ARW. Whether the phone holds that is unmeasured. If it does not, the limit is lowered; uploading 8-bit
  pixels and linearising in the shader would halve it but touches the shaders the RAW path shares, and is left out.

### The preview inside a DNG

A new small reader of the TIFF structure, in both byte orders (the camera-profile parser in `src/domain/dcp` reads
one little-endian directory of a similar layout, but not SubIFDs or strips), walks IFD0 and its SubIFDs and returns:
whether the file is a DNG, the compression of its raw image, the Orientation of IFD0, and the largest image with JPEG
compression (7) held in a single strip or tile that needs no JPEGTables. A preview in several tiles or needing
JPEGTables counts as no preview. The preview is taken as sRGB unless the JPEG itself embeds a profile. Pure logic,
tested with synthetic files built in the test.

### The session and the screens

- `usePhotoSession`: for a developed image no camera profile is looked up; `camera` is the transform above, `asShot`
  is null (the white-balance sliders are already disabled without it), `Photo` gains `source`, and `cameraNote`
  carries the explanation; two notes that apply together are joined with a space.
- Notes shown, in Italian:
  - developed: "Foto già sviluppata (JPEG): i look sono pensati per i RAW, qui la resa è indicativa."
  - preview: "Questo DNG non si può ancora decodificare: uso l'anteprima JPEG che contiene. I look sono pensati per i
    RAW, qui la resa è indicativa."
  - reduced: "La foto supera i 60 megapixel: è stata ridotta a <width>x<height>."; when only the side limit applied:
    "La foto è troppo larga per la grafica: è stata ridotta a <width>x<height>."
- Banco, Luce section (it is told the photo's source): for a developed photo, under the disabled white-balance
  sliders the hint reads "Il bianco di una foto già sviluppata è deciso nel file" instead of "Serve il profilo della
  fotocamera".
- Start screen hint "dalla galleria, in formato ARW" becomes "dalla galleria: RAW o JPEG". The file input's label
  "File RAW da aprire" becomes "Foto da aprire". The failure message becomes "Non riesco ad aprire questo file.
  Scegli un RAW della fotocamera o una JPEG."
- The export keeps its rules; the name drops the photo's extension as today, whatever it is.

## Constraints

- No user photo, and no value copied from one, enters the repository: tests build their JPEG, ICC profile and DNG
  shell in code. The phone files stay in `samples/` and are read only through `tools/local.json`.
- EXIF (including GPS) of the opened photo is not copied into the export, as today.
- The RAW path's results must not change: the GPU tests and the comparison tool keep passing unchanged.

## Tests the builder owes

- Unit: signature routing (including a given source never falling back), the TIFF reader (preview found; none;
  several candidates; tiled; big-endian; truncated file), the JPEG frame-header size, the sRGB table, the size
  limit's factor.
- GPU (headless Chromium): a synthetic JPEG rendered with no look gives back its own colours within a small
  tolerance (the proof that linearising, matrix and absence of the base curve cancel out); the same with a Display P3
  profile spliced into the file, whose saturated patches must come out as the profile says (the proof that the colour
  is converted once and not clipped to sRGB); JPEGs with EXIF orientations 6 and 8 come out upright with the right
  size, at half and at full size; and a RAW render is unchanged.
- End to end: when `tools/local.json` names the phone samples, open the JPEG and the DNG, see the notes, export.

## Left to the builder

Where the band conversion runs (main thread with yields or a worker), the band height, the names of files and
functions, how the orientation and the half size are obtained (by the browser while decoding or by drawing), and
whether 'developed' and 'preview' share one code path.

## Open, to check on the phone

Time to open and to export a 50 MP preview, peak memory, whether the browser on the phone opens HEIC, and how the
looks read on Samsung's already sharpened and tone-mapped JPEGs.
