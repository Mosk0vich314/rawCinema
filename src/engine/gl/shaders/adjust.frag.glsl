#version 300 es
// Adjust pass: the controls of one settings layer, on base-curved linear ProPhoto read from the previous pass. First the
// local controls, which read two blurred luminance maps of the base pass (encoded luminance, sampled at the pixel's
// whole-image position so that any view or tile gives the same result): highlights and shadows as exposure changes on
// linear values weighted by the coarse map, then, encoded with the sRGB transfer curve, dehaze (coarse map), clarity
// (detail above the coarse map) and texture (detail above the fine map). Then the global controls on encoded ProPhoto,
// in this order: whites and blacks (levels), contrast, tone curves, calibration, HSL, vibrance and saturation, colour
// grading, grayscale. Each step is skipped when its control is neutral, so a neutral layer changes nothing. Formulas
// approximate Lightroom's; see adjust.ts.
precision highp float;
precision highp int;

uniform sampler2D u_input;           // linear ProPhoto
uniform vec4 u_view;                 // x, y, width, height of the rendered area, in image pixels
uniform vec2 u_outSize;
uniform vec2 u_imageSize;
uniform sampler2D u_fineMap;         // R16F, linear filtering: blurred encoded luminance of the whole image
uniform sampler2D u_coarseMap;
uniform float u_highlightsStops;
uniform float u_shadowsStops;
uniform vec2 u_toneZones;            // highlights weight starts, shadows weight ends (coarse-map luminance)
uniform float u_dehaze;
uniform float u_dehazeSaturation;
uniform float u_clarity;
uniform float u_texture;
uniform vec2 u_levels;               // encoded black and white points
uniform float u_contrastExponent;
uniform bool u_curvesEnabled;
uniform sampler2D u_curves;          // R32F, 256 wide; rows u_curveRow + 0..3: master, red, green, blue
uniform int u_curveRow;
uniform bool u_calibrationEnabled;
uniform mat3 u_calibration;          // linear ProPhoto
uniform vec3 u_shadowTint;
uniform bool u_hslEnabled;
uniform vec3 u_hsl[8];               // per band: hue shift (HSV units), saturation change, luminance change
uniform mat3 u_proPhotoToSrgb;       // linear; HSL bands and vibrance read a colour's sRGB hue and saturation
uniform float u_vibrance;
uniform float u_saturationFactor;
uniform bool u_gradeEnabled;
uniform vec4 u_grade[4];             // shadows, midtones, highlights, global: encoded chroma xyz, luminance w
uniform float u_gradePivot;
uniform float u_gradeExponent;
uniform bool u_grayscale;

out vec4 outColor;

const vec3 LUMA = vec3(0.288, 0.7119, 0.0001); // ProPhoto Y; PROPHOTO_LUMA in adjust.ts
// HSL band centres in degrees of sRGB hue: red, orange, yellow, green, aqua, blue, purple, magenta.
const float CENTRES[9] = float[9](0.0, 30.0, 60.0, 120.0, 180.0, 240.0, 270.0, 300.0, 360.0);

vec3 encodeSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

vec3 decodeSrgb(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}

// Hue 0..6, saturation and value; as base.frag.glsl.
vec3 rgbToHsv(vec3 c) {
  float v = max(c.r, max(c.g, c.b));
  float gap = v - min(c.r, min(c.g, c.b));
  if (gap <= 0.0) return vec3(0.0, 0.0, v);
  float h;
  if (c.r == v) {
    h = (c.g - c.b) / gap;
    if (h < 0.0) h += 6.0;
  } else if (c.g == v) {
    h = 2.0 + (c.b - c.r) / gap;
  } else {
    h = 4.0 + (c.r - c.g) / gap;
  }
  return vec3(h, gap / v, v);
}

