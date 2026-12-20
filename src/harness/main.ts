// Browser test harness: tests/gpu drive the engine through window.__harness in a real Chromium page.

import type { StoredProfile } from '../data/db'
import { ABLATION_GROUPS, ablateRecipe, NO_ABLATION, type Ablation } from '../domain/compare/ablation'
import type { Breakdown } from '../domain/compare/breakdown'
import { compareImages } from '../domain/compare/ciede2000'
import { layerDifferences } from '../domain/compare/layerDifferences'
import { boxDownscale, factorFor, measureImages, type RgbaImage } from '../domain/compare/measure'
import { parseCrsXmp } from '../domain/crs/parseXmp'
import { cameraTransform, neutralOfWhiteBalance, whiteBalanceTransform, type CameraTransform } from '../domain/dcp/cameraTransform'
import { buildDcp, profileTags } from '../domain/dcp/dcp.testutil'
import { parseDcp, type DcpProfile } from '../domain/dcp/parseDcp'
import type { RgbTable } from '../domain/crs/rgbTable'
import { lookFromPreset, type Look, type LookSettings } from '../domain/look/look'
import { buildRecipe, defaultRecipeOptions, type RecipeOptions } from '../domain/recipe/buildRecipe'
import { layerFromSettings, type LayerParams, type RenderRecipe } from '../domain/recipe/layer'
import LibRaw from 'libraw-wasm'
import { decodeRaw } from '../engine/decode/decoder'
import { decodePhoto, type PhotoSource } from '../engine/decode/decodePhoto'
import { developedCamera, type DevelopedSpace } from '../domain/photo/developed'
import type { FrameChoice } from '../domain/frame/frame'
import { DISPLAY_P3_TO_PCS } from '../engine/gl/colorSpace'
import { baseCurve } from '../engine/baseCurve'
import { areaResample, frameSize, reduceFraming, reduceImage } from '../engine/thumb/reduce'
import { createStripRenderer, type StripTimings } from '../engine/thumb/stripRenderer'
import { EXPORT_TILE, exportJpeg } from '../engine/export/exportJpeg'
import { createRenderer, PROPHOTO_TO_SRGB, type Renderer } from '../engine/gl/renderer'
import { libRawCameraTransform } from '../engine/gl/libRawCamera'
import { usesLocalMaps } from '../engine/gl/adjust'
import * as tuning from '../engine/tuning'
import { EXPOSURE_STOPS_PER_UNIT } from '../engine/tuning'

export interface DecodeSummary {
  width: number
  height: number
  crop: { left: number; top: number; width: number; height: number }
  neutral: [number, number, number]
  model: string
  rgbCam: number[] | null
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
  developed?: boolean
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

/** The recipe's list of tables, in drawing order; after defaults to the number of layers. */
export type TableListSpec = (TableSpec & { after?: number })[]

export interface PatchSpec {
  /**
   * 'identity': no camera profile; a synthetic profile; rgbCam: LibRaw's matrix alone (the fallback without a
   * profile); otherwise the profile served at /camera-profile.dcp.
   */
  camera?: 'identity' | SyntheticCamera | { rgbCam: number[] }
  /** Shorthand for one more layer holding only this exposure. */
  exposure?: number
  /** Default true. */
  baseCurve?: boolean
  layers?: LayerSpec[]
  /** Shorthand for tables holding this one table, placed by tablePosition; not together with tables. */
  table?: TableSpec
  /** Default 'afterLayers'. */
  tablePosition?: RecipeOptions['tablePosition']
  tables?: TableListSpec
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

/** The result of exportCompare. */
export interface ExportComparison {
  /** Size of the exported JPEG. */
  width: number
  height: number
  /** CIEDE2000 between the JPEG and the half-size preview of the camera's framing, both box-downscaled to longEdge. */
  mean: number
  p95: number
  /** Size of the JPEG of a second export of the same file in the same page. */
  again: [number, number]
  bytes: number
  /** Time of the first export. */
  ms: number
  /** With a look: mean CIEDE2000 between the preview with the look and without it, at the compared size. */
  lookEffect?: number
  /** The export against a one-piece render of the full-size decode encoded the same way (exportCompare's single). */
  single?: { identical: boolean; maxDiff: number; differing: number; mean: number; p95: number }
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
  /** Text of the look's settings file and of its film profile's; preset null: an unedited or calibration reference. */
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
  /**
   * A calibration reference (preset null): these crs settings as the look's own layer, with the film profile (if
   * any) at profileAmount.
   */
  calibration?: { values: Record<string, number>; curves?: LookSettings['curves']; profileAmount: number } | null
  /** Groups of controls set back to neutral, and the table left out, for this render only (an ablation). */
  drop?: Ablation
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
  breakdown: Breakdown
  /** Render, reference and CIEDE2000 map (0 black to DELTA_E_MAP_FULL white) side by side, base64. */
  png: string
}

/** A synthetic render and reference measured as compareSample measures a real pair (tests/gpu/compare.test.mjs). */
export interface SyntheticMeasureSpec {
  /** RGBA, base64. */
  render: string
  renderWidth: number
  renderHeight: number
  /** RGBA, base64; it is encoded as a PNG and read back the way a reference JPEG is read. */
  reference: string
  referenceWidth: number
  referenceHeight: number
  longEdge: number
}

/** Size and camera crop of a decoded image. */
interface DecodedSize {
  width: number
  height: number
  crop: { left: number; top: number; width: number; height: number }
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
  kind: 'identity' | SyntheticCamera | { rgbCam: number[] } | undefined,
  neutral: [number, number, number],
): Promise<CameraTransform | null> {
  if (kind === 'identity') return null
  if (kind && 'rgbCam' in kind) return libRawCameraTransform(kind.rgbCam)
  if (kind) {
    return {
      ...kind,
      temperature: 5000,
      tint: 0,
      hasToneCurve: false,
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
  tablePosition?: RecipeOptions['tablePosition']
  tables?: TableListSpec
  seed?: number
}): RenderRecipe {
  if (spec.table && spec.tables) throw new Error('give table or tables, not both')
  const layers = (spec.layers ?? []).map(layerOf)
  if (spec.exposure) layers.push(layerOf({ exposure: spec.exposure }))
  const tableOf = (t: TableSpec, after: number) => ({ table: { ...t.table, samples: Uint16Array.from(t.table.samples) }, amount: t.amount, after })
  const shorthandAfter = spec.tablePosition === 'betweenLayers' ? Math.min(1, layers.length) : layers.length
  const tables = spec.table ? [tableOf(spec.table, shorthandAfter)] : (spec.tables ?? []).map((t) => tableOf(t, t.after ?? layers.length))
  return {
    layers,
    tables,
    seed: spec.seed ?? 1,
    baseCurveEnabled: spec.baseCurve ?? true,
  }
}

/** A render recipe written as plain JSON; see recipeOf. */
export type RecipeSpec = Parameters<typeof recipeOf>[0]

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

/** The synthetic JPEGs of exportShaped by size and pattern, so that every export of one kind reads the same bytes. */
const syntheticJpegs = new Map<string, Promise<ArrayBuffer>>()

/**
 * The pictures exportShaped can export:
 * - gradient: a smooth gradient along both axes (red grows across, green down, blue stays) with three flat coloured
 *   blocks, clear of the image's middle column and of its edges;
 * - grey: a flat mid grey;
 * - stripes: sharp grey diagonal stripes, 25 and 230, 4 pixels wide, so that every tile border cuts through edges;
 * - checker: a grey gradient across (80 to 180) with a one-pixel checker of plus and minus 16 levels on it, the fine
 *   detail that a reduction must average and that sampling without a filter turns into moire.
 */
export type ExportPattern = 'gradient' | 'grey' | 'stripes' | 'checker'

/** A width x height JPEG (quality 1) of the pattern, for the shaped exports. */
function syntheticJpeg(width: number, height: number, pattern: ExportPattern): Promise<ArrayBuffer> {
  const key = `${width}x${height} ${pattern}`
  let bytes = syntheticJpegs.get(key)
  if (!bytes) {
    bytes = (async () => {
      const blocks = [
        { x: 0.15, y: 0.3, w: 0.08, h: 0.25, colour: [200, 60, 50] },
        { x: 0.3, y: 0.55, w: 0.08, h: 0.2, colour: [50, 170, 80] },
        { x: 0.66, y: 0.35, w: 0.1, h: 0.3, colour: [60, 80, 200] },
      ].map((b) => ({ ...b, x: b.x * width, y: b.y * height, w: b.w * width, h: b.h * height }))
      const across = (x: number) => x / Math.max(1, width - 1)
      const colourAt = (x: number, y: number): number[] => {
        if (pattern === 'grey') return [128, 128, 128]
        if (pattern === 'stripes') return Array(3).fill(Math.floor((x + y) / 4) % 2 ? 230 : 25)
        if (pattern === 'checker') return Array(3).fill(Math.round(80 + 100 * across(x)) + ((x + y) % 2 ? 16 : -16))
        const block = blocks.find((b) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h)
        return block?.colour ?? [60 + 140 * across(x), 60 + (140 * y) / (height - 1), 110]
      }
      const rgba = new Uint8ClampedArray(width * height * 4)
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4
          const [r, g, b] = colourAt(x, y)
          rgba[i] = r
          rgba[i + 1] = g
          rgba[i + 2] = b
          rgba[i + 3] = 255
        }
      }
      const canvas = new OffscreenCanvas(width, height)
      const context = canvas.getContext('2d')
      if (!context) throw new Error('no 2D canvas')
      context.putImageData(new ImageData(rgba, width, height), 0, 0)
      return (await canvas.convertToBlob({ type: 'image/jpeg', quality: 1 })).arrayBuffer()
    })()
    syntheticJpegs.set(key, bytes)
    bytes.catch(() => syntheticJpegs.delete(key))
  }
  return bytes
}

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

/** The look and film profile of a comparison, and how their settings differ from those the export lists. */
function lookOfSpec(spec: CompareSpec): { look: Look | null; profile: StoredProfile | null; tableId: string | null; mismatches: string[] } {
  const mismatches: string[] = []
  const now = new Date().toISOString()
  let look = spec.preset === null ? null : lookFromPreset(parseCrsXmp(spec.preset), now)
  if (spec.calibration) {
    if (look) throw new Error('a calibration reference has no preset')
    const film = spec.profile === null ? null : parseCrsXmp(spec.profile)
    look = {
      id: 'calibration',
      origin: 'created',
      modifiedInApp: false,
      title: 'calibration',
      year: null,
      cinematographer: '',
      director: '',
      description: '',
      profileUuid: film?.uuid ?? null,
      profileName: film?.name ?? '',
      profileAmount: spec.calibration.profileAmount,
      settings: { values: { ...spec.calibration.values }, flags: {}, curves: structuredClone(spec.calibration.curves ?? {}) },
      importedAt: now,
      updatedAt: now,
    }
  }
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

async function fetchSample(name: string): Promise<Response> {
  const response = await fetch(`/samples/${encodeURIComponent(name)}`)
  if (!response.ok) throw new Error(`sample ${name}: HTTP ${response.status}`)
  return response
}

/** An encoded image's sRGB values as they are in the file (no colour management), orientation applied. */
async function readImageBlob(blob: Blob): Promise<RgbaImage> {
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', imageOrientation: 'from-image' })
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const context = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })
  if (!context) throw new Error('no 2D canvas')
  context.drawImage(bitmap, 0, 0)
  bitmap.close()
  return { width: canvas.width, height: canvas.height, rgba: context.getImageData(0, 0, canvas.width, canvas.height).data }
}

