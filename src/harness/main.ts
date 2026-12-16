// Browser test harness: tests/gpu drive the engine through window.__harness in a real Chromium page.

import type { StoredProfile } from '../data/db'
import { compareImages } from '../domain/compare/ciede2000'
import { parseCrsXmp } from '../domain/crs/parseXmp'
import { cameraTransform, type CameraTransform } from '../domain/dcp/cameraTransform'
import { parseDcp, type DcpProfile } from '../domain/dcp/parseDcp'
import type { RgbTable } from '../domain/crs/rgbTable'
import { lookFromPreset, type Look, type LookSettings } from '../domain/look/look'
import { buildRecipe, defaultRecipeOptions, type RecipeOptions } from '../domain/recipe/buildRecipe'
import { layerFromSettings, type LayerParams, type RenderRecipe } from '../domain/recipe/layer'
import { decodeRaw } from '../engine/decode/decoder'
import { baseCurve } from '../engine/baseCurve'
import { createRenderer, PROPHOTO_TO_SRGB, type Renderer } from '../engine/gl/renderer'
import * as tuning from '../engine/tuning'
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

/** A Lightroom reference export to compare with (tools/compare/run.mjs). */
export interface CompareSpec {
  /** The ARW and the reference JPEG, both served from /samples/. */
  raw: string
  reference: string
  /** Text of the look's settings file and of its film profile's; preset null: an unedited reference. */
  preset: string | null
  profile: string | null
  /** The reference's XMP packet and the standalone packet of its film profile's parameters (readExportSettings.mjs). */
  exportPacket: string
  exportProfilePacket: string | null
  /** Missing fields take defaultRecipeOptions. */
  options?: Partial<RecipeOptions>
  /** Stops added to the camera profile's baseline exposure offset. */
  extraExposure?: number
  /** Long edge of the compared images; both are box-downscaled to it by a whole factor. */
  longEdge: number
}

export interface SettingsCheck {
  options: RecipeOptions
  look: Pick<Look, 'id' | 'title' | 'profileUuid' | 'profileName' | 'profileAmount'> | null
  profile: { uuid: string; name: string; tableId: string | null } | null
  profileMissing: boolean
  tableUnsupported: boolean
  /** Where the settings files differ from what the export says was applied, as renderer parameters. */
  mismatches: string[]
}

export interface CompareResult extends SettingsCheck {
  width: number
  height: number
  renderSize: [number, number]
  referenceSize: [number, number]
  mean: number
  p95: number
  meanLightness: { render: number; reference: number }
  /** Render, reference and CIEDE2000 map (0 black to DELTA_E_MAP_FULL white) side by side, base64. */
  png: string
}

/** CIEDE2000 shown as white in the difference map of the comparison PNG. */
const DELTA_E_MAP_FULL = 20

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

const settingsOf = (packet: string): LookSettings => {
  const f = parseCrsXmp(packet)
  return { values: f.values, flags: f.flags, curves: f.curves }
}

/** Every renderer parameter that differs between two layers (numbers to 1e-5), described for a report. */
function layerDifferences(path: string, a: unknown, b: unknown, out: string[]): void {
  if (a instanceof Float32Array && b instanceof Float32Array) {
    let count = 0
    let largest = 0
    a.forEach((v, i) => {
      const d = Math.abs(v - b[i])
      if (d > 1e-5) count++
      largest = Math.max(largest, d)
    })
    if (count > 0) out.push(`${path}: ${count} of ${a.length} entries differ (largest ${largest.toFixed(4)})`)
  } else if (typeof a === 'number' && typeof b === 'number') {
    if (Math.abs(a - b) > 1e-5) out.push(`${path}: ${a} from the settings files, ${b} in the export`)
  } else if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    for (const k of keys) layerDifferences(`${path}.${k}`, (a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], out)
  } else if (a !== b) {
    out.push(`${path}: ${String(a)} from the settings files, ${String(b)} in the export`)
  }
}

/** The look and film profile of a comparison, and how their settings differ from those the export lists. */
function lookOfSpec(spec: CompareSpec): { look: Look | null; profile: StoredProfile | null; tableId: string | null; mismatches: string[] } {
  const mismatches: string[] = []
  const look = spec.preset === null ? null : lookFromPreset(parseCrsXmp(spec.preset), new Date().toISOString())
  let profile: StoredProfile | null = null
  let tableId: string | null = null
  if (spec.profile !== null) {
    const f = parseCrsXmp(spec.profile)
    profile = { uuid: f.uuid, name: f.name, group: f.group, settings: { values: f.values, flags: f.flags, curves: f.curves }, tableEncoded: f.table?.encoded ?? null }
    tableId = f.table?.id ?? null
  }
  const empty: LookSettings = { values: {}, flags: {}, curves: {} }
  layerDifferences('look', layerFromSettings(look?.settings ?? empty), layerFromSettings(settingsOf(spec.exportPacket)), mismatches)
  if (profile && spec.exportProfilePacket) {
    layerDifferences('profile', layerFromSettings(profile.settings), layerFromSettings(settingsOf(spec.exportProfilePacket)), mismatches)
  } else if (profile || spec.exportProfilePacket) {
    mismatches.push(`film profile: ${profile ? 'given' : 'none'} in the settings files, ${spec.exportProfilePacket ? 'one' : 'none'} in the export`)
  }
  return { look, profile, tableId, mismatches }
}

