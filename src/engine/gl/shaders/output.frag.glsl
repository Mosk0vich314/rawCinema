#version 300 es
// Output pass: linear ProPhoto to linear sRGB, clipped to 0..1, then the sRGB transfer curve.
precision highp float;

uniform sampler2D u_input;
uniform mat3 u_proPhotoToSrgb;

out vec4 outColor;

vec3 encodeSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}

void main() {
  vec3 linear = clamp(u_proPhotoToSrgb * texelFetch(u_input, ivec2(gl_FragCoord.xy), 0).rgb, 0.0, 1.0);
  outColor = vec4(encodeSrgb(linear), 1.0);
}