vec3 hsvToRgb(vec3 hsv) {
  float s = hsv.y;
  float v = hsv.z;
  if (s <= 0.0) return vec3(v);
  float h = mod(hsv.x, 6.0);
  int i = int(h);
  float f = h - float(i);
  float p = v * (1.0 - s);
  float q = v * (1.0 - s * f);
  float t = v * (1.0 - s * (1.0 - f));
  if (i == 1) return vec3(q, v, p);
  if (i == 2) return vec3(p, v, t);
  if (i == 3) return vec3(p, q, v);
  if (i == 4) return vec3(t, p, v);
  if (i == 5) return vec3(v, p, q);
  return vec3(v, t, p);
}

// The colour as encoded sRGB, sign kept outside the sRGB gamut: the HSL bands and vibrance judge hue and saturation as
// they look on screen rather than in ProPhoto, where for example sRGB magenta is a pale colour.
vec3 asSrgb(vec3 c) {
  vec3 srgb = u_proPhotoToSrgb * decodeSrgb(c);
  return sign(srgb) * encodeSrgb(abs(srgb));
}

// Symmetric power sigmoid around 0.5.
float contrastCurve(float x) {
  return x < 0.5 ? 0.5 * pow(2.0 * x, u_contrastExponent) : 1.0 - 0.5 * pow(2.0 * (1.0 - x), u_contrastExponent);
}

float curve(int row, float x) {
  float p = clamp(x, 0.0, 1.0) * 255.0;
  int i = min(int(p), 254);
  return mix(texelFetch(u_curves, ivec2(i, row), 0).r, texelFetch(u_curves, ivec2(i + 1, row), 0).r, p - float(i));
}

// Hue-preserving application of a tone curve, as the base curve: the curve maps the largest and the smallest channel and
// the middle channel keeps its relative position between them.
vec3 toneContrast(vec3 c) {
  float hi = max(c.r, max(c.g, c.b));
  float lo = min(c.r, min(c.g, c.b));
  float hiOut = contrastCurve(hi);
  if (hi == lo) return vec3(hiOut);
  float loOut = contrastCurve(lo);
  return loOut + (hiOut - loOut) * (c - lo) / (hi - lo);
}

vec3 toneMaster(vec3 c) {
  float hi = max(c.r, max(c.g, c.b));
  float lo = min(c.r, min(c.g, c.b));
  float hiOut = curve(u_curveRow, hi);
  if (hi == lo) return vec3(hiOut);
  float loOut = curve(u_curveRow, lo);
  return loOut + (hiOut - loOut) * (c - lo) / (hi - lo);
}

// Eight bands with cosine-weighted overlap: a colour between two adjacent centres belongs to both with weights cos² and
// sin² of its position between them, so the weights always sum to 1.
vec3 hsl(vec3 c) {
  vec3 encoded = asSrgb(c);
  float hi = max(encoded.r, max(encoded.g, encoded.b));
  float lo = min(encoded.r, min(encoded.g, encoded.b));
  if (hi - lo <= 0.0) return c;
  float h;
  if (encoded.r == hi) h = mod((encoded.g - encoded.b) / (hi - lo), 6.0);
  else if (encoded.g == hi) h = 2.0 + (encoded.b - encoded.r) / (hi - lo);
  else h = 4.0 + (encoded.r - encoded.g) / (hi - lo);
  float degrees = h * 60.0;
  int band = 0;
  for (int k = 1; k < 8; k++) if (degrees >= CENTRES[k]) band = k;
  float t = (degrees - CENTRES[band]) / (CENTRES[band + 1] - CENTRES[band]);
  float w = cos(1.5707963 * t);
  vec3 change = w * w * u_hsl[band] + (1.0 - w * w) * u_hsl[(band + 1) % 8];

  vec3 hsv = rgbToHsv(c);
  vec3 rotated = hsvToRgb(vec3(hsv.x + change.x, hsv.y, hsv.z));
  float luma = dot(rotated, LUMA);
  vec3 saturated = luma + (rotated - luma) * max(0.0, 1.0 + change.y);
  return saturated * max(0.0, 1.0 + change.z * hsv.y);
}

