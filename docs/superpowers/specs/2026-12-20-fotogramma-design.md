# Fotogramma (stage 4): design

Date: 2026-12-20. Status: the engine part (this document up to "The screen") is being built on branch `fotogramma`
on Claude's calls, the user having asked to go on without questions; the screen waits for the user's choice among the
sketches in `docs/design/stage4/10-fotogramma.html`. Nothing here is approved by the user yet beyond what the first
design (`2026-12-16-rawcinema-design.md`) says: "aspect ratio (original, 16:9, 1.85:1, 2.39:1, and others the builder
finds useful), crop or letterbox with bars, optional caption, output size, export", and that the fotogramma "can widen
[the framing] back to the full sensor area".

## Intent

The export gives the photo a cinema shape: a wide picture, black bars, a caption with film and year, in sizes ready to
share. It is the last of the three parts the user chose on 2026-12-16 (sala, banco, fotogramma).

## Goals

1. Choose the picture's shape: the photo's own, 16:9, 1.85:1, 2.39:1, and for sharing 4:5 and 1:1.
2. Either the file takes that shape (the photo is cut), or the file keeps the photo's shape and black bars fill the
   rest (the classic letterbox).
3. An optional caption with the look's title and year.
4. An output size: full, or reduced for sharing.
5. For a RAW whose camera framing is smaller than the sensor, the choice to use the whole sensor.
6. The plain export of today stays the default: with nothing chosen, the file is exactly today's.

## Non-goals

Free crop, rotation and straightening; subtitles or longer text; coloured or textured bars; film borders and sprocket
holes; video. Saving a shape with a look.

## Anti-goals

- An export with nothing chosen must be pixel for pixel today's export.
- The bars and the caption must never hide part of the picture that the chosen shape shows.

## Approaches considered

1. **Chosen: the shape is geometry computed once, the engine renders the picture area in tiles and paints bars and
   caption on the 2D output canvas.** The renderer already draws any area of the image at any output size, so the
   shaders do not change, and the preview on screen can use the same geometry with CSS bars.
2. Bars and caption as a last GPU pass. Nothing gained: text needs a 2D canvas anyway.
3. Cutting and adding bars on the finished full-size JPEG. A second full-size canvas and a second encode: memory
   and time the phone may not have.

## Design

### The choice

```ts
type FrameFormat = 'original' | '16:9' | '1.85:1' | '2.39:1' | '4:5' | '1:1'
interface FrameChoice {
  format: FrameFormat
  bars: boolean        // false: the file has the picture's shape; true: the file keeps the framing's shape
  caption: boolean
  fullSensor: boolean  // the whole image instead of the camera's framing
  offset: number       // -1..1: where the cut sits along the axis that is cut; 0 is the centre
  size: 'full' | 3840 | 2048   // long edge of the file; never enlarges
}
```

The neutral choice (`original`, no bars, no caption, camera framing, offset 0, full size) is today's export.

### The geometry (pure)

