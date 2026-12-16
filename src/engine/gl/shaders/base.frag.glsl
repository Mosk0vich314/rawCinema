#version 300 es
// Base pass: camera RGB to linear ProPhoto with the camera profile, then exposure, the profile's look table and the
// base tone curve (hue-preserving, as the SDK's RGB tone), following the order of dng_render_task::ProcessArea in
// Adobe's DNG SDK 1.7.1. Values are pinned to 0..1 where the SDK pins them (no overrange support). Framebuffer row 0 is the top row of the image.
precision highp float;
precision highp int;
precision highp usampler2D;
precision highp sampler3D;

uniform usampler2D u_source;         // RGB16UI: white-balanced camera RGB, 65535 = clip
uniform vec4 u_view;                 // x, y, width, height of the rendered area, in source pixels
uniform vec2 u_outSize;
uniform mat3 u_cameraToProPhoto;
uniform bool u_hueSatEnabled;
uniform sampler3D u_hueSat;          // RGB32F (hue shift in degrees, saturation scale, value scale); x sat, y hue, z value
uniform ivec3 u_hueSatDims;          // hue, saturation, value divisions
uniform float u_exposureGain;
uniform bool u_lookEnabled;
uniform sampler3D u_look;
uniform ivec3 u_lookDims;
uniform bool u_baseCurveEnabled;
uniform sampler2D u_baseCurve;       // R32F, 1025 x 1

out vec4 outColor;

vec3 fetchSource(ivec2 p) {
  ivec2 size = textureSize(u_source, 0);
  return vec3(texelFetch(u_source, clamp(p, ivec2(0), size - 1), 0).rgb) / 65535.0;
}

// Bilinear interpolation between the four source pixels around a point given in source pixel units.
vec3 sampleSource(vec2 point) {
  vec2 p = point - 0.5;
  ivec2 i = ivec2(floor(p));
  vec2 f = p - floor(p);
  vec3 top = mix(fetchSource(i), fetchSource(i + ivec2(1, 0)), f.x);
  vec3 bottom = mix(fetchSource(i + ivec2(0, 1)), fetchSource(i + ivec2(1, 1)), f.x);
  return mix(top, bottom, f.y);
}

// DNG_RGBtoHSV: hue 0..6, saturation and value 0..1.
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

// DNG_HSVtoRGB.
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

vec3 tableEntry(sampler3D table, int s, int h, int v) {
  return texelFetch(table, ivec3(s, h, v), 0).rgb;
}

// RefBaselineHueSatMap with linear value encoding: the table is indexed by the hue, saturation and value of the
// colour and interpolated linearly on each axis, hue wrapping around.
vec3 hueSatMap(vec3 rgb, sampler3D table, ivec3 dims) {
  vec3 hsv = rgbToHsv(rgb);
  float hScaled = dims.x < 2 ? 0.0 : hsv.x * float(dims.x) / 6.0;
  float sScaled = hsv.y * float(dims.y - 1);
  int h0 = int(hScaled);
  int h1 = h0 + 1;
  if (h0 >= dims.x - 1) {
    h0 = dims.x - 1;
    h1 = 0;
  }
  int s0 = max(min(int(sScaled), dims.y - 2), 0);
  int s1 = min(s0 + 1, dims.y - 1);
  float hf = hScaled - float(h0);
  float sf = sScaled - float(s0);
  int v0 = 0;
  int v1 = 0;
  float vf = 0.0;
  if (dims.z > 1) {
    float vScaled = hsv.z * float(dims.z - 1);
    v0 = min(int(vScaled), dims.z - 2);
    v1 = v0 + 1;
    vf = vScaled - float(v0);
  }
  vec3 low = mix(
    mix(tableEntry(table, s0, h0, v0), tableEntry(table, s0, h1, v0), hf),
    mix(tableEntry(table, s0, h0, v1), tableEntry(table, s0, h1, v1), hf),
    vf);
  vec3 high = mix(
    mix(tableEntry(table, s1, h0, v0), tableEntry(table, s1, h1, v0), hf),
    mix(tableEntry(table, s1, h0, v1), tableEntry(table, s1, h1, v1), hf),
    vf);
  vec3 modify = mix(low, high, sf);
  float hue = hsv.x + modify.x * (6.0 / 360.0);
  float sat = min(hsv.y * modify.y, 1.0);
  float val = clamp(hsv.z * modify.z, 0.0, 1.0);
  return hsvToRgb(vec3(hue, sat, val));
}

// dng_tone_curve_acr3_default::Evaluate: linear interpolation in the 1025-entry table.
float baseCurve(float x) {
  float y = clamp(x, 0.0, 1.0) * 1024.0;
  int index = min(int(y), 1023);
  float fract1 = y - float(index);
  return mix(texelFetch(u_baseCurve, ivec2(index, 0), 0).r, texelFetch(u_baseCurve, ivec2(index + 1, 0), 0).r, fract1);
}

// RefBaselineRGBTone: the curve maps the largest and the smallest channel; the middle channel keeps its relative
// position between them, which preserves the hue (the SDK's seven sorted cases reduce to this one expression).
vec3 rgbTone(vec3 rgb) {
  vec3 c = clamp(rgb, 0.0, 1.0);
  float hi = max(c.r, max(c.g, c.b));
  float lo = min(c.r, min(c.g, c.b));
  float hiOut = baseCurve(hi);
  if (hi == lo) return vec3(hiOut);
  float loOut = baseCurve(lo);
  return loOut + (hiOut - loOut) * (c - lo) / (hi - lo);
}

void main() {
  // Scale first: at scale 1 it is exactly 1, so a tile and a one-piece render compute the same image position.
  vec2 point = u_view.xy + gl_FragCoord.xy * (u_view.zw / u_outSize);
  vec3 rgb = clamp(u_cameraToProPhoto * sampleSource(point), 0.0, 1.0);
  if (u_hueSatEnabled) rgb = hueSatMap(rgb, u_hueSat, u_hueSatDims);
  rgb = clamp(rgb * u_exposureGain, 0.0, 1.0);
  if (u_lookEnabled) rgb = hueSatMap(rgb, u_look, u_lookDims);
  if (u_baseCurveEnabled) rgb = rgbTone(rgb);
  outColor = vec4(rgb, 1.0);
}
