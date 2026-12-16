// Browser test harness: tests/gpu drive the engine through window.__harness in a real Chromium page.

import { cameraTransform, type CameraTransform } from '../domain/dcp/cameraTransform'
import { parseDcp, type DcpProfile } from '../domain/dcp/parseDcp'
import type { RgbTable } from '../domain/crs/rgbTable'
import type { LookSettings } from '../domain/look/look'
import { layerFromSettings, type LayerParams, type RenderRecipe } from '../domain/recipe/layer'
import { decodeRaw } from '../engine/decode/decoder'
import { baseCurve } from '../engine/baseCurve'
import { createRenderer, PROPHOTO_TO_SRGB, type Renderer } from '../engine/gl/renderer'
import { EXPOSURE_STOPS_PER_UNIT } from '../engine/tuning'

export interface DecodeSummary {
  width: number
  height: number
  crop: { left: number; top: number; width: number; height: number }
  neutral: [number, number, number]
  model: string
  /** Mean of each channel over the whole image, 0 to 1. */
  mean: [number, number, number]
}

/** A CameraTransform written as plain JSON (tables as number arrays), for synthetic profiles built by the tests. */
export interface SyntheticCamera {
  cameraToProPhoto: number[]
  hueSatDims: [number, number, number]
  hueSat: number[]
  lookTableDims?: [number, number, number]
  lookTable?: number[]
  baselineExposureOffset: number
}

/**
 * A settings layer written as plain JSON: built from settings (missing parts empty) with layerFromSettings, then the
 * given LayerParams fields replace its own (objects merged one level deep; curveLut and hsl as number arrays).
 */
export type LayerSpec = { settings?: Partial<LookSettings> } & Partial<
  Omit<LayerParams, 'curveLut' | 'hsl' | 'grade' | 'calibration' | 'grain' | 'vignette'> & {
    curveLut: number[]
    hsl: number[]
    grade: Partial<LayerParams['grade']>
    calibration: Partial<LayerParams['calibration']>
    grain: Partial<LayerParams['grain']>
    vignette: Partial<LayerParams['vignette']>
  }
>

/** An RGB table written as plain JSON (samples as a number array), with the amount to apply it at. */
export interface TableSpec {
  table: Omit<RgbTable, 'samples'> & { samples: number[] }
  amount: number
}

export interface PatchSpec {
  /** 'identity': no camera profile; a synthetic profile; otherwise the profile served at /camera-profile.dcp. */
  camera?: 'identity' | SyntheticCamera
  /** Shorthand for one more layer holding only this exposure. */
  exposure?: number
  /** Default true. */
  baseCurve?: boolean
  layers?: LayerSpec[]
  table?: TableSpec
  /** Default 'afterLayers'. */
  tablePosition?: RenderRecipe['tablePosition']
  /** Linear camera RGB (white balance applied), 0 to 1, rendered as a one-row image. */
  pixels: number[][]
}

/** A whole synthetic image rendered through layers; see renderImage. */
export interface ImageSpec {
  width: number
  height: number
  /** Linear camera RGB, 3 little-endian uint16 values per pixel (65535 = clip), base64. */
  data: string
  crop?: { left: number; top: number; width: number; height: number }
  camera?: 'identity'
  /** Default true. */
  baseCurve?: boolean
  layers?: LayerSpec[]
  /** Grain seed, default 1. */
  seed?: number
  /** Areas to render, in image pixels, each at its own size. */
  views: { x: number; y: number; width: number; height: number }[]
}

export interface SampleOptions {
  camera?: 'identity'
  exposure?: number
  baseCurve?: boolean
}

/** Camera neutral of DSC01985 (Lightroom "As Shot" 3000 K), used for synthetic patches with the real profile. */
const PATCH_NEUTRAL: [number, number, number] = [0.5438, 1, 0.3716]

let dcp: Promise<DcpProfile> | null = null

/** The camera profile at /camera-profile.dcp, which the test server serves from dcpPath. */
function loadDcp(): Promise<DcpProfile> {
  dcp ??= fetch('/camera-profile.dcp').then(async (response) => {
    if (!response.ok) throw new Error(`camera profile: HTTP ${response.status}`)
    return parseDcp(await response.arrayBuffer())
  })
  dcp.catch(() => (dcp = null)) // a failed fetch is retried on the next call
  return dcp
}

