#version 300 es
// Finish pass: the post-crop vignette (an exposure falloff on linear ProPhoto by distance from the crop's centre, in the
// manner of Lightroom's "highlight priority" style), ProPhoto to sRGB with clipping and the sRGB curve, then film grain
// (seeded value noise keyed on the whole-image pixel position, strongest in the midtones). Both depend only on
// whole-image coordinates, so any view (tile) of the image matches the same area of a whole render. Each effect is
// skipped when its amount is zero. Formulas approximate Lightroom's; see finish.ts.
precision highp float;
precision highp int;

uniform sampler2D u_input;          // linear ProPhoto
uniform mat3 u_proPhotoToSrgb;
uniform vec4 u_view;                // x, y, width, height of the rendered area, in image pixels
uniform vec2 u_outSize;
uniform vec4 u_crop;                // left, top, width, height, in image pixels
uniform float u_vignetteStops;      // at full falloff
uniform vec4 u_vignetteShape;       // inner and outer radius of the falloff, superellipse exponent, blend to a circle
uniform float u_grainAmount;        // encoded deviation at full midtone weight
uniform float u_grainCell;          // in image pixels
uniform float u_grainRoughness;     // weight of the second octave
uniform uint u_seed;

out vec4 outColor;

const vec3 SRGB_LUMA = vec3(0.2126, 0.7152, 0.0722);

vec3 encodeSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

// Falloff 0 at the crop's centre to 1 towards its corners. Distances are in units of the crop's half size, so the
// shape at roundness 0 is the ellipse of the crop; the superellipse norm is rescaled so that a corner is always at
// sqrt(2), whatever the exponent.
float vignette(vec2 point) {
  vec2 halfSize = 0.5 * u_crop.zw;
  vec2 scale = mix(halfSize, vec2(length(halfSize) / sqrt(2.0)), u_vignetteShape.w);
  vec2 q = abs(point - (u_crop.xy + halfSize)) / scale;
  float n = u_vignetteShape.z;
  float r = pow(pow(q.x, n) + pow(q.y, n), 1.0 / n) * sqrt(2.0) / pow(2.0, 1.0 / n);
  return smoothstep(u_vignetteShape.x, u_vignetteShape.y, r);
}

// pcg3d (Jarzynski and Olano, "Hash Functions for GPU Rendering", 2020).
uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return v;
}

// -1..1 at a lattice point.
float lattice(vec2 cell, uint seed) {
  return float(pcg3d(uvec3(uvec2(cell), seed)).x) / 4294967295.0 * 2.0 - 1.0;
}

// Value noise: lattice values interpolated with a smoothstep weight.
float valueNoise(vec2 p, uint seed) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  float top = mix(lattice(i, seed), lattice(i + vec2(1.0, 0.0), seed), f.x);
  float bottom = mix(lattice(i + vec2(0.0, 1.0), seed), lattice(i + vec2(1.0, 1.0), seed), f.x);
  return mix(top, bottom, f.y);
}

// Grain at a point of the image: one octave at the cell size plus, with roughness, one at half the cell size, the sum
// rescaled to keep its spread.
float grain(vec2 point) {
  float n = valueNoise(point / u_grainCell, u_seed);
  if (u_grainRoughness > 0.0) {
    n += u_grainRoughness * valueNoise(point / (0.5 * u_grainCell), u_seed ^ 0x9e3779b9u);
    n /= sqrt(1.0 + u_grainRoughness * u_grainRoughness);
  }
  return n;
}

void main() {
  // Scale first: at scale 1 it is exactly 1, so a tile and a one-piece render compute the same image position.
  vec2 point = u_view.xy + gl_FragCoord.xy * (u_view.zw / u_outSize);
  vec3 linear = texelFetch(u_input, ivec2(gl_FragCoord.xy), 0).rgb;
  if (u_vignetteStops != 0.0) linear *= exp2(u_vignetteStops * vignette(point));
  vec3 srgb = encodeSrgb(clamp(u_proPhotoToSrgb * linear, 0.0, 1.0));
  if (u_grainAmount != 0.0) {
    float l = dot(srgb, SRGB_LUMA);
    srgb = clamp(srgb + u_grainAmount * 4.0 * l * (1.0 - l) * grain(point), 0.0, 1.0);
  }
  outColor = vec4(srgb, 1.0);
}