/**
 * Renders the camera's framing of the full-size decode of bytes in one piece, encodes it as exportJpeg does (2D
 * canvas, JPEG 0.95) and compares it with the export: identical bytes, largest channel difference, number of
 * differing channel values, and CIEDE2000 at full size.
 */
async function singlePieceAgainst(exportBlob: Blob, exported: RgbaImage, bytes: ArrayBuffer, recipe: RenderRecipe, camera: CameraTransform | null) {
  const full = await decodeRaw(bytes.slice(0), { half: false })
  const { left, top, width, height } = full.crop
  const renderer = createRenderer(document.createElement('canvas'))
  let rgba: Uint8Array
  try {
    renderer.setImage(full)
    renderer.setCamera(camera)
    renderer.setRecipe(recipe)
    renderer.render({ x: left, y: top, width, height, outWidth: width, outHeight: height })
    rgba = renderer.readPixels()
  } finally {
    renderer.destroy()
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer), width, height), 0, 0)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.95))
  if (!blob) throw new Error('could not encode the one-piece render')
  const a = new Uint8Array(await exportBlob.arrayBuffer())
  const b = new Uint8Array(await blob.arrayBuffer())
  const identical = a.length === b.length && a.every((v, i) => v === b[i])
  const one = await readImageBlob(blob)
  let maxDiff = 0
  let differing = 0
  for (let i = 0; i < one.rgba.length; i++) {
    if (i % 4 === 3) continue
    const d = Math.abs(one.rgba[i] - exported.rgba[i])
    if (d > 0) differing++
    if (d > maxDiff) maxDiff = d  }
  const m = measureImages(exported, one, Math.max(width, height))
  return { identical, maxDiff, differing, mean: m.mean, p95: m.p95 }
}


/** One look of the Stage 2 measurement: the texts of its settings file and of its film profile's. */
export interface BenchLook {
  preset: string
  profile: string | null
}

/** Times of one thumbnail, in milliseconds. */
export interface ThumbnailTimes {
  /** buildRecipe: layers, curve tables and the decoded colour table (the look and profile are parsed beforehand). */
  recipe: number
  /** renderer.setRecipe on the CPU (the GPU side of its uploads lands in render). */
  setRecipe: number
  /** renderer.render until the GPU is done (a one-pixel read of the canvas it was copied to). */
  render: number
  /** readPixels of the whole RGBA8 result, once the GPU is done. */
  readBack: number
  /** Copying the WebGL canvas into a 2D canvas instead (drawImage, then a one-pixel getImageData). */
  drawImage: number
  /** Whether a layer of the recipe reads the luminance maps, and the summed exposure of its layers (the maps' key). */
  usesMaps: boolean
  exposure: number
  /** Attributed mode only: GPU time of the luminance maps (base pass at map size and blurs), of the passes at thumbnail size, and the rest of render() (blit to the canvas, state). */
  maps?: number
  passes?: number
  other?: number
  /** Attributed mode only: whether the maps were built for this look. */
  mapsBuilt?: boolean
}

/** Thumbnail size of a crop at a long edge in pixels. */
function thumbSize(crop: { width: number; height: number }, longEdge: number): [number, number] {
  const scale = longEdge / Math.max(crop.width, crop.height)
  return [Math.round(crop.width * scale), Math.round(crop.height * scale)]
}

