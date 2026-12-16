// Every constant that approximates one of Adobe's sliders, with its initial value. Only the comparison with
// Lightroom exports (stage 1, Task 11) changes these values. "Encoded" means sRGB-transfer-encoded ProPhoto, the
// space of the adjust pass.

/** Stops of linear gain per unit of the Exposure slider; 1 reads the slider as exact EV. */
export const EXPOSURE_STOPS_PER_UNIT = 1

/** Whites +1 moves the white point (encoded) down to 1 - WHITES_RANGE; -1 moves it up to 1 + WHITES_RANGE. */
export const WHITES_RANGE = 0.25
/** Blacks -1 moves the black point (encoded) up to BLACKS_RANGE; +1 moves it down to -BLACKS_RANGE. */
export const BLACKS_RANGE = 0.15

/** Exponent of the contrast sigmoid around 0.5 is 2^(CONTRAST_STOPS * contrast). */
export const CONTRAST_STOPS = 0.6

/** Height of a parametric-curve region's bump at ±100, as a fraction of the region's width (below 1/π: monotone). */
export const PARAMETRIC_REGION_STRENGTH = 0.3

/** Fraction of a neighbouring primary mixed into a calibration primary at Hue ±100. */
export const CALIBRATION_HUE_STRENGTH = 0.3
/** Relative change of a calibration primary's distance from grey at Saturation ±100. */
export const CALIBRATION_SATURATION_STRENGTH = 0.5
/** Chroma (encoded, max - min) added to black by Shadow Tint ±100 (magenta for +, green for -), fading to 0 at white. */
export const SHADOW_TINT_STRENGTH = 0.1

/** Hue rotation in degrees of an HSL band at Hue ±100. */
export const HSL_HUE_RANGE_DEGREES = 30
/** Saturation gain of an HSL band at Saturation +100 (-100 always removes the colour). */
export const HSL_SATURATION_GAIN = 1
/** Relative change of the encoded value of a fully saturated colour at Luminance ±100 (greys never change). */
export const HSL_LUMINANCE_RANGE = 0.3

/** Saturation gain of a near-grey colour at Vibrance +100, falling linearly to 0 for a colour at full sRGB saturation. */
export const VIBRANCE_STRENGTH = 0.8
/** Saturation gain at Saturation +100 (-100 always gives grey). */
export const SATURATION_GAIN = 1

/** Chroma (encoded, max - min) a colour-grading wheel at full saturation adds where its zone weight is 1. */
export const GRADE_TINT_STRENGTH = 0.25
/** Encoded value a colour-grading luminance of ±100 adds where its zone weight is 1. */
export const GRADE_LUMINANCE_RANGE = 0.2
/** Shift of the shadow/highlight crossover (encoded luminance, from 0.5) per unit of Balance; + favours highlights. */
export const GRADE_BALANCE_SHIFT = 0.25
/** Zone weights use an exponent of 2^(1 + GRADE_BLENDING_STOPS * (0.5 - blending)): more blending, wider overlap. */
export const GRADE_BLENDING_STOPS = 1

/** Long edge of the fine and coarse blurred luminance maps (at most; never larger than the image). */
export const FINE_MAP_LONG_EDGE = 2048
export const COARSE_MAP_LONG_EDGE = 512
/** Gaussian sigma of the fine (texture) and coarse (highlights, shadows, clarity, dehaze) maps, as a fraction of the
 *  image's long edge. */
export const FINE_BLUR_RADIUS = 0.004
export const COARSE_BLUR_RADIUS = 0.04

/** Stops of exposure Highlights ±100 applies where the local (coarse) luminance is full; the weight rises from 0 at
 *  encoded HIGHLIGHTS_START to 1 at 1 (smoothstep). */
export const HIGHLIGHTS_STOPS = 1.5
export const HIGHLIGHTS_START = 0.4
/** Stops of exposure Shadows ±100 applies where the local luminance is 0; the weight falls to 0 at SHADOWS_END. */
export const SHADOWS_STOPS = 1.5
export const SHADOWS_END = 0.6
/** Gain of the luminance detail above the coarse map at Clarity +100, weighted 4L(1 - L) towards the midtones. */
export const CLARITY_STRENGTH = 1
/** Gain of the luminance detail above the fine map at Texture +100 (-100 replaces the detail by the fine map). */
export const TEXTURE_STRENGTH = 1
/** Haze removed by Dehaze +100: the encoded veil subtracted is DEHAZE_STRENGTH x the local luminance. */
export const DEHAZE_STRENGTH = 0.25
/** Saturation gain at Dehaze +100 (-100 reduces saturation by the same fraction). */
export const DEHAZE_SATURATION = 0.4

/** Largest encoded deviation Grain 100 adds in the midtones (weight 4L(1 - L) on encoded sRGB luminance). */
export const GRAIN_STRENGTH = 0.15
/** Grain cell size in pixels of an image GRAIN_REFERENCE_LONG_EDGE pixels long: GRAIN_CELL_MIN + size x
 *  GRAIN_CELL_RANGE; images of another size scale the cell with their long edge. */
export const GRAIN_REFERENCE_LONG_EDGE = 6000
export const GRAIN_CELL_MIN = 1
export const GRAIN_CELL_RANGE = 4
/** Weight of a second octave at half the cell size at Roughness 100. */
export const GRAIN_ROUGHNESS_OCTAVE = 1

/** Stops of exposure the post-crop vignette applies at the crop's corners at Amount ±100. */
export const VIGNETTE_STOPS = 2
/** Radius (crop half-size = 1) where the falloff is half way: VIGNETTE_MIDPOINT_MIN + midpoint x
 *  VIGNETTE_MIDPOINT_RANGE. */
export const VIGNETTE_MIDPOINT_MIN = 0.4
export const VIGNETTE_MIDPOINT_RANGE = 1
/** Width of the falloff at Feather 100 (radius units); Feather 0 gives a hard edge. */
export const VIGNETTE_FEATHER_WIDTH = 1
/** Exponent of the superellipse at Roundness -100 (2 is the ellipse of the crop; +100 turns it into a circle). */
export const VIGNETTE_SQUARE_EXPONENT = 8