async function cameraFor(
  kind: 'identity' | SyntheticCamera | undefined,
  neutral: [number, number, number],
): Promise<CameraTransform | null> {
  if (kind === 'identity') return null
  if (kind) {
    return {
      ...kind,
      temperature: 5000,
      tint: 0,
      hueSat: Float32Array.from(kind.hueSat),
      lookTable: kind.lookTable ? Float32Array.from(kind.lookTable) : undefined,
    }
  }
  return cameraTransform(await loadDcp(), neutral)
}

function layerOf({ settings, curveLut, hsl, grade, calibration, grain, vignette, ...plain }: LayerSpec): LayerParams {
  const layer = layerFromSettings({ values: {}, flags: {}, curves: {}, ...settings })
  return {
    ...layer,
    ...plain,
    curveLut: curveLut ? Float32Array.from(curveLut) : layer.curveLut,
    hsl: hsl ? Float32Array.from(hsl) : layer.hsl,
    grade: { ...layer.grade, ...grade },
    calibration: { ...layer.calibration, ...calibration },
    grain: { ...layer.grain, ...grain },
    vignette: { ...layer.vignette, ...vignette },
  }
}

function recipeOf(spec: {
  exposure?: number
  baseCurve?: boolean
  layers?: LayerSpec[]
  table?: TableSpec
  tablePosition?: RenderRecipe['tablePosition']
  seed?: number
}): RenderRecipe {
  const layers = (spec.layers ?? []).map(layerOf)
  if (spec.exposure) layers.push(layerOf({ exposure: spec.exposure }))
  const table = spec.table ? { table: { ...spec.table.table, samples: Uint16Array.from(spec.table.table.samples) }, amount: spec.table.amount } : null
  return {
    layers,
    table,
    tablePosition: spec.tablePosition ?? 'afterLayers',
    seed: spec.seed ?? 1,
    baseCurveEnabled: spec.baseCurve ?? true,
  }
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64)
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0))
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

function patchImage(pixels: number[][]) {
  const data = Uint16Array.from(pixels.flat(), (v) => Math.round(Math.min(1, Math.max(0, v)) * 65535))
  return { width: pixels.length, height: 1, data }
}

function triples(rgba: Uint8Array): number[][] {
  const out: number[][] = []
  for (let i = 0; i < rgba.length; i += 4) out.push([rgba[i], rgba[i + 1], rgba[i + 2]])
  return out
}

let patchRenderer: Renderer | null = null

async function toPngBase64(rgba: Uint8Array, width: number, height: number): Promise<string> {
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('no 2D canvas')
  context.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer), width, height), 0, 0)
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  return toBase64(new Uint8Array(await blob.arrayBuffer()))
}