/** Parsed looks and film profiles for buildRecipe, as the app stores them after an import. */
function parseBenchLooks(looks: BenchLook[]): { look: Look; profile: StoredProfile | null }[] {
  const now = new Date().toISOString()
  return looks.map(({ preset, profile }) => {
    const look = lookFromPreset(parseCrsXmp(preset), now)
    if (profile === null) return { look, profile: null }
    const f = parseCrsXmp(profile)
    return { look, profile: { uuid: f.uuid, name: f.name, group: f.group, settings: { values: f.values, flags: f.flags, curves: f.curves }, tableEncoded: f.table?.encoded ?? null } }
  })
}

/** Reads one pixel of the bound framebuffer (float or 8-bit), which waits until the GPU has drawn it. */
function readOnePixel(gl: WebGL2RenderingContext): void {
  const bound = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null
  const float = bound !== null && gl.getFramebufferAttachmentParameter(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE) === gl.FLOAT
  if (float) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, new Float32Array(4))
  else gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
}

/**
 * Instruments WebGL2 for the attributed timing: names the renderer's programs in the order createRenderer compiles
 * them, and, while attribute() returns true, waits for the GPU before and after every draw and adds its time to the
 * pass it belongs to (a base draw whose viewport is not the thumbnail's builds the maps). restore() undoes it. The
 * first draw of a render also carries the GPU side of the uploads before it.
 */
function instrumentWebGl(outSize: () => [number, number], attribute: () => boolean) {
  const proto = WebGL2RenderingContext.prototype
  const original = { createProgram: proto.createProgram, useProgram: proto.useProgram, viewport: proto.viewport, drawArrays: proto.drawArrays }
  const names = ['base', 'adjust', 'blur', 'table', 'finish']
  const programs = new Map<WebGLProgram, string>()
  let created = 0
  let current = ''
  let viewport: [number, number] = [0, 0]
  const totals: Record<string, number> = {}
  const counts: Record<string, number> = {}
  proto.createProgram = function (this: WebGL2RenderingContext) {
    const program = original.createProgram.call(this)
    programs.set(program, names[created++ % names.length])
    return program
  }
  proto.useProgram = function (this: WebGL2RenderingContext, program: WebGLProgram | null) {
    current = (program && programs.get(program)) ?? ''
    return original.useProgram.call(this, program)
  }
  proto.viewport = function (this: WebGL2RenderingContext, x: number, y: number, w: number, h: number) {
    viewport = [w, h]
    return original.viewport.call(this, x, y, w, h)
  }
  proto.drawArrays = function (this: WebGL2RenderingContext, mode: number, first: number, count: number) {
    if (!attribute()) return original.drawArrays.call(this, mode, first, count)
    // gl.finish() does not wait for the GPU in Chromium (observed: draws timed with it took a few microseconds); a
    // one-pixel read of the target just drawn does, since it needs that draw's result.
    readOnePixel(this)
    const start = performance.now()
    original.drawArrays.call(this, mode, first, count)
    readOnePixel(this)
    const [w, h] = outSize()
    const name = current === 'base' && (viewport[0] !== w || viewport[1] !== h) ? 'mapsBase' : current
    totals[name] = (totals[name] ?? 0) + performance.now() - start
    counts[name] = (counts[name] ?? 0) + 1
  }
  return {
    take() {
      const t = { ...totals }
      const c = { ...counts }
      for (const k of Object.keys(totals)) delete totals[k]
      for (const k of Object.keys(counts)) delete counts[k]
      return { totals: t, counts: c }
    },
    restore() {
      Object.assign(proto, original)
    },
  }
}

/** An APP1 EXIF segment holding only the Orientation tag (big-endian TIFF, one directory, one entry). */
function exifSegment(orientation: number): Uint8Array {
  const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff] // "Exif\0\0"
  return Uint8Array.from([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body])
}

/**
 * A minimal ICC v4 display profile of Display P3: the P3 primaries adapted to D50 (colorSpace.ts) as colorants, D50
 * white, and the sRGB curve as a parametric curve (function type 3) shared by the three channels.
 */
function displayP3Profile(): Uint8Array {
  const u32 = (v: number) => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]
  const u16 = (v: number) => [(v >> 8) & 0xff, v & 0xff]
  const sig = (s: string) => [...s].map((c) => c.charCodeAt(0))
  const s15 = (v: number) => u32(Math.round(v * 65536) >>> 0)
  const xyz = (x: number, y: number, z: number) => [...sig('XYZ '), ...u32(0), ...s15(x), ...s15(y), ...s15(z)]
  const text = 'Display P3 (test)'
  const desc = [
    ...sig('mluc'), ...u32(0), ...u32(1), ...u32(12), ...sig('enUS'), ...u32(text.length * 2), ...u32(28),
    ...[...text].flatMap((c) => u16(c.charCodeAt(0))),
  ]
  const curve = [...sig('para'), ...u32(0), ...u16(3), ...u16(0), ...[2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045].flatMap(s15)]
  const m = DISPLAY_P3_TO_PCS
  const elements: [string, number[]][] = [
    ['desc', desc],
    ['wtpt', xyz(0.9642, 1, 0.8249)],
    ['rXYZ', xyz(m[0], m[3], m[6])],
    ['gXYZ', xyz(m[1], m[4], m[7])],
    ['bXYZ', xyz(m[2], m[5], m[8])],
    ['rTRC', curve],
  ]
  const sharingCurve = ['gTRC', 'bTRC']
  const tableSize = 4 + (elements.length + sharingCurve.length) * 12
  const table: number[] = []
  const data: number[] = []
  let curveEntry: number[] = []
  for (const [name, bytes] of elements) {
    while (data.length % 4) data.push(0)
    const entry = [...u32(128 + tableSize + data.length), ...u32(bytes.length)]
    if (name === 'rTRC') curveEntry = entry
    table.push(...sig(name), ...entry)
    data.push(...bytes)
  }
  for (const name of sharingCurve) table.push(...sig(name), ...curveEntry)
  // Header (ICC.1:2022, 7.2): size, version 4.3, display class, RGB data, XYZ connection space, "acsp", D50 illuminant.
  const header: number[] = new Array(128).fill(0)
  header.splice(0, 24, ...u32(128 + tableSize + data.length), ...u32(0), ...u32(0x04300000), ...sig('mntr'), ...sig('RGB '), ...sig('XYZ '))
  header.splice(36, 4, ...sig('acsp'))
  header.splice(68, 12, ...s15(0.9642), ...s15(1), ...s15(0.8249))
  return Uint8Array.from([...header, ...u32(elements.length + sharingCurve.length), ...table, ...data])
}

/** An APP2 segment carrying a whole ICC profile in one chunk. */
function iccSegment(profile: Uint8Array): Uint8Array {
  const body = [...[...'ICC_PROFILE'].map((c) => c.charCodeAt(0)), 0, 1, 1, ...profile]
  return Uint8Array.from([0xff, 0xe2, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body])
}

/**
 * A JPEG with segments inserted after its APP0 (JFIF) segments, any EXIF or ICC segment the encoder wrote being
 * dropped so that the inserted ones are the only ones.
 */
