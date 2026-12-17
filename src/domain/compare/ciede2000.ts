// Colour difference between a render and a reference image: sRGB to CIE L*a*b* (D65) and CIEDE2000.

export type Lab = [number, number, number]

/** sRGB (D65) to XYZ, rows X, Y, Z. */
const SRGB_TO_XYZ = [0.4124564, 0.3575761, 0.1804375, 0.2126729, 0.7151522, 0.072175, 0.0193339, 0.119192, 0.9503041]
/** The white point is the matrix applied to sRGB white, so that white maps exactly to L* 100, a* = b* = 0. */
const WHITE = [0, 1, 2].map((row) => SRGB_TO_XYZ[3 * row] + SRGB_TO_XYZ[3 * row + 1] + SRGB_TO_XYZ[3 * row + 2])

const decodeSrgb = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const EPSILON = 216 / 24389
const KAPPA = 24389 / 27
const labF = (t: number) => (t > EPSILON ? Math.cbrt(t) : (KAPPA * t + 16) / 116)

function linearToLab(r: number, g: number, b: number): Lab {
  const m = SRGB_TO_XYZ
  const fx = labF((m[0] * r + m[1] * g + m[2] * b) / WHITE[0])
  const fy = labF((m[3] * r + m[4] * g + m[5] * b) / WHITE[1])
  const fz = labF((m[6] * r + m[7] * g + m[8] * b) / WHITE[2])
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)]
}

/** Encoded sRGB, 0 to 1 per channel, to L*a*b* relative to D65. */
export function srgbToLab([r, g, b]: [number, number, number]): Lab {
  return linearToLab(decodeSrgb(r), decodeSrgb(g), decodeSrgb(b))
}

const DEG = Math.PI / 180
const POW25_7 = 25 ** 7

/** CIEDE2000 colour difference (kL = kC = kH = 1). */
export function ciede2000([L1, a1, b1]: Lab, [L2, a2, b2]: Lab): number {
  const cBar = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2
  const g = 0.5 * (1 - Math.sqrt(cBar ** 7 / (cBar ** 7 + POW25_7)))
  const a1p = (1 + g) * a1
  const a2p = (1 + g) * a2
  const c1p = Math.hypot(a1p, b1)
  const c2p = Math.hypot(a2p, b2)
  const hueOf = (b: number, ap: number) => (b === 0 && ap === 0 ? 0 : (Math.atan2(b, ap) / DEG + 360) % 360)
  const h1p = hueOf(b1, a1p)
  const h2p = hueOf(b2, a2p)

  const dLp = L2 - L1
  const dCp = c2p - c1p
  let dhp = 0
  if (c1p * c2p !== 0) {
    dhp = h2p - h1p
    if (dhp > 180) dhp -= 360
    else if (dhp < -180) dhp += 360
  }
  const dHp = 2 * Math.sqrt(c1p * c2p) * Math.sin((dhp / 2) * DEG)

  const lBarP = (L1 + L2) / 2
  const cBarP = (c1p + c2p) / 2
  let hBarP: number
  if (c1p * c2p === 0) hBarP = h1p + h2p
  else if (Math.abs(h1p - h2p) <= 180) hBarP = (h1p + h2p) / 2
  else if (h1p + h2p < 360) hBarP = (h1p + h2p + 360) / 2
  else hBarP = (h1p + h2p - 360) / 2

  const t =
    1 -
    0.17 * Math.cos((hBarP - 30) * DEG) +
    0.24 * Math.cos(2 * hBarP * DEG) +
    0.32 * Math.cos((3 * hBarP + 6) * DEG) -
    0.2 * Math.cos((4 * hBarP - 63) * DEG)
  const dTheta = 30 * Math.exp(-(((hBarP - 275) / 25) ** 2))
  const rC = 2 * Math.sqrt(cBarP ** 7 / (cBarP ** 7 + POW25_7))
  const sL = 1 + (0.015 * (lBarP - 50) ** 2) / Math.sqrt(20 + (lBarP - 50) ** 2)
  const sC = 1 + 0.045 * cBarP
  const sH = 1 + 0.015 * cBarP * t
  const rT = -Math.sin(2 * dTheta * DEG) * rC
  const l = dLp / sL
  const c = dCp / sC
  const h = dHp / sH
  return Math.sqrt(l * l + c * c + h * h + rT * c * h)
}

export interface ImageDifference {
  /** CIEDE2000 per pixel, rows top to bottom. */
  deltaE: Float32Array
  mean: number
  /** 95th percentile (nearest rank). */
  p95: number
  /** Mean L* of each image. */
  meanLightness: { render: number; reference: number }
  /** L* per pixel of each image, rows top to bottom. */
  lightness: { render: Float32Array; reference: Float32Array }
}

const LINEAR_OF_BYTE = Float64Array.from({ length: 256 }, (_, i) => decodeSrgb(i / 255))

/** Compares two RGBA images (sRGB encoded, 8 bits per channel, alpha ignored) of the same size pixel by pixel. */
export function compareImages(render: Uint8Array, reference: Uint8Array, width: number, height: number): ImageDifference {
  const pixels = width * height
  if (render.length !== pixels * 4 || reference.length !== pixels * 4) {
    throw new Error(`images of ${render.length / 4} and ${reference.length / 4} pixels, expected ${width}x${height}`)
  }
  const deltaE = new Float32Array(pixels)
  const renderL = new Float32Array(pixels)
  const referenceL = new Float32Array(pixels)
  let sum = 0
  let lightRender = 0
  let lightReference = 0
  for (let p = 0, i = 0; p < pixels; p++, i += 4) {
    const a = linearToLab(LINEAR_OF_BYTE[render[i]], LINEAR_OF_BYTE[render[i + 1]], LINEAR_OF_BYTE[render[i + 2]])
    const b = linearToLab(LINEAR_OF_BYTE[reference[i]], LINEAR_OF_BYTE[reference[i + 1]], LINEAR_OF_BYTE[reference[i + 2]])
    const d = ciede2000(a, b)
    deltaE[p] = d
    renderL[p] = a[0]
    referenceL[p] = b[0]
    sum += d
    lightRender += a[0]
    lightReference += b[0]
  }
  const sorted = deltaE.slice().sort()
  return {
    deltaE,
    mean: sum / pixels,
    p95: sorted[Math.max(0, Math.ceil(0.95 * pixels) - 1)],
    meanLightness: { render: lightRender / pixels, reference: lightReference / pixels },
    lightness: { render: renderL, reference: referenceL },
  }
}