const harness = {
  /** Values the tests' CPU reference needs: the output matrix (row-major) and the exposure tuning constant. */
  constants(): { proPhotoToSrgb: number[]; exposureStopsPerUnit: number } {
    return { proPhotoToSrgb: [...PROPHOTO_TO_SRGB], exposureStopsPerUnit: EXPOSURE_STOPS_PER_UNIT }
  },

  /** The base tone curve evaluated on the CPU. */
  baseCurve(x: number): number {
    return baseCurve(x)
  },

  /** Renders a one-row synthetic image and returns its sRGB 0..255 triples. */
  async renderPatch(spec: PatchSpec): Promise<number[][]> {
    patchRenderer ??= createRenderer(document.createElement('canvas'))
    patchRenderer.setImage(patchImage(spec.pixels))
    patchRenderer.setCamera(await cameraFor(spec.camera, PATCH_NEUTRAL))
    patchRenderer.setRecipe(recipeOf(spec))
    patchRenderer.render()
    return triples(patchRenderer.readPixels())
  },

  /** Renders a whole synthetic image once per view (each at its own size); RGBA of each view, base64. */
  async renderImage(spec: ImageSpec): Promise<string[]> {
    const bytes = fromBase64(spec.data)
    const data = new Uint16Array(bytes.buffer, 0, bytes.length / 2)
    const renderer = createRenderer(document.createElement('canvas'))
    try {
      renderer.setImage({ width: spec.width, height: spec.height, data, crop: spec.crop })
      renderer.setCamera(await cameraFor(spec.camera, PATCH_NEUTRAL))
      renderer.setRecipe(recipeOf(spec))
      return spec.views.map((v) => {
        renderer.render({ ...v, outWidth: v.width, outHeight: v.height })
        return toBase64(renderer.readPixels())
      })
    } finally {
      renderer.destroy()
    }
  },

  /** Decodes /samples/<name> at half size and renders the camera's framing; png is base64. */
  async renderSample(name: string, options: SampleOptions = {}): Promise<{ width: number; height: number; png: string; mean: number[] }> {
    const response = await fetch(`/samples/${encodeURIComponent(name)}`)
    if (!response.ok) throw new Error(`sample ${name}: HTTP ${response.status}`)
    const image = await decodeRaw(await response.arrayBuffer(), { half: true })
    const renderer = createRenderer(document.createElement('canvas'))
    try {
      renderer.setImage(image)
      renderer.setCamera(await cameraFor(options.camera, image.neutral))
      renderer.setRecipe(recipeOf(options))
      const { left, top, width, height } = image.crop
      renderer.render({ x: left, y: top, width, height, outWidth: width, outHeight: height })
      const rgba = renderer.readPixels()
      const sum = [0, 0, 0]
      for (let i = 0; i < rgba.length; i += 4) for (let c = 0; c < 3; c++) sum[c] += rgba[i + c]
      return { width, height, png: await toPngBase64(rgba, width, height), mean: sum.map((s) => s / (width * height)) }
    } finally {
      renderer.destroy()
    }
  },

  /** Name of the error createRenderer throws on a canvas without WebGL2. */
  rendererUnavailable(): string {
    const canvas = document.createElement('canvas')
    canvas.getContext = (() => null) as typeof canvas.getContext
    try {
      createRenderer(canvas)
      return 'no error'
    } catch (e) {
      return e instanceof Error ? e.name : String(e)
    }
  },

  /** Renders a patch, loses and restores the WebGL context, renders again; restored: the callback fired. */
  async contextRoundTrip(spec: PatchSpec): Promise<{ before: number[][]; restored: boolean; after: number[][] }> {
    const canvas = document.createElement('canvas')
    const renderer = createRenderer(canvas)
    try {
      renderer.setImage(patchImage(spec.pixels))
      renderer.setCamera(await cameraFor(spec.camera, PATCH_NEUTRAL))
      renderer.setRecipe(recipeOf(spec))
      renderer.render()
      const before = triples(renderer.readPixels())

      const lose = canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')
      if (!lose) throw new Error('WEBGL_lose_context is not available')
      const restored = new Promise<boolean>((resolve) => {
        renderer.onContextRestored(() => resolve(true))
        setTimeout(() => resolve(false), 10000)
      })
      const lost = new Promise((resolve) => canvas.addEventListener('webglcontextlost', resolve, { once: true }))
      lose.loseContext()
      await lost
      // Restoring is allowed only once the lost event has been fully dispatched.
      await new Promise((resolve) => setTimeout(resolve, 0))
      lose.restoreContext()
      const didRestore = await restored

      renderer.render()
      return { before, restored: didRestore, after: triples(renderer.readPixels()) }
    } finally {
      renderer.destroy()
    }
  },


  /** Decodes /samples/<name>, which the test server serves from samplesDir. */
  async decodeSample(name: string, half: boolean): Promise<DecodeSummary> {
    const response = await fetch(`/samples/${encodeURIComponent(name)}`)
    if (!response.ok) throw new Error(`sample ${name}: HTTP ${response.status}`)
    const image = await decodeRaw(await response.arrayBuffer(), { half })
    const sum = [0, 0, 0]
    const { data } = image
    for (let i = 0; i < data.length; i += 3) {
      sum[0] += data[i]
      sum[1] += data[i + 1]
      sum[2] += data[i + 2]
    }
    const pixels = image.width * image.height
    return {
      width: image.width,
      height: image.height,
      crop: image.crop,
      neutral: image.neutral,
      model: image.model,
      mean: [sum[0] / pixels / 65535, sum[1] / pixels / 65535, sum[2] / pixels / 65535],
    }
  },
}

declare global {
  interface Window {
    __harness: typeof harness
  }
}

window.__harness = harness