function spliceSegments(jpeg: Uint8Array, inserted: Uint8Array[]): Uint8Array {
  const app0: Uint8Array[] = []
  const others: Uint8Array[] = []
  let p = 2
  while (p + 4 <= jpeg.length && jpeg[p] === 0xff && jpeg[p + 1] >= 0xe0 && jpeg[p + 1] <= 0xef) {
    const end = p + 2 + ((jpeg[p + 2] << 8) | jpeg[p + 3])
    const segment = jpeg.subarray(p, end)
    const name = String.fromCharCode(...segment.subarray(4, 15))
    if (jpeg[p + 1] === 0xe0) app0.push(segment)
    else if (!(jpeg[p + 1] === 0xe1 && name.startsWith('Exif')) && !(jpeg[p + 1] === 0xe2 && name === 'ICC_PROFILE')) others.push(segment)
    p = end
  }
  const parts = [jpeg.subarray(0, 2), ...app0, ...inserted, ...others, jpeg.subarray(p)]
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
  let at = 0
  for (const part of parts) out.set(part, (at += part.length) - part.length)
  return out
}

/** A pixel of a decoded photo, linear, 0 to 1. */
function pixelOf(image: { width: number; data: Uint16Array }, x: number, y: number): number[] {
  const i = (y * image.width + x) * 3
  return [image.data[i] / 65535, image.data[i + 1] / 65535, image.data[i + 2] / 65535]
}

