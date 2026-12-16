#version 300 es
// One direction of a separable Gaussian blur, building the blurred luminance maps that the local controls read. The
// input is sampled with linear filtering at the output's pixel centres, one output pixel per tap, so the pass may also
// shrink its input. With u_luma the input is linear ProPhoto RGB and each tap is first turned into the luminance of the
// colour encoded with the sRGB curve, the value adjust.frag.glsl compares against the maps.
precision highp float;

uniform sampler2D u_input;
uniform bool u_luma;
uniform vec2 u_outSize;
uniform vec2 u_step;     // texture coordinates between two taps
uniform float u_sigma;   // in taps
uniform int u_radius;    // taps on each side

out vec4 outColor;

const vec3 LUMA = vec3(0.288, 0.7119, 0.0001); // ProPhoto Y; PROPHOTO_LUMA in adjust.ts

vec3 encodeSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

float value(vec2 uv) {
  vec4 s = texture(u_input, uv);
  return u_luma ? dot(encodeSrgb(clamp(s.rgb, 0.0, 1.0)), LUMA) : s.r;
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_outSize;
  float sum = value(uv);
  float weights = 1.0;
  for (int k = 1; k <= u_radius; k++) {
    float w = exp(-0.5 * float(k * k) / (u_sigma * u_sigma));
    sum += w * (value(uv + float(k) * u_step) + value(uv - float(k) * u_step));
    weights += 2.0 * w;
  }
  outColor = vec4(sum / weights, 0.0, 0.0, 1.0);
}