From the image (its size and the camera's framing) and a choice comes a layout:

- **Framing**: the camera's crop, or the whole image with `fullSensor`.
- **Source**: the largest rectangle of the format's ratio inside the framing, placed along the cut axis by `offset`
  (-1: top or left, 1: bottom or right), in whole image pixels. For a portrait framing the wide formats (16:9,
  1.85:1, 2.39:1) are still wide: they cut a horizontal band out of the portrait photo. A format whose ratio is within
  0.5 % of the framing's is the framing's own: the source is the framing itself, with no cut and no bars, so that a
  phone's 4000x2252 or 9248x5204 "16:9" photo is not cut by one row or given one-pixel bars.
- **File**: without bars, the source's size; with bars, the framing's size, the picture centred along the padded
  axis. With bars and a format equal to the framing's ratio there are no bars. At full size the picture always has
  the source's size, pixel for pixel. The picture starts on an even row (and column, for side bars): the JPEG keeps
  colour at half resolution, and a picture starting on an odd row would share its colour sample with the bar's last
  row. The two bars then differ by at most 2 pixels.
- **Caption**: with bars, centred in the bar below the picture when that bar is at least 4 % of the file's height;
  otherwise (no bars, side bars only, or a bar too thin) a black band of 7 % of the picture's height is added below
  the picture and the caption sits centred in it. The text's height is 2.2 % of the file's long edge, at least 12
  pixels.
- **Size**: everything is scaled so that the file's long edge is the chosen size, never above the full size; all
  sizes are whole pixels, the picture at least 1 pixel, rounded to its own scaled size and centred again on an even
  pixel.

### The caption text

`TITLE · YEAR`, upper case, letter-spaced, light grey (#d8d4cc) on black, in the app's serif. The title is the look's
(with a stock on top: "look + stock", as in the file name); without a year the title alone; without a look ("Originale")
there is no caption, and the caption switch is off and disabled.

### The export

`exportJpeg` takes the choice and the caption text. It decodes as today, computes the layout, gives the renderer the
image with the source as its framing (so that the vignette is centred on the picture that is kept, as Lightroom's
post-crop vignette is), renders the picture area in tiles of at most `EXPORT_TILE` output pixels, fills the rest of the
canvas with black and draws the caption.

Every render is at scale 1, one image pixel per output pixel. The renderer samples its source without a filter, so
rendering a reduced size directly would read only a few of the pixels each output pixel covers (moiré, stair-stepped
edges, unaveraged noise). For a reduced size the whole decoded image is therefore area-averaged on the CPU to the
file's scale (in rows, pausing every 25 ms or so so that the page can repaint; about 0.3 s for a 2048 file and 0.6 s
for a 3840 file of an a6700 RAW in headless Chromium on the PC), the full-size pixels are freed, and the source is
mapped into the reduced copy as an area of exactly the picture's size, placed at the source's position rounded to
whole pixels. Reducing the whole image rather than the kept area alone keeps the local-contrast maps and the grain,
which the renderer sizes to the whole image, in the same proportion to the picture as at full size.

The file name gains the format when it is not the original:
`<photo>-<look> 2.39.jpg`.

Grain cells are sized to the rendered image's long edge, and a reduced size renders the reduced copy: the grain keeps
its proportion to the picture, as in the full-size export. At the 2048 size of an a6700 photo the finest grain's cell
falls below a pixel; how that looks has not been checked.

### The screen (not decided)

"Esporta" in the sala opens the fotogramma instead of exporting at once: the photo with the chosen shape shown on it
(the cut area dimmed or the bars drawn), the formats, the switches Bande and Didascalia, the size, "Tutto il sensore"
when the photo has more sensor than framing, the position of the cut by dragging the photo, and the button that
exports. How it looks and whether it is a sheet over the sala or a screen of its own is the user's choice among the
sketches. The last choice is remembered on the device.

## Tests

- Unit (geometry): each format on a 4:3 landscape, a 3:2 landscape and a 3:4 portrait framing; offsets -1, 0, 1 stay
  inside the framing; bars equal on both sides within 2 pixels, the picture on even pixels; at full size the picture
  has the source's size, reduced its shape within 1.5 pixels; a format within 0.5 % of the framing's ratio gives the
  framing; caption inside the bar or in the added band; sizes never enlarge; the neutral choice gives the framing
  itself and no caption; a 1x1 image does not divide by zero; the reduced copy holds the picture's area inside it.
- Unit (reduction): the row-by-row average gives exactly the values of `areaResample`, and pauses.
- GPU: the neutral choice gives an export identical to today's; 2.39:1 with bars has black rows above and below and
  the picture rows equal to the same rows of the plain export; a 1:1 cut of sharp stripes through clarity equals the
  plain export's columns pixel for pixel, tile borders of both included; the vignette is centred on the kept picture
  at full and reduced size; a reduced size of a fine checker through a vignette and clarity matches the full-size
  export of the same shape averaged down in linear light; no seam at tile borders of a reduced file; the caption band
  holds non-black pixels only where the text is, its ink centred; a 26-megapixel reduction pauses at least every
  150 ms.

## Open

The look of the screen; whether a caption without bars should sit over the picture instead of in an added band;
whether the reduced sizes are the right ones for the user's sharing. Where the caption sits in a very tall lower bar
(a portrait photo with a wide format) and whether the caption needs a minimum size in the file are decided with the
screen, where the user sees them.
