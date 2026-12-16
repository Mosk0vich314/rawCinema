#version 300 es
// Table pass: a film profile's RGB table on linear ProPhoto read from the previous pass, as Adobe DNG SDK 1.7.1 applies
// it without overrange support (RefRGBtoRGBTable3D in dng_reference.cpp): into the table's primaries with clipping (the
// excess kept when the gamut is extended), its gamma encoding, tetrahedral interpolation of the nodes, the amount as
// in + amount * (table - in) clipped to 0..1, then the gamma decoding, the excess and the primaries back. See table.ts.
precision highp float;
precision highp int;
precision highp usampler3D;

uniform sampler2D u_input;          // linear ProPhoto
uniform usampler3D u_table;         // RGB16UI nodes; x blue, y green, z red
uniform int u_divisions;
uniform float u_amount;
uniform bool u_matrixEnabled;
uniform mat3 u_encodeMatrix;        // linear ProPhoto to the table's linear primaries
uniform mat3 u_decodeMatrix;
uniform bool u_extendGamut;
uniform bool u_gammaEnabled;
uniform sampler2D u_gamma;          // R32F, 2 rows: encoding, decoding; entries at i / (width - 1)

out vec4 outColor;

float gammaLookup(int row, float x) {
  int last = textureSize(u_gamma, 0).x - 1;
  float p = clamp(x, 0.0, 1.0) * float(last);
  int i = min(int(p), last - 1);
  return mix(texelFetch(u_gamma, ivec2(i, row), 0).r, texelFetch(u_gamma, ivec2(i + 1, row), 0).r, p - float(i));
}

vec3 gamma(int row, vec3 c) {
  return vec3(gammaLookup(row, c.r), gammaLookup(row, c.g), gammaLookup(row, c.b));
}

// The node at red, green and blue indices, 0..1.
vec3 node(ivec3 rgb) {
  return vec3(texelFetch(u_table, rgb.bgr, 0).rgb) / 65535.0;
}

// Tetrahedral interpolation: the cube around c is split into six tetrahedra along its grey diagonal, chosen by the order
// of the fractional positions, exactly as the SDK does.
vec3 lookup(vec3 c) {
  vec3 scaled = c * float(u_divisions - 1);
  ivec3 i = min(ivec3(scaled), ivec3(u_divisions - 2));
  vec3 f = scaled - vec3(i);
  ivec3 o1;
  ivec3 o2;
  vec3 w;
  if (f.g >= f.r) {
    if (f.b >= f.g) {
      o1 = ivec3(0, 0, 1); o2 = ivec3(0, 1, 1); w = f.bgr;
    } else if (f.b >= f.r) {
      o1 = ivec3(0, 1, 0); o2 = ivec3(0, 1, 1); w = f.gbr;
    } else {
      o1 = ivec3(0, 1, 0); o2 = ivec3(1, 1, 0); w = f.grb;
    }
  } else {
    if (f.b >= f.r) {
      o1 = ivec3(0, 0, 1); o2 = ivec3(1, 0, 1); w = f.brg;
    } else if (f.b >= f.g) {
      o1 = ivec3(1, 0, 0); o2 = ivec3(1, 0, 1); w = f.rbg;
    } else {
      o1 = ivec3(1, 0, 0); o2 = ivec3(1, 1, 0); w = f.rgb;
    }
  }
  return (1.0 - w.x) * node(i) + (w.x - w.y) * node(i + o1) + (w.y - w.z) * node(i + o2) + w.z * node(i + 1);
}

void main() {
  vec3 c = clamp(texelFetch(u_input, ivec2(gl_FragCoord.xy), 0).rgb, 0.0, 1.0);
  vec3 excess = vec3(0.0);
  if (u_matrixEnabled) {
    vec3 m = u_encodeMatrix * c;
    c = clamp(m, 0.0, 1.0);
    if (u_extendGamut) excess = m - c;
  }
  if (u_gammaEnabled) c = gamma(0, c);
  c = clamp(c + u_amount * (lookup(c) - c), 0.0, 1.0);
  if (u_gammaEnabled) c = gamma(1, c);
  if (u_matrixEnabled) c = clamp(u_decodeMatrix * (c + excess), 0.0, 1.0);
  outColor = vec4(c, 1.0);
}