function checkOf(spec: CompareSpec): SettingsCheck & { built: ReturnType<typeof buildRecipe> } {
  const options: RecipeOptions = { ...defaultRecipeOptions, ...spec.options }
  const { look, profile, tableId, mismatches } = lookOfSpec(spec)
  const built = buildRecipe(look, profile, options)
  return {
    options,
    look: look && { id: look.id, title: look.title, profileUuid: look.profileUuid, profileName: look.profileName, profileAmount: look.profileAmount },
    profile: profile && { uuid: profile.uuid, name: profile.name, tableId },
    profileMissing: built.profileMissing,
    tableUnsupported: built.tableUnsupported,
    mismatches,
    built,
  }
}

/** Averages each factor x factor block of an RGBA image (alpha set to 255). */
function boxDownscale(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, factor: number): Uint8Array {
  const w = width / factor
  const h = height / factor
  if (!Number.isInteger(w) || !Number.isInteger(h)) throw new Error(`${width}x${height} does not divide by ${factor}`)
  const out = new Uint8Array(w * h * 4)
  const n = factor * factor
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4
      for (let c = 0; c < 3; c++) {
        let sum = 0
        for (let dy = 0; dy < factor; dy++) {
          const row = ((y * factor + dy) * width + x * factor) * 4 + c
          for (let dx = 0; dx < factor; dx++) sum += rgba[row + dx * 4]
        }
        out[o + c] = Math.round(sum / n)
      }
      out[o + 3] = 255
    }
  return out
}

/** The downscale factor that brings width x height to the long edge, which must be a whole number. */
function factorFor(width: number, height: number, longEdge: number, what: string): number {
  const factor = Math.max(width, height) / longEdge
  if (!Number.isInteger(factor)) throw new Error(`${what} is ${width}x${height}: no whole downscale factor to a long edge of ${longEdge}`)
  return factor
}

async function fetchSample(name: string): Promise<Response> {
  const response = await fetch(`/samples/${encodeURIComponent(name)}`)
  if (!response.ok) throw new Error(`sample ${name}: HTTP ${response.status}`)
  return response
}

/** A JPEG's sRGB values as they are in the file (no colour management), orientation applied. */
async function readJpeg(name: string): Promise<{ width: number; height: number; rgba: Uint8ClampedArray }> {
  const bitmap = await createImageBitmap(await (await fetchSample(name)).blob(), { colorSpaceConversion: 'none', imageOrientation: 'from-image' })
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const context = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })
  if (!context) throw new Error('no 2D canvas')
  context.drawImage(bitmap, 0, 0)
  bitmap.close()
  return { width: canvas.width, height: canvas.height, rgba: context.getImageData(0, 0, canvas.width, canvas.height).data }
}

const harness = {
  /** The tuning constants in effect (tools/compare/run.mjs may override them through Vite). */
  tuning(): Record<string, number> {
    return Object.fromEntries(Object.entries(tuning).filter(([, v]) => typeof v === 'number')) as Record<string, number>
  },

  /** Reads the look and film profile of a comparison and checks them against the export, without rendering. */
  checkSettings(spec: CompareSpec): SettingsCheck {
    const { built: _built, ...check } = checkOf(spec)
    return check
  },

  /**
   * Renders the ARW at half size through the look (grain off) in the camera's framing and compares it with the
   * reference, both box-downscaled to spec.longEdge.
   */
  async compareSample(spec: CompareSpec): Promise<CompareResult> {
    const { built, ...check } = checkOf(spec)
    for (const layer of built.recipe.layers) layer.grain = { ...layer.grain, amount: 0 }

    const image = await decodeRaw(await (await fetchSample(spec.raw)).arrayBuffer(), { half: true })
    const renderer = createRenderer(document.createElement('canvas'))
    let rendered: Uint8Array
    const { left, top, width, height } = image.crop
    try {
      renderer.setImage(image)
      const camera = await cameraFor(undefined, image.neutral)
      renderer.setCamera(camera && { ...camera, baselineExposureOffset: camera.baselineExposureOffset + (spec.extraExposure ?? 0) })
      renderer.setRecipe(built.recipe)
      renderer.render({ x: left, y: top, width, height, outWidth: width, outHeight: height })
      rendered = renderer.readPixels()
    } finally {
      renderer.destroy()
    }
    const render = boxDownscale(rendered, width, height, factorFor(width, height, spec.longEdge, 'the render'))

    const reference = await readJpeg(spec.reference)
    const referenceSmall = boxDownscale(reference.rgba, reference.width, reference.height, factorFor(reference.width, reference.height, spec.longEdge, 'the reference'))
    const outWidth = (width * spec.longEdge) / Math.max(width, height)
    const outHeight = (height * spec.longEdge) / Math.max(width, height)
    if (referenceSmall.length !== render.length) {
      throw new Error(`the reference (${reference.width}x${reference.height}) and the render (${width}x${height}) differ in shape`)
    }
    const difference = compareImages(render, referenceSmall, outWidth, outHeight)

    const side = new Uint8Array(outWidth * 3 * outHeight * 4)
    for (let y = 0; y < outHeight; y++)
      for (let x = 0; x < outWidth; x++) {
        const i = (y * outWidth + x) * 4
        const row = y * outWidth * 3
        side.set(render.subarray(i, i + 4), (row + x) * 4)
        side.set(referenceSmall.subarray(i, i + 4), (row + outWidth + x) * 4)
        const v = Math.round(Math.min(1, difference.deltaE[y * outWidth + x] / DELTA_E_MAP_FULL) * 255)
        side.set([v, v, v, 255], (row + 2 * outWidth + x) * 4)
      }

    return {
      ...check,
      width: outWidth,
      height: outHeight,
      renderSize: [width, height],
      referenceSize: [reference.width, reference.height],
      mean: difference.mean,
      p95: difference.p95,
      meanLightness: difference.meanLightness,
      png: await toPngBase64(side, outWidth * 3, outHeight),
    }
  },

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