vec3 grade(vec3 c) {
  float l = clamp(dot(c, LUMA), 0.0, 1.0);
  float t = l < u_gradePivot ? 0.5 * l / u_gradePivot : 0.5 + 0.5 * (l - u_gradePivot) / (1.0 - u_gradePivot);
  float shadows = pow(1.0 - t, u_gradeExponent);
  float highlights = pow(t, u_gradeExponent);
  float midtones = pow(4.0 * t * (1.0 - t), 0.5 * u_gradeExponent);
  vec4 shift = shadows * u_grade[0] + midtones * u_grade[1] + highlights * u_grade[2] + u_grade[3];
  return c + shift.xyz + shift.w;
}

// Removes (dehaze > 0) or adds a veil proportional to the local luminance, then scales saturation.
vec3 dehaze(vec3 c, float local) {
  float veil = u_dehaze * local;
  c = veil > 0.0 ? (c - veil) / (1.0 - veil) : c * (1.0 + veil) - veil;
  float luma = dot(c, LUMA);
  return clamp(luma + (c - luma) * (1.0 + u_dehazeSaturation), 0.0, 1.0);
}

// Adds the luminance detail above a local mean, times gain, to every channel.
vec3 detail(vec3 c, float local, float gain) {
  return clamp(c + gain * (dot(c, LUMA) - local), 0.0, 1.0);
}

void main() {
  vec3 linear = clamp(texelFetch(u_input, ivec2(gl_FragCoord.xy), 0).rgb, 0.0, 1.0);
  // Scale first: at scale 1 it is exactly 1, so a tile and a one-piece render compute the same image position.
  vec2 uv = (u_view.xy + gl_FragCoord.xy * (u_view.zw / u_outSize)) / u_imageSize;
  if (u_highlightsStops != 0.0 || u_shadowsStops != 0.0) {
    float local = texture(u_coarseMap, uv).r;
    float stops = u_highlightsStops * smoothstep(u_toneZones.x, 1.0, local) + u_shadowsStops * (1.0 - smoothstep(0.0, u_toneZones.y, local));
    linear = clamp(linear * exp2(stops), 0.0, 1.0);
  }
  vec3 c = encodeSrgb(linear);
  if (u_dehaze != 0.0) c = dehaze(c, texture(u_coarseMap, uv).r);
  if (u_clarity != 0.0) {
    float l = clamp(dot(c, LUMA), 0.0, 1.0);
    c = detail(c, texture(u_coarseMap, uv).r, u_clarity * 4.0 * l * (1.0 - l));
  }
  if (u_texture != 0.0) c = detail(c, texture(u_fineMap, uv).r, u_texture);

  if (u_levels != vec2(0.0, 1.0)) c = clamp((c - u_levels.x) / (u_levels.y - u_levels.x), 0.0, 1.0);
  if (u_contrastExponent != 1.0) c = toneContrast(c);
  if (u_curvesEnabled) {
    c = toneMaster(c);
    c = vec3(curve(u_curveRow + 1, c.r), curve(u_curveRow + 2, c.g), curve(u_curveRow + 3, c.b));
  }
  if (u_calibrationEnabled) c = encodeSrgb(clamp(u_calibration * decodeSrgb(c), 0.0, 1.0));
  if (u_shadowTint != vec3(0.0)) {
    float dark = 1.0 - clamp(dot(c, LUMA), 0.0, 1.0);
    c = clamp(c + u_shadowTint * dark * dark, 0.0, 1.0);
  }
  if (u_hslEnabled) c = clamp(hsl(c), 0.0, 1.0);
  if (u_vibrance != 0.0 || u_saturationFactor != 1.0) {
    vec3 srgb = asSrgb(c);
    float hi = max(srgb.r, max(srgb.g, srgb.b));
    float saturation = hi > 0.0 ? clamp((hi - min(srgb.r, min(srgb.g, srgb.b))) / hi, 0.0, 1.0) : 0.0;
    float luma = dot(c, LUMA);
    c = clamp(luma + (c - luma) * (1.0 + u_vibrance * (1.0 - saturation)) * u_saturationFactor, 0.0, 1.0);
  }
  if (u_gradeEnabled) c = clamp(grade(c), 0.0, 1.0);
  if (u_grayscale) c = vec3(dot(c, LUMA));

  outColor = vec4(decodeSrgb(c), 1.0);
}