const harness = {
  /** The tuning constants in effect (tools/compare/run.mjs may override them through Vite). */
  tuning(): Record<string, number> {
    return Object.fromEntries(Object.entries(tuning).filter(([, v]) => typeof v === 'number')) as Record<string, number>
  },

  /**
   * Measures a synthetic pair through the code compareSample uses after rendering: the reference goes through PNG
   * encoding and readImageBlob, then measureImages; side is the RGBA of the side-by-side image and sidePng that image
   * read back from its PNG.
   */
  async measureSynthetic(spec: SyntheticMeasureSpec): Promise<Omit<CompareResult, keyof SettingsCheck | 'renderSize' | 'referenceSize' | 'png'> & { side: string; sidePng: string }> {
    const referencePng = await toPngBase64(fromBase64(spec.reference), spec.referenceWidth, spec.referenceHeight)
    const reference = await readImageBlob(new Blob([fromBase64(referencePng) as Uint8Array<ArrayBuffer>], { type: 'image/png' }))
    const m = measureImages({ rgba: fromBase64(spec.render), width: spec.renderWidth, height: spec.renderHeight }, reference, spec.longEdge)
    const png = await toPngBase64(m.side, m.width * 3, m.height)
    const back = await readImageBlob(new Blob([fromBase64(png) as Uint8Array<ArrayBuffer>], { type: 'image/png' }))
    return {
      width: m.width,
      height: m.height,
      mean: m.mean,
      p95: m.p95,
      meanLightness: m.meanLightness,
      breakdown: m.breakdown,
      side: toBase64(m.side),
      sidePng: toBase64(new Uint8Array(back.rgba)),
    }
  },

  /**
   * Exports a RAW file (exportJpeg) and compares the JPEG with the half-size preview of the same file, then exports it
   * once more. source: a file in /samples/ or a whole file as base64; longEdge: the size both are compared at (by
   * default the preview's own); look: the recipe (no look by default); single: also render the full-size decode in
   * one piece, encode it as the export does and compare the two JPEGs at full size.
   */
  async exportCompare(
    source: string | { base64: string },
    options: { camera?: 'identity'; longEdge?: number; look?: Parameters<typeof recipeOf>[0]; single?: boolean } = {},
  ): Promise<ExportComparison> {
    const bytes = typeof source === 'string' ? await (await fetchSample(source)).arrayBuffer() : (fromBase64(source.base64).buffer as ArrayBuffer)
    const recipe = options.look ? recipeOf(options.look) : buildRecipe(null, null).recipe
    const half = await decodeRaw(bytes.slice(0), { half: true })
    const camera = await cameraFor(options.camera, half.neutral)
    const { left, top, width, height } = half.crop
    const renderer = createRenderer(document.createElement('canvas'))
    let preview: RgbaImage
    let lookEffect: number | undefined
    try {
      renderer.setImage(half)
      renderer.setCamera(camera)
      renderer.setRecipe(recipe)
      renderer.render({ x: left, y: top, width, height, outWidth: width, outHeight: height })
      preview = { rgba: renderer.readPixels(), width, height }
      if (options.look) {
        // How far the look moves the preview, measured as the export is: what a defect in the look could hide in.
        renderer.setRecipe(buildRecipe(null, null).recipe)
        renderer.render({ x: left, y: top, width, height, outWidth: width, outHeight: height })
        const plain = { rgba: renderer.readPixels(), width, height }
        lookEffect = measureImages(preview, plain, options.longEdge ?? Math.max(width, height)).mean
      }
    } finally {
      renderer.destroy()
    }

    const started = performance.now()
    const blob = await exportJpeg(bytes, recipe, camera)
    const ms = performance.now() - started
    const exported = await readImageBlob(blob)
    const m = measureImages(exported, preview, options.longEdge ?? Math.max(width, height))
    const second = await readImageBlob(await exportJpeg(bytes, recipe, camera))
    const single = options.single ? await singlePieceAgainst(blob, exported, bytes, recipe, camera) : undefined
    return { width: exported.width, height: exported.height, mean: m.mean, p95: m.p95, again: [second.width, second.height], bytes: blob.size, ms, single, lookEffect }
  },

  /**
   * The half-size preview of the camera's framing and the full-size export of a RAW file (no look, no camera
   * profile), each box-downscaled to longEdge (RGBA, base64), with their sizes and the CIEDE2000 between them at that
   * size. For the orientation checks: both must be upright and agree.
   */
  async previewAndExport(source: { base64: string }, longEdge: number): Promise<{
    half: DecodedSize
    exportSize: [number, number]
    mean: number
    p95: number
    preview: string
    exported: string
    smallSize: [number, number]
  }> {
    const bytes = fromBase64(source.base64).buffer as ArrayBuffer
    const { recipe } = buildRecipe(null, null)
    const half = await decodeRaw(bytes.slice(0), { half: true })
    const { left, top, width, height } = half.crop
    const renderer = createRenderer(document.createElement('canvas'))
    let preview: RgbaImage
    try {
      renderer.setImage(half)
      renderer.setCamera(null)
      renderer.setRecipe(recipe)
      renderer.render({ x: left, y: top, width, height, outWidth: width, outHeight: height })
      preview = { rgba: renderer.readPixels(), width, height }
    } finally {
      renderer.destroy()
    }
    const exported = await readImageBlob(await exportJpeg(bytes, recipe, null))
    const m = measureImages(exported, preview, longEdge)
    const small = (img: RgbaImage) => toBase64(boxDownscale(img.rgba, img.width, img.height, factorFor(img.width, img.height, longEdge, 'the image')))
    return {
      half: { width: half.width, height: half.height, crop: half.crop },
      exportSize: [exported.width, exported.height],
      mean: m.mean,
      p95: m.p95,
      preview: small(preview),
      exported: small(exported),
      smallSize: [m.width, m.height],
    }
  },

  /**
   * Exports a RAW file (no look, no camera profile) while the WebGL context is lost inside the read-back of tile
   * loseAt (1-based), as a phone may lose it under memory pressure. The export must reject. When it resolves instead,
   * lastTileMean is the mean of the JPEG's last tile column (all channels, 0 to 255), to show what was delivered.
   */
  async exportWithContextLoss(source: { base64: string }, loseAt: number): Promise<{ rejected: boolean; name?: string; message?: string; lastTileMean?: number; lost: boolean }> {
    const bytes = fromBase64(source.base64).buffer as ArrayBuffer
    const { recipe } = buildRecipe(null, null)
    const proto = WebGL2RenderingContext.prototype
    const original = proto.readPixels
    let calls = 0
    let lost = false
    proto.readPixels = function (this: WebGL2RenderingContext, ...args: unknown[]) {
      if (++calls === loseAt) {
        this.getExtension('WEBGL_lose_context')?.loseContext()
        lost = this.isContextLost()
      }
      return (original as (...a: unknown[]) => void).apply(this, args)
    } as typeof proto.readPixels
    try {
      const blob = await exportJpeg(bytes, recipe, null)
      const img = await readImageBlob(blob)
      const from = Math.floor((img.width - 1) / EXPORT_TILE) * EXPORT_TILE
      let sum = 0
      let n = 0
      for (let y = 0; y < img.height; y++) {
        for (let x = from; x < img.width; x++) {
          const i = (y * img.width + x) * 4
          sum += img.rgba[i] + img.rgba[i + 1] + img.rgba[i + 2]
          n += 3
        }
      }
      return { rejected: false, lastTileMean: sum / n, lost }
    } catch (e) {
      return { rejected: true, name: e instanceof Error ? e.name : '', message: e instanceof Error ? e.message : String(e), lost }
    } finally {
      proto.readPixels = original
    }
  },

  /**
   * Exports a synthetic width x height JPEG (see syntheticJpeg, gradient by default; its framing is the whole picture)
   * through exportJpeg with the frame and caption given (no frame: the call the app made before frames) and the recipe
   * (no look by default), and returns the exported JPEG decoded, as a PNG (base64).
   */
  async exportShaped(spec: {
    width: number
    height: number
    frame?: FrameChoice
    caption?: string | null
    recipe?: RecipeSpec
    pattern?: ExportPattern
  }): Promise<{ width: number; height: number; png: string }> {
    const bytes = await syntheticJpeg(spec.width, spec.height, spec.pattern ?? 'gradient')
    const recipe = spec.recipe ? recipeOf(spec.recipe) : buildRecipe(null, null).recipe
    // The camera of a developed picture is built for the colour space the browser decodes it to.
    const { space } = await decodePhoto(bytes, { half: true, source: 'developed' })
    const camera = developedCamera(space ?? 'srgb')
    const options = {
      source: 'developed' as const,
      ...(spec.frame && { frame: spec.frame }),
      ...(spec.caption !== undefined && { caption: spec.caption }),
    }
    const exported = await readImageBlob(await exportJpeg(bytes, recipe, camera, options))
    const png = await toPngBase64(new Uint8Array(exported.rgba.buffer as ArrayBuffer), exported.width, exported.height)
    return { width: exported.width, height: exported.height, png }
  },

  /**
   * Times reduceImage on a width x height image of noise reduced to w x h: the whole time, the longest stretch it ran
   * without letting the page repaint, and how often it paused.
   */
  async timeReduce(spec: { width: number; height: number; w: number; h: number }): Promise<{ ms: number; longestMs: number; pauses: number }> {
    const data = new Uint16Array(spec.width * spec.height * 3)
    let state = 1
    for (let i = 0; i < data.length; i++) data[i] = (state = (state * 1103515245 + 12345) >>> 0) >>> 16
    let pauses = 0
    let longestMs = 0
    const start = performance.now()
    let resumed = start
    const pause = () =>
      new Promise<void>((resolve) => {
        longestMs = Math.max(longestMs, performance.now() - resumed)
        pauses++
        setTimeout(() => {
          resumed = performance.now()
          resolve()
        }, 0)
      })
    await reduceImage(data, spec.width, spec.height, spec.w, spec.h, pause)
    const end = performance.now()
    longestMs = Math.max(longestMs, end - resumed)
    return { ms: end - start, longestMs, pauses }
  },

  /**
   * Stage 2 feasibility (tools/stage2/thumbnails.mjs): renders the camera's framing of a sample through every look at
   * each thumbnail long edge (pixels) with the renderer as it is (one renderer, setRecipe per look, the whole framing
   * scaled down in render, readPixels), and times each step. mode 'attributed' also waits for every draw and times it
   * by pass, which slows the render down. Also times the alternative delivery (drawImage of the
   * WebGL canvas into a 2D canvas) and a renderer fed a reduced copy of the framing at thumbnail size.
   */
  async thumbnailBench(spec: { raw: string; looks: BenchLook[]; longEdges: number[]; mode: 'plain' | 'attributed' }) {
    let out: [number, number] = [0, 0]
    let attributing = false
    const gpu = instrumentWebGl(() => out, () => attributing)
    try {
      const t0 = performance.now()
      const bytes = await (await fetchSample(spec.raw)).arrayBuffer()
      const fetched = performance.now()
      const half = await decodeRaw(bytes, { half: true })
      const decoded = performance.now()
      const parseStart = performance.now()
      const looks = parseBenchLooks(spec.looks)
      const parseMs = performance.now() - parseStart
      const camera = await cameraFor(undefined, half.neutral)
      const probe = document.createElement('canvas').getContext('webgl2')!
      const info = probe.getExtension('WEBGL_debug_renderer_info')
      const gpuName = info ? String(probe.getParameter(info.UNMASKED_RENDERER_WEBGL)) : String(probe.getParameter(probe.RENDERER))
      probe.getExtension('WEBGL_lose_context')?.loseContext()

      const sizes = []
      for (const longEdge of spec.longEdges) {
        const [w, h] = thumbSize(half.crop, longEdge)
        out = [w, h]
        const view = { x: half.crop.left, y: half.crop.top, width: half.crop.width, height: half.crop.height, outWidth: w, outHeight: h }
        const canvas = document.createElement('canvas')
        const s0 = performance.now()
        const renderer = createRenderer(canvas)
        const gl = canvas.getContext('webgl2')!
        const created = performance.now()
        renderer.setImage(half)
        readOnePixel(gl)
        const imageSet = performance.now()
        renderer.setCamera(camera)
        const cameraSet = performance.now()
        const thumbs: ThumbnailTimes[] = []
        const target = document.createElement('canvas')
        target.width = w
        target.height = h
        const context = target.getContext('2d')!
        let putImageMs = 0
        try {
          for (const { look, profile } of looks) {
            const a = performance.now()
            const { recipe } = buildRecipe(look, profile)
            const b = performance.now()
            renderer.setRecipe(recipe)
            const c = performance.now()
            gpu.take()
            attributing = spec.mode === 'attributed'
            renderer.render(view)
            attributing = false
            readOnePixel(gl) // the default framebuffer, just copied from the result: waits for every pass
            const d = performance.now()
            const parts = gpu.take()
            const rgba = renderer.readPixels()
            const e = performance.now()
            context.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer), w, h), 0, 0)
            putImageMs += performance.now() - e
            // The canvas holds the render until this task ends (no preserved drawing buffer).
            const g = performance.now()
            context.drawImage(canvas, 0, 0)
            context.getImageData(0, 0, 1, 1)
            const t: ThumbnailTimes = {
              recipe: b - a,
              setRecipe: c - b,
              render: d - c,
              readBack: e - d,
              drawImage: performance.now() - g,
              usesMaps: recipe.layers.some(usesLocalMaps),
              exposure: recipe.layers.reduce((s, l) => s + l.exposure, 0),
            }
            if (spec.mode === 'attributed') {
              const p = parts.totals
              t.maps = (p.mapsBase ?? 0) + (p.blur ?? 0)
              t.passes = (p.base ?? 0) + (p.adjust ?? 0) + (p.table ?? 0) + (p.finish ?? 0)
              t.other = t.render - t.maps - t.passes
              t.mapsBuilt = (parts.counts.blur ?? 0) > 0
            }
            thumbs.push(t)
          }
        } finally {
          renderer.destroy()
        }

        // A reduced copy of the framing at thumbnail size, rendered at its own size.
        const r0 = performance.now()
        const reducedData = Uint16Array.from(areaResample(half.data, half.width, 3, half.crop, w, h), (v) => Math.round(v))
        const r1 = performance.now()
        const reducedCanvas = document.createElement('canvas')
        const reduced = createRenderer(reducedCanvas)
            const reducedThumbs: number[] = []
        let reducedMapsBuilt = 0
        try {
          reduced.setImage({ width: w, height: h, data: reducedData })
          reduced.setCamera(camera)
          for (const { look, profile } of looks) {
            const a = performance.now()
            reduced.setRecipe(buildRecipe(look, profile).recipe)
            gpu.take()
            attributing = spec.mode === 'attributed'
            reduced.render()
            attributing = false
            if ((gpu.take().counts.blur ?? 0) > 0) reducedMapsBuilt++
            reduced.readPixels()
            reducedThumbs.push(performance.now() - a)
          }
        } finally {
          reduced.destroy()
        }
        sizes.push({
          longEdge,
          size: [w, h],
          setup: { createRenderer: created - s0, setImage: imageSet - created, setCamera: cameraSet - imageSet },
          thumbs,
          putImageMs,
          reduced: { resampleMs: r1 - r0, perThumb: reducedThumbs, mapsBuilt: reducedMapsBuilt },
        })
      }
      return {
        gpu: gpuName,
        userAgent: navigator.userAgent,
        image: { width: half.width, height: half.height, crop: half.crop },
        fetchMs: fetched - t0,
        decodeMs: decoded - fetched,
        parseMs,
        sizes,
      }
    } finally {
      gpu.restore()
    }
  },

  /**
   * Stage 2 feasibility: for each look (grain off) and thumbnail long edge, the CIEDE2000 between (a) the reference,
   * the half-size render of the framing at its own size area-averaged down to the thumbnail, (b) the renderer's own
   * render of the half-size image at thumbnail size, and (c) a render of a reduced copy of the framing at thumbnail
   * size. Means and 95th percentiles per look.
   */
  async thumbnailQuality(spec: { raw: string; looks: BenchLook[]; longEdges: number[] }) {
    const half = await decodeRaw(await (await fetchSample(spec.raw)).arrayBuffer(), { half: true })
    const camera = await cameraFor(undefined, half.neutral)
    const looks = parseBenchLooks(spec.looks)
    const { left, top, width, height } = half.crop
    const full = createRenderer(document.createElement('canvas'))
    const reducedRenderers = spec.longEdges.map((longEdge) => {
      const [w, h] = thumbSize(half.crop, longEdge)
      const r = createRenderer(document.createElement('canvas'))
      r.setImage({ width: w, height: h, data: Uint16Array.from(areaResample(half.data, half.width, 3, half.crop, w, h), (v) => Math.round(v)) })
      r.setCamera(camera)
      return { longEdge, w, h, r }
    })
    const rows: { look: number; longEdge: number; direct: { mean: number; p95: number }; reduced: { mean: number; p95: number }; reducedVsDirect: number }[] = []
    try {
      full.setImage(half)
      full.setCamera(camera)
      for (const [i, { look, profile }] of looks.entries()) {
        const { recipe } = buildRecipe(look, profile)
        for (const layer of recipe.layers) layer.grain = { ...layer.grain, amount: 0 }
        full.setRecipe(recipe)
        full.render({ x: left, y: top, width, height, outWidth: width, outHeight: height })
        const big = full.readPixels()
        for (const { longEdge, w, h, r } of reducedRenderers) {
          const reference = Uint8Array.from(areaResample(big, width, 4, { left: 0, top: 0, width, height }, w, h), (v) => Math.round(v))
          full.render({ x: left, y: top, width, height, outWidth: w, outHeight: h })
          const direct = full.readPixels()
          r.setRecipe(recipe)
          r.render()
          const small = r.readPixels()
          const d = compareImages(direct, reference, w, h)
          const s = compareImages(small, reference, w, h)
          rows.push({ look: i, longEdge, direct: { mean: d.mean, p95: d.p95 }, reduced: { mean: s.mean, p95: s.p95 }, reducedVsDirect: compareImages(small, direct, w, h).mean })
        }
      }
    } finally {
      full.destroy()
      for (const { r } of reducedRenderers) r.destroy()
    }
    return { crop: half.crop, rows }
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
    const recipe = ablateRecipe(built.recipe, check.options.order, spec.drop ?? NO_ABLATION)
    for (const layer of recipe.layers) layer.grain = { ...layer.grain, amount: 0 }

    const image = await decodeRaw(await (await fetchSample(spec.raw)).arrayBuffer(), { half: true })
    const renderer = createRenderer(document.createElement('canvas'))
    let rendered: Uint8Array
    const { left, top, width, height } = image.crop
    try {
      renderer.setImage(image)
      const camera = await cameraFor(undefined, image.neutral)
      renderer.setCamera(camera && { ...camera, baselineExposureOffset: camera.baselineExposureOffset + (spec.extraExposure ?? 0) })
      renderer.setRecipe(recipe)
      renderer.render({ x: left, y: top, width, height, outWidth: width, outHeight: height })
      rendered = renderer.readPixels()
    } finally {
      renderer.destroy()
    }
    const reference = await readImageBlob(await (await fetchSample(spec.reference)).blob())
    const m = measureImages({ rgba: rendered, width, height }, reference, spec.longEdge)
    return {
      ...check,
      width: m.width,
      height: m.height,
      renderSize: [width, height],
      referenceSize: [reference.width, reference.height],
      mean: m.mean,
      p95: m.p95,
      meanLightness: m.meanLightness,
      breakdown: m.breakdown,
      png: await toPngBase64(m.side, m.width * 3, m.height),
    }
  },

  /** Names of the control groups an ablation can drop (src/domain/compare/ablation.ts). */
  ablationGroups(): string[] {
    return Object.keys(ABLATION_GROUPS)
  },

  /** Values the tests' CPU reference needs: the output matrix (row-major) and the exposure tuning constant. */
  constants(): { proPhotoToSrgb: number[]; exposureStopsPerUnit: number } {
    return { proPhotoToSrgb: [...PROPHOTO_TO_SRGB], exposureStopsPerUnit: EXPOSURE_STOPS_PER_UNIT }
  },

  /** The base tone curve evaluated on the CPU. */
  baseCurve(x: number): number {
    return baseCurve(x)
  },

  /**
   * Camera transforms of the synthetic camera profile of the unit tests (dcp.testutil.ts, invented matrices) for an
   * invented as-shot neutral: as shot, and for the white balance at temperature and tint (whiteBalanceTransform, the
   * gains folded in), with the camera neutral of that white balance. For renderPatch's camera.
   */
  whiteBalanceCameras(spec: { asShot: [number, number, number]; temperature: number; tint: number }): {
    asShot: SyntheticCamera
    chosen: SyntheticCamera
    neutral: number[]
  } {
    const profile = parseDcp(buildDcp(profileTags()))
    const plain = (t: CameraTransform): SyntheticCamera => ({
      cameraToProPhoto: [...t.cameraToProPhoto],
      hueSatDims: t.hueSatDims,
      hueSat: Array.from(t.hueSat),
      ...(t.lookTable && t.lookTableDims ? { lookTableDims: t.lookTableDims, lookTable: Array.from(t.lookTable) } : {}),
      baselineExposureOffset: t.baselineExposureOffset,
    })
    return {
      asShot: plain(cameraTransform(profile, spec.asShot)),
      chosen: plain(whiteBalanceTransform(profile, spec.asShot, spec.temperature, spec.tint)),
      neutral: neutralOfWhiteBalance(profile, spec.temperature, spec.tint),
    }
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

  /**
   * The framing moved after the upload (the moviola's area): a synthetic image set without a crop and rendered whole
   * (which builds the blurred maps), its area rendered (before), then setCrop(area) and the area rendered again
   * (moved); the same area rendered by a second renderer given the area as the crop of setImage (reference); and the
   * first renderer's area once more after a context loss and restore (afterRestore). RGBA of each, base64.
   */
  async renderWithCrop(spec: Omit<ImageSpec, 'views' | 'crop'> & { area: NonNullable<ImageSpec['crop']> }): Promise<{
    before: string
    moved: string
    reference: string
    restored: boolean
    afterRestore: string
  }> {
    const bytes = fromBase64(spec.data)
    const data = new Uint16Array(bytes.buffer, 0, bytes.length / 2)
    const { width, height, area } = spec
    const camera = await cameraFor(spec.camera, PATCH_NEUTRAL)
    const recipe = recipeOf(spec)
    const view = { x: area.left, y: area.top, width: area.width, height: area.height, outWidth: area.width, outHeight: area.height }
    const canvas = document.createElement('canvas')
    const renderer = createRenderer(canvas)
    const second = createRenderer(document.createElement('canvas'))
    try {
      renderer.setImage({ width, height, data })
      renderer.setCamera(camera)
      renderer.setRecipe(recipe)
      renderer.render()
      renderer.render(view)
      const before = toBase64(renderer.readPixels())
      renderer.setCrop(area)
      renderer.render(view)
      const moved = toBase64(renderer.readPixels())

      second.setImage({ width, height, data, crop: area })
      second.setCamera(camera)
      second.setRecipe(recipe)
      second.render(view)
      const reference = toBase64(second.readPixels())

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
      renderer.render(view)
      return { before, moved, reference, restored: didRestore, afterRestore: toBase64(renderer.readPixels()) }
    } finally {
      renderer.destroy()
      second.destroy()
    }
  },

  /**
   * The film strip of a synthetic raw file (base64): decoded at half size, its framing reduced to the frame size of
   * cssHeight at dpr, and rendered by a real strip renderer through each recipe (one frame per recipe, no camera
   * profile). Returns the half-size framing, each frame's size and RGBA (drawn from its bitmap to a 2D canvas,
   * base64) and the renderer's timings once the whole reel is done.
   */
  async stripFrames(spec: { dng: string; recipes: RecipeSpec[]; cssHeight: number; dpr: number }): Promise<{
    crop: { width: number; height: number }
    frames: { width: number; height: number; rgba: string }[]
    timings: StripTimings
  }> {
    const image = await decodeRaw(fromBase64(spec.dng).buffer as ArrayBuffer, { half: true })
    const [w, h] = frameSize(image.crop, spec.cssHeight, spec.dpr)
    const looks = spec.recipes.map((_, i) => ({ id: String(i) }) as Look)
    const strip = createStripRenderer({
      recipes: { get: async (look) => ({ recipe: recipeOf(spec.recipes[Number(look!.id)]), notes: [] }) },
    })
    const bitmaps = new Map<number, ImageBitmap>()
    strip.onFrame((index, bitmap) => (bitmap ? bitmaps.set(index, bitmap) : bitmaps.delete(index)))
    try {
      strip.setPhoto(reduceFraming(image, w, h), null)
      strip.setReel(looks, 0, looks.length)
      const started = performance.now()
      while (strip.timings().reelMs === null) {
        if (performance.now() - started > 30000) throw new Error('the strip did not finish the reel in 30 s')
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      const frames = looks.map((_, i) => {
        const bitmap = bitmaps.get(i)
        if (!bitmap) throw new Error(`frame ${i} was not delivered`)
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) throw new Error('no 2D canvas')
        context.drawImage(bitmap, 0, 0)
        const rgba = context.getImageData(0, 0, bitmap.width, bitmap.height).data
        return { width: bitmap.width, height: bitmap.height, rgba: toBase64(new Uint8Array(rgba.buffer)) }
      })
      return { crop: { width: image.crop.width, height: image.crop.height }, frames, timings: strip.timings() }
    } finally {
      strip.destroy()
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

  /**
   * Sets a patch without keeping its pixels (as the export does), renders it, loses and restores the context and
   * tries again: the second render must fail with ContextLost, since nothing can upload the pixels again. Then
   * destroys the renderer: destroyLost tells whether that released the context too.
   */
  async releasedImage(spec: PatchSpec): Promise<{ before: number[][]; afterRestore: string; destroyLost: boolean }> {
    const canvas = document.createElement('canvas')
    const renderer = createRenderer(canvas)
    const gl = canvas.getContext('webgl2')!
    renderer.setImage(patchImage(spec.pixels), { keepData: false })
    renderer.setCamera(await cameraFor(spec.camera, PATCH_NEUTRAL))
    renderer.setRecipe(recipeOf(spec))
    renderer.render()
    const before = triples(renderer.readPixels())
    const lose = gl.getExtension('WEBGL_lose_context')!
    const restored = new Promise<void>((resolve) => renderer.onContextRestored(resolve))
    const lost = new Promise((resolve) => canvas.addEventListener('webglcontextlost', resolve, { once: true }))
    lose.loseContext()
    await lost
    await new Promise((resolve) => setTimeout(resolve, 0))
    lose.restoreContext()
    await restored
    let afterRestore = 'rendered'
    try {
      renderer.render()
      renderer.readPixels()
    } catch (e) {
      afterRestore = e instanceof Error ? e.name : String(e)
    }
    renderer.destroy()
    return { before, afterRestore, destroyLost: gl.isContextLost() }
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


  /**
   * Linearity of the decode: the green of each half-size pixel of decodeRaw against the mean of the two green sensor
   * values of its 2x2 cell as LibRaw reads them (black subtracted, divided by white level minus black). Returns the
   * median ratio of the two over the pixels whose sensor value lies in each band; a linear decode gives 1 in every
   * band. Only for unrotated files (flip 0). source: a file in /samples/ or a whole file as base64.
   */
  async decodeLinearity(source: string | { base64: string }, bands: [number, number][]): Promise<{ low: number; high: number; pixels: number; ratio: number }[]> {
    const name = typeof source === 'string' ? source : 'the given file'
    const bytes = typeof source === 'string' ? await (await fetchSample(source)).arrayBuffer() : fromBase64(source.base64).buffer as ArrayBuffer
    const image = await decodeRaw(bytes.slice(0), { half: true })
    const raw = new LibRaw()
    try {
      await raw.open(new Uint8Array(bytes), {})
      const meta = await raw.metadata(true)
      const sensor = await raw.rawImageData()
      if (!meta || !sensor || meta.flip !== 0) throw new Error(`${name}: no metadata or sensor data, or a rotated file (flip ${meta?.flip})`)
      const { black, maximum } = meta.color_data!
      const filters = (meta.filters ?? 0) >>> 0
      const colour = (row: number, col: number) => (filters >>> ((((row << 1) & 14) | (col & 1)) << 1)) & 3
      const at = (row: number, col: number) => sensor.data[(row + sensor.top_margin) * sensor.raw_width + col + sensor.left_margin]
      const ratios = bands.map(() => [] as number[])
      for (let y = 0; y < image.height; y++) {
        for (let x = 0; x < image.width; x++) {
          let sum = 0
          let count = 0
          for (const [row, col] of [[2 * y, 2 * x], [2 * y, 2 * x + 1], [2 * y + 1, 2 * x], [2 * y + 1, 2 * x + 1]]) {
            if (colour(row, col) % 2 === 1) {
              sum += at(row, col)
              count++
            }
          }
          const expected = (sum / count - black) / (maximum - black)
          const i = bands.findIndex(([low, high]) => expected >= low && expected < high)
          if (i >= 0) ratios[i].push(image.data[(y * image.width + x) * 3 + 1] / 65535 / expected)
        }
      }
      return bands.map(([low, high], i) => {
        const r = ratios[i].sort((a, b) => a - b)
        return { low, high, pixels: r.length, ratio: r.length ? r[Math.floor(r.length / 2)] : NaN }
      })
    } finally {
      raw.dispose()
    }
  },

  /**
   * What LibRaw itself reports for a file (flip code, unrotated and output sizes, the camera's crops) next to what
   * decodeRaw makes of it at half and at full size. source as in decodeSample.
   */
  async rawInfo(source: string | { base64: string }): Promise<{
    flip: number
    width: number
    height: number
    iwidth: number | undefined
    iheight: number | undefined
    rawInsetCrops: { cleft: number; ctop: number; cwidth: number; cheight: number }[] | undefined
    /** What decodeRaw gives at half and at full size, or the message of its error. */
    half: DecodedSize | { error: string }
    full: DecodedSize | { error: string }
  }> {
    const bytes = typeof source === 'string' ? await (await fetchSample(source)).arrayBuffer() : (fromBase64(source.base64).buffer as ArrayBuffer)
    const raw = new LibRaw()
    let meta
    try {
      await raw.open(new Uint8Array(bytes.slice(0)), {})
      meta = await raw.metadata(true)
    } finally {
      raw.dispose()
    }
    if (!meta) throw new Error('no metadata')
    const attempt = async (h: boolean): Promise<DecodedSize | { error: string }> => {
      try {
        const d = await decodeRaw(bytes.slice(0), { half: h })
        return { width: d.width, height: d.height, crop: d.crop }
      } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) }
      }
    }
    const half = await attempt(true)
    const full = await attempt(false)
    return {
      flip: meta.flip,
      width: meta.width,
      height: meta.height,
      iwidth: meta.iwidth,
      iheight: meta.iheight,
      rawInsetCrops: meta.raw_inset_crops?.slice(0, 2),
      half,
      full,
    }
  },

  /** Decodes /samples/<name>, which the test server serves from samplesDir, or a whole file given as base64. */
  async decodeSample(source: string | { base64: string }, half: boolean): Promise<DecodeSummary> {
    const bytes = typeof source === 'string' ? await (await fetchSample(source)).arrayBuffer() : (fromBase64(source.base64).buffer as ArrayBuffer)
    const image = await decodeRaw(bytes, { half })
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
      rgbCam: image.rgbCam,
      mean: [sum[0] / pixels / 65535, sum[1] / pixels / 65535, sum[2] / pixels / 65535],
    }
  },

  /**
   * A synthetic JPEG (base64): a uniform colour, or four quadrants red, green, blue and white clockwise from the top
   * left, encoded at quality 1; orientation adds an EXIF segment holding only that Orientation, p3 an ICC profile of
   * Display P3 (the pixel values are then read as Display P3).
   */
  async makeJpeg(spec: { width: number; height: number; rgb: [number, number, number] | 'quadrants'; orientation?: number; p3?: boolean }): Promise<string> {
    const { width, height } = spec
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('no 2D canvas')
    const fill = (rgb: number[], x: number, y: number, w: number, h: number) => {
      context.fillStyle = `rgb(${rgb.join(',')})`
      context.fillRect(x, y, w, h)
    }
    if (spec.rgb === 'quadrants') {
      const [w, h] = [width / 2, height / 2]
      fill([255, 0, 0], 0, 0, w, h)
      fill([0, 255, 0], w, 0, w, h)
      fill([0, 0, 255], w, h, w, h)
      fill([255, 255, 255], 0, h, w, h)
    } else fill(spec.rgb, 0, 0, width, height)
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 1 })
    const segments: Uint8Array[] = []
    if (spec.orientation !== undefined) segments.push(exifSegment(spec.orientation))
    if (spec.p3) segments.push(iccSegment(displayP3Profile()))
    return toBase64(spliceSegments(new Uint8Array(await blob.arrayBuffer()), segments))
  },

  /** A synthetic PNG (base64) of one colour with alpha (0 to 255), as a 2D canvas encodes it. */
  async makePng(spec: { width: number; height: number; rgba: [number, number, number, number] }): Promise<string> {
    const canvas = new OffscreenCanvas(spec.width, spec.height)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('no 2D canvas')
    const [r, g, b, a] = spec.rgba
    context.fillStyle = `rgba(${r}, ${g}, ${b}, ${a / 255})`
    context.fillRect(0, 0, spec.width, spec.height)
    const blob = await canvas.convertToBlob({ type: 'image/png' })
    return toBase64(new Uint8Array(await blob.arrayBuffer()))
  },

  /**
   * What decodePhoto makes of a whole file (base64): size, source, colour space, reduction and full size, the linear
   * values (0 to 1) of the pixels inset by 10 % from each corner (top left, top right, bottom right, bottom left) and
   * of the centre.
   */
  async decodePhotoSummary(source: { base64: string }, opts: { half: boolean; source?: PhotoSource }): Promise<{
    width: number
    height: number
    source: PhotoSource
    space: DevelopedSpace | null
    reducedBy: number
    full: { width: number; height: number } | null
    corners: number[][]
    centre: number[]
  }> {
    const image = await decodePhoto(fromBase64(source.base64).buffer as ArrayBuffer, opts)
    const { width, height } = image
    const [left, top] = [Math.floor(width * 0.1), Math.floor(height * 0.1)]
    const [right, bottom] = [width - 1 - left, height - 1 - top]
    return {
      width,
      height,
      source: image.source,
      space: image.space,
      reducedBy: image.reducedBy,
      full: image.full,
      corners: [pixelOf(image, left, top), pixelOf(image, right, top), pixelOf(image, right, bottom), pixelOf(image, left, bottom)],
      centre: pixelOf(image, Math.floor(width / 2), Math.floor(height / 2)),
    }
  },

  /**
   * A developed picture (base64) decoded at full size by decodePhoto and rendered with its developed camera and the
   * neutral recipe (base curve enabled, which a developed camera must skip); the 8-bit sRGB output at the centre.
   */
  async renderDeveloped(source: { base64: string }): Promise<{ width: number; height: number; centre: number[] }> {
    const image = await decodePhoto(fromBase64(source.base64).buffer as ArrayBuffer, { half: false })
    if (!image.space) throw new Error(`${image.source}: not a developed picture`)
    const renderer = createRenderer(document.createElement('canvas'))
    try {
      renderer.setImage(image)
      renderer.setCamera(developedCamera(image.space))
      renderer.setRecipe(recipeOf({}))
      renderer.render()
      const rgba = renderer.readPixels()
      const i = (Math.floor(image.height / 2) * image.width + Math.floor(image.width / 2)) * 4
      return { width: image.width, height: image.height, centre: [rgba[i], rgba[i + 1], rgba[i + 2]] }
    } finally {
      renderer.destroy()
    }
  },
}

declare global {
  interface Window {
    __harness: typeof harness
  }
}

window.__harness = harness
