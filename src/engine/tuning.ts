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
