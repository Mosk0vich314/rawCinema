// WebGL2 renderer. Passes: "base" into an RGBA16F target (camera profile, the summed exposure of the layers, look
// table, hue-preserving base tone curve, giving base-curved linear ProPhoto), one "adjust" pass per settings layer
// (local and global controls; RGBA16F targets used in turn), one "table" pass per entry of the recipe's list of RGB
// tables, each after the number of layers it names, in list order (the same two targets; each distinct table object is
// one small 3D texture, uploaded once and kept while recipes hold it) and "finish" (vignette, ProPhoto to sRGB, clip,
// sRGB encoding, grain, into an RGBA8 target that readPixels reads and that is copied to the canvas). The local controls
// read two blurred luminance maps of the whole image's base pass ("blur" passes), small by design (long edge at most
// FINE_MAP_LONG_EDGE and COARSE_MAP_LONG_EDGE) and rebuilt only when the base pass changes. Every effect that looks
// beyond its own pixel works in whole-image coordinates, so a view of part of the image (a tile) matches the same area
// of a whole render. Textures and programs persist across renders and are all rebuilt when a lost context is restored.

import type { RgbTable } from '../../domain/crs/rgbTable'
import type { CameraTransform } from '../../domain/dcp/cameraTransform'
import { CURVE_SIZE, type RecipeTable, type RenderRecipe } from '../../domain/recipe/layer'
import { BASE_CURVE_TABLE } from '../baseCurve'
import type { Crop } from '../decode/orient'
import { COARSE_BLUR_RADIUS, COARSE_MAP_LONG_EDGE, EXPOSURE_STOPS_PER_UNIT, FINE_BLUR_RADIUS, FINE_MAP_LONG_EDGE } from '../tuning'
import { adjustUniforms, usesLocalMaps } from './adjust'
import { PROPHOTO_TO_SRGB, SRGB_TO_PROPHOTO } from './colorSpace'
import { finishUniforms } from './finish'
import {
  compileProgram,
  createRenderTarget,
  createTexture,
  deleteRenderTarget,
  uniformLocations,
  type RenderTarget,
} from './glutil'
import adjustFragment from './shaders/adjust.frag.glsl?raw'
import baseFragment from './shaders/base.frag.glsl?raw'
import blurFragment from './shaders/blur.frag.glsl?raw'
import finishFragment from './shaders/finish.frag.glsl?raw'
import fullscreenVertex from './shaders/fullscreen.vert.glsl?raw'
import tableFragment from './shaders/table.frag.glsl?raw'
import { GAMMA_LUT_SIZE, tableUniforms, type TableUniforms } from './table'

export { PROPHOTO_TO_SRGB }

/** WebGL2 or EXT_color_buffer_float is missing. */
export class RendererUnavailable extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RendererUnavailable'
  }
}

/** The WebGL context was lost (the browser reclaimed the GPU, for example under memory pressure). */
export class ContextLost extends Error {
  constructor(message = 'the WebGL context is lost') {
    super(message)
    this.name = 'ContextLost'
  }
}

export interface RenderView {
  /** Area of the image to render, in image pixels. */
  x: number
  y: number
  width: number
  height: number
  /** Size of the rendered result in pixels (the canvas takes this size). */
  outWidth: number
  outHeight: number
}

export interface SourceImage {
  width: number
  height: number
  /** Camera-space linear RGB, white balance applied, 3 values per pixel, 65535 = clip. */
  data: Uint16Array
  /** The framing, in image pixels, on which the vignette is centred; the whole image by default. */
  crop?: Crop
}

export interface Renderer {
  /**
   * keepData false: the renderer drops its reference to img.data once uploaded, so the caller can free the pixels;
   * after a context loss the image then cannot come back and render() throws ContextLost.
   */
  setImage(img: SourceImage, options?: { keepData?: boolean }): void
  /**
   * Changes the framing the vignette is centred on (image pixels, inside the image), keeping the uploaded image and the
   * blurred maps, which do not depend on it. Throws before setImage; a restored context keeps the last crop set.
   */
  setCrop(crop: Crop): void
  /** null: identity matrix and no hue/saturation map (wrong colours). An empty hueSat: the matrix alone. */
  setCamera(t: CameraTransform | null): void
  setRecipe(r: RenderRecipe): void
  /** Renders the view (the whole image at its own size by default) and shows it on the canvas. */
  render(view?: RenderView): void
  /**
   * RGBA, sRGB encoded, of the last render; rows top to bottom. Throws ContextLost when the context is lost before or
   * during the read: a lost context reads zeros without any error, and its lost event arrives only later.
   */
  readPixels(): Uint8Array
  /** True from the moment the context is lost, before its asynchronous webglcontextlost event. */
  isContextLost(): boolean
  onContextRestored(cb: () => void): void
  /** Frees everything and loses the WebGL context: the canvas cannot hold another renderer. */
  destroy(): void
}

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1]

const BASE_UNIFORMS = [
  'u_source',
  'u_view',
  'u_outSize',
  'u_cameraToProPhoto',
  'u_hueSatEnabled',
  'u_hueSat',
  'u_hueSatDims',
  'u_exposureGain',
  'u_lookEnabled',
  'u_look',
  'u_lookDims',
  'u_baseCurveEnabled',
  'u_baseCurve',
] as const
const ADJUST_UNIFORMS = [
  'u_input',
  'u_view',
  'u_outSize',
  'u_imageSize',
  'u_fineMap',
  'u_coarseMap',
  'u_highlightsStops',
  'u_shadowsStops',
  'u_toneZones',
  'u_dehaze',
  'u_dehazeSaturation',
  'u_clarity',
  'u_texture',
  'u_levels',
  'u_contrastExponent',
  'u_curvesEnabled',
  'u_curves',
  'u_curveRow',
  'u_calibrationEnabled',
  'u_calibration',
  'u_shadowTint',
  'u_hslEnabled',
  'u_hsl',
  'u_proPhotoToSrgb',
  'u_vibrance',
  'u_saturationFactor',
  'u_gradeEnabled',
  'u_grade',
  'u_gradePivot',
  'u_gradeExponent',
  'u_grayscale',
] as const
const TABLE_UNIFORMS = [
  'u_input',
  'u_table',
  'u_divisions',
  'u_amount',
  'u_matrixEnabled',
  'u_encodeMatrix',
  'u_decodeMatrix',
  'u_extendGamut',
  'u_gammaEnabled',
  'u_gamma',
] as const
const BLUR_UNIFORMS = ['u_input', 'u_luma', 'u_outSize', 'u_step', 'u_sigma', 'u_radius'] as const
const FINISH_UNIFORMS = [
  'u_input',
  'u_proPhotoToSrgb',
  'u_view',
  'u_outSize',
  'u_crop',
  'u_vignetteStops',
  'u_vignetteShape',
  'u_grainAmount',
  'u_grainCell',
  'u_grainRoughness',
  'u_seed',
] as const

/** Texture units, one per sampler so that samplers of different types never share a unit. */
const UNIT = { source: 0, hueSat: 1, look: 2, baseCurve: 3, input: 4, curves: 5, fineMap: 6, coarseMap: 7, rgbTable: 8, gamma: 9 } as const

const NEUTRAL_RECIPE: RenderRecipe = { layers: [], tables: [], seed: 1, baseCurveEnabled: true }

/** One uploaded RGB table: its 3D texture (RGB16UI), its gamma lookup tables (R32F, encode and decode rows) if any. */
interface TableTexture {
  texture: WebGLTexture
  gamma: WebGLTexture | null
  uniforms: TableUniforms
}

interface Resources {
  baseProgram: WebGLProgram
  base: Record<(typeof BASE_UNIFORMS)[number], WebGLUniformLocation | null>
  adjustProgram: WebGLProgram
  adjust: Record<(typeof ADJUST_UNIFORMS)[number], WebGLUniformLocation | null>
  tableProgram: WebGLProgram
  table: Record<(typeof TABLE_UNIFORMS)[number], WebGLUniformLocation | null>
  blurProgram: WebGLProgram
  blur: Record<(typeof BLUR_UNIFORMS)[number], WebGLUniformLocation | null>
  finishProgram: WebGLProgram
  finish: Record<(typeof FINISH_UNIFORMS)[number], WebGLUniformLocation | null>
  vao: WebGLVertexArrayObject
  baseCurve: WebGLTexture
  source: WebGLTexture | null
  hueSat: WebGLTexture | null
  look: WebGLTexture | null
  /** The curves of every layer, four rows per layer. */
  curves: WebGLTexture | null
  /** One entry per distinct table object of the current recipe. */
  rgbTables: Map<RgbTable, TableTexture>
  baseTarget: RenderTarget | null
  /** Second linear target: the adjust passes alternate between it and baseTarget. */
  adjustTarget: RenderTarget | null
  outputTarget: RenderTarget | null
  /** Blurred encoded luminance of the whole image's base pass (R16F, linear filtering), built when a layer needs them. */
  fineMap: RenderTarget | null
  coarseMap: RenderTarget | null
  /** The base-pass state the maps were built from; null when there are none. */
  mapsKey: string | null
}

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas

/** An area of the image in image pixels. */
type Area = Pick<RenderView, 'x' | 'y' | 'width' | 'height'>

/** Size of a map whose long edge is at most longEdge pixels, never larger than the image. */
function mapSize(img: { width: number; height: number }, longEdge: number): [number, number] {
  const scale = Math.min(1, longEdge / Math.max(img.width, img.height))
  return [Math.max(1, Math.round(img.width * scale)), Math.max(1, Math.round(img.height * scale))]
}

function checkCrop(crop: Crop, img: { width: number; height: number }): void {
  const { left, top, width, height } = crop
  if (width <= 0 || height <= 0 || left < 0 || top < 0 || left + width > img.width || top + height > img.height) {
    throw new Error(`crop ${JSON.stringify(crop)} lies outside the ${img.width}x${img.height} image`)
  }
}

export function createRenderer(canvas: AnyCanvas): Renderer {
  const gl = (canvas as HTMLCanvasElement).getContext('webgl2', {
    alpha: false,
    antialias: false, // the default framebuffer must not be multisampled to receive blitFramebuffer
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false,
  }) as WebGL2RenderingContext | null
  if (!gl) throw new RendererUnavailable('WebGL2 is not available')
  if (!gl.getExtension('EXT_color_buffer_float')) throw new RendererUnavailable('EXT_color_buffer_float is not available')

  /** data is null once uploaded when setImage was told not to keep it. */
  let image: { width: number; height: number; crop: Crop; data: Uint16Array | null } | null = null
  /** Counts setImage and setCamera calls: the blurred maps depend on both. */
  let generation = 0
  let camera: CameraTransform | null = null
  let recipe: RenderRecipe = NEUTRAL_RECIPE
  let resources: Resources | null = null
  const restoredCallbacks: (() => void)[] = []
  build()

  function build(): void {
    // Extensions must be enabled again on a restored context.
    gl!.getExtension('EXT_color_buffer_float')
    const baseProgram = compileProgram(gl!, fullscreenVertex, baseFragment)
    const adjustProgram = compileProgram(gl!, fullscreenVertex, adjustFragment)
    const blurProgram = compileProgram(gl!, fullscreenVertex, blurFragment)
    const tableProgram = compileProgram(gl!, fullscreenVertex, tableFragment)
    const finishProgram = compileProgram(gl!, fullscreenVertex, finishFragment)
    const curve = createTexture(gl!, gl!.TEXTURE_2D)
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.R32F, BASE_CURVE_TABLE.length, 1, 0, gl!.RED, gl!.FLOAT, BASE_CURVE_TABLE)
    const built: Resources = {
      baseProgram,
      base: uniformLocations(gl!, baseProgram, BASE_UNIFORMS),
      adjustProgram,
      adjust: uniformLocations(gl!, adjustProgram, ADJUST_UNIFORMS),
      tableProgram,
      table: uniformLocations(gl!, tableProgram, TABLE_UNIFORMS),
      blurProgram,
      blur: uniformLocations(gl!, blurProgram, BLUR_UNIFORMS),
      finishProgram,
      finish: uniformLocations(gl!, finishProgram, FINISH_UNIFORMS),
      vao: gl!.createVertexArray(),
      baseCurve: curve,
      source: null,
      hueSat: null,
      look: null,
      curves: null,
      rgbTables: new Map(),
      baseTarget: null,
      adjustTarget: null,
      outputTarget: null,
      fineMap: null,
      coarseMap: null,
      mapsKey: null,
    }
    resources = built
    uploadImage()
    uploadCamera()
    uploadCurves()
    uploadRgbTables()
  }

  function uploadCurves(): void {
    if (!resources) return
    gl!.deleteTexture(resources.curves)
    resources.curves = null
    if (recipe.layers.length === 0) return
    const rows = new Float32Array(CURVE_SIZE * 4 * recipe.layers.length)
    recipe.layers.forEach((layer, i) => rows.set(layer.curveLut, CURVE_SIZE * 4 * i))
    resources.curves = createTexture(gl!, gl!.TEXTURE_2D)
    gl!.pixelStorei(gl!.UNPACK_ALIGNMENT, 4)
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.R32F, CURVE_SIZE, 4 * recipe.layers.length, 0, gl!.RED, gl!.FLOAT, rows)
  }

  /**
   * Keeps one texture per distinct table object of the recipe: uploads the tables not yet uploaded and deletes those
   * the recipe no longer holds. A restored context starts with an empty map, so every table is uploaded again.
   */
  function uploadRgbTables(): void {
    if (!resources) return
    const tables = resources.rgbTables
    const wanted = new Set(recipe.tables.map((t) => t.table))
    for (const [table, uploaded] of tables) {
      if (wanted.has(table)) continue
      gl!.deleteTexture(uploaded.texture)
      gl!.deleteTexture(uploaded.gamma)
      tables.delete(table)
    }
    for (const table of wanted) {
      if (tables.has(table)) continue
      const uniforms = tableUniforms(table)
      const n = table.divisions
      const texture = createTexture(gl!, gl!.TEXTURE_3D)
      gl!.pixelStorei(gl!.UNPACK_ALIGNMENT, 1)
      gl!.texImage3D(gl!.TEXTURE_3D, 0, gl!.RGB16UI, n, n, n, 0, gl!.RGB_INTEGER, gl!.UNSIGNED_SHORT, table.samples)
      let gamma: WebGLTexture | null = null
      if (uniforms.gammaLut) {
        gamma = createTexture(gl!, gl!.TEXTURE_2D)
        gl!.pixelStorei(gl!.UNPACK_ALIGNMENT, 4)
        gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.R32F, GAMMA_LUT_SIZE + 1, 2, 0, gl!.RED, gl!.FLOAT, uniforms.gammaLut)
      }
      tables.set(table, { texture, gamma, uniforms })
    }
  }

  function uploadImage(): void {
    if (!resources || !image?.data) return
    gl!.deleteTexture(resources.source)
    resources.source = createTexture(gl!, gl!.TEXTURE_2D)
    gl!.pixelStorei(gl!.UNPACK_ALIGNMENT, 1)
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGB16UI, image.width, image.height, 0, gl!.RGB_INTEGER, gl!.UNSIGNED_SHORT, image.data)
  }

  function uploadCamera(): void {
    if (!resources) return
    gl!.deleteTexture(resources.hueSat)
    gl!.deleteTexture(resources.look)
    // A transform without a hue/sat map (LibRaw's matrix) has an empty table.
    resources.hueSat = camera && camera.hueSat.length > 0 ? uploadTable(camera.hueSatDims, camera.hueSat) : null
    resources.look = camera?.lookTableDims && camera.lookTable ? uploadTable(camera.lookTableDims, camera.lookTable) : null
  }

  /** A hue/saturation/value table as a 3D texture: x saturation, y hue, z value (the file's own order). */
  function uploadTable([hues, sats, vals]: [number, number, number], data: Float32Array): WebGLTexture {
    if (data.length !== hues * sats * vals * 3) throw new Error(`table of ${data.length} values does not match ${hues}x${sats}x${vals}`)
    const texture = createTexture(gl!, gl!.TEXTURE_3D)
    gl!.pixelStorei(gl!.UNPACK_ALIGNMENT, 4)
    gl!.texImage3D(gl!.TEXTURE_3D, 0, gl!.RGB32F, sats, hues, vals, 0, gl!.RGB, gl!.FLOAT, data)
    return texture
  }

  function targets(width: number, height: number): { base: RenderTarget; adjust: RenderTarget; output: RenderTarget } {
    const r = resources!
    if (r.baseTarget?.width !== width || r.baseTarget.height !== height) {
      deleteRenderTarget(gl!, r.baseTarget)
      deleteRenderTarget(gl!, r.adjustTarget)
      deleteRenderTarget(gl!, r.outputTarget)
      r.baseTarget = createRenderTarget(gl!, width, height, gl!.RGBA16F)
      r.adjustTarget = createRenderTarget(gl!, width, height, gl!.RGBA16F)
      r.outputTarget = createRenderTarget(gl!, width, height, gl!.RGBA8)
    }
    return { base: r.baseTarget!, adjust: r.adjustTarget!, output: r.outputTarget! }
  }

  /** Exposure of the base pass in stops: the layers' summed exposure and the camera profile's offset. */
  function baseExposure(): number {
    const exposure = recipe.layers.reduce((sum, layer) => sum + layer.exposure, 0)
    return EXPOSURE_STOPS_PER_UNIT * exposure + (camera?.baselineExposureOffset ?? 0)
  }

  /** The base curve is applied when the recipe enables it and the picture is not already developed. */
  function baseCurveOn(): boolean {
    return recipe.baseCurveEnabled && !camera?.developed
  }

  /** The base pass of an area of the image (image pixels) into a target, at the target's size. */
  function drawBase(area: Area, to: RenderTarget): void {
    const r = resources!
    const b = r.base
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, to.framebuffer)
    gl!.viewport(0, 0, to.width, to.height)
    gl!.useProgram(r.baseProgram)
    bind(UNIT.source, gl!.TEXTURE_2D, r.source, b.u_source)
    bind(UNIT.hueSat, gl!.TEXTURE_3D, r.hueSat, b.u_hueSat)
    bind(UNIT.look, gl!.TEXTURE_3D, r.look, b.u_look)
    bind(UNIT.baseCurve, gl!.TEXTURE_2D, r.baseCurve, b.u_baseCurve)
    gl!.uniform4f(b.u_view, area.x, area.y, area.width, area.height)
    gl!.uniform2f(b.u_outSize, to.width, to.height)
    gl!.uniformMatrix3fv(b.u_cameraToProPhoto, true, camera?.cameraToProPhoto ?? IDENTITY)
    gl!.uniform1i(b.u_hueSatEnabled, r.hueSat ? 1 : 0)
    gl!.uniform3i(b.u_hueSatDims, ...(camera?.hueSatDims ?? [1, 1, 1]))
    gl!.uniform1f(b.u_exposureGain, 2 ** baseExposure())
    gl!.uniform1i(b.u_lookEnabled, r.look ? 1 : 0)
    gl!.uniform3i(b.u_lookDims, ...(camera?.lookTableDims ?? [1, 1, 1]))
    gl!.uniform1i(b.u_baseCurveEnabled, baseCurveOn() ? 1 : 0)
    gl!.drawArrays(gl!.TRIANGLES, 0, 3)
  }

  function deleteMaps(): void {
    if (!resources) return
    deleteRenderTarget(gl!, resources.fineMap)
    deleteRenderTarget(gl!, resources.coarseMap)
    resources.fineMap = null
    resources.coarseMap = null
    resources.mapsKey = null
  }

  /**
   * Builds the blurred luminance maps unless those of the current base pass exist: the base pass of the whole image at
   * the fine map's size, blurred horizontally (turning colour into encoded luminance) and vertically; the coarse map
   * blurs the fine map again at its own size. Intermediate targets are freed at once.
   */
  function ensureMaps(): void {
    const r = resources!
    const img = image!
    const key = `${generation}|${baseExposure()}|${baseCurveOn()}`
    if (r.mapsKey === key) return
    deleteMaps()
    const [fineWidth, fineHeight] = mapSize(img, FINE_MAP_LONG_EDGE)
    const [coarseWidth, coarseHeight] = mapSize(img, COARSE_MAP_LONG_EDGE)
    const fineSigma = FINE_BLUR_RADIUS * Math.max(fineWidth, fineHeight)
    const coarseSigma = COARSE_BLUR_RADIUS * Math.max(coarseWidth, coarseHeight)

    const colour = filteredTarget(fineWidth, fineHeight, gl!.RGBA16F)
    drawBase({ x: 0, y: 0, width: img.width, height: img.height }, colour)
    const fineRows = filteredTarget(fineWidth, fineHeight, gl!.R16F)
    drawBlur(colour, fineRows, true, fineSigma, true)
    deleteRenderTarget(gl!, colour)
    const fine = filteredTarget(fineWidth, fineHeight, gl!.R16F)
    drawBlur(fineRows, fine, false, fineSigma, false)
    deleteRenderTarget(gl!, fineRows)

    const coarseRows = filteredTarget(coarseWidth, coarseHeight, gl!.R16F)
    drawBlur(fine, coarseRows, true, coarseSigma, false)
    const coarse = filteredTarget(coarseWidth, coarseHeight, gl!.R16F)
    drawBlur(coarseRows, coarse, false, coarseSigma, false)
    deleteRenderTarget(gl!, coarseRows)

    r.fineMap = fine
    r.coarseMap = coarse
    r.mapsKey = key
  }

  /** A render target sampled with linear filtering. */
  function filteredTarget(width: number, height: number, format: number): RenderTarget {
    const target = createRenderTarget(gl!, width, height, format)
    gl!.bindTexture(gl!.TEXTURE_2D, target.texture)
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.LINEAR)
    gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.LINEAR)
    return target
  }

  /** One direction of the Gaussian blur, sigma in pixels of the target. */
  function drawBlur(from: RenderTarget, to: RenderTarget, horizontal: boolean, sigma: number, luma: boolean): void {
    const r = resources!
    const b = r.blur
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, to.framebuffer)
    gl!.viewport(0, 0, to.width, to.height)
    gl!.useProgram(r.blurProgram)
    bind(UNIT.input, gl!.TEXTURE_2D, from.texture, b.u_input)
    gl!.uniform1i(b.u_luma, luma ? 1 : 0)
    gl!.uniform2f(b.u_outSize, to.width, to.height)
    gl!.uniform2f(b.u_step, horizontal ? 1 / to.width : 0, horizontal ? 0 : 1 / to.height)
    gl!.uniform1f(b.u_sigma, sigma)
    gl!.uniform1i(b.u_radius, Math.ceil(3 * sigma))
    gl!.drawArrays(gl!.TRIANGLES, 0, 3)
  }

  /** One adjust pass: layer `index` of the recipe, from one linear target into the other; area as in drawBase. */
  function drawAdjust(index: number, area: Area, from: RenderTarget, to: RenderTarget): void {
    const r = resources!
    const a = r.adjust
    const u = adjustUniforms(recipe.layers[index], SRGB_TO_PROPHOTO)
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, to.framebuffer)
    gl!.viewport(0, 0, to.width, to.height)
    gl!.useProgram(r.adjustProgram)
    bind(UNIT.input, gl!.TEXTURE_2D, from.texture, a.u_input)
    bind(UNIT.curves, gl!.TEXTURE_2D, r.curves, a.u_curves)
    bind(UNIT.fineMap, gl!.TEXTURE_2D, r.fineMap?.texture ?? null, a.u_fineMap)
    bind(UNIT.coarseMap, gl!.TEXTURE_2D, r.coarseMap?.texture ?? null, a.u_coarseMap)
    gl!.uniform4f(a.u_view, area.x, area.y, area.width, area.height)
    gl!.uniform2f(a.u_outSize, to.width, to.height)
    gl!.uniform2f(a.u_imageSize, image!.width, image!.height)
    gl!.uniform1f(a.u_highlightsStops, u.highlightsStops)
    gl!.uniform1f(a.u_shadowsStops, u.shadowsStops)
    gl!.uniform2f(a.u_toneZones, ...u.toneZones)
    gl!.uniform1f(a.u_dehaze, u.dehaze)
    gl!.uniform1f(a.u_dehazeSaturation, u.dehazeSaturation)
    gl!.uniform1f(a.u_clarity, u.clarity)
    gl!.uniform1f(a.u_texture, u.texture)
    gl!.uniform2f(a.u_levels, ...u.levels)
    gl!.uniform1f(a.u_contrastExponent, u.contrastExponent)
    gl!.uniform1i(a.u_curvesEnabled, u.curves ? 1 : 0)
    gl!.uniform1i(a.u_curveRow, 4 * index)
    gl!.uniform1i(a.u_calibrationEnabled, u.calibration ? 1 : 0)
    gl!.uniformMatrix3fv(a.u_calibration, true, u.calibration ?? IDENTITY)
    gl!.uniform3f(a.u_shadowTint, ...u.shadowTint)
    gl!.uniform1i(a.u_hslEnabled, u.hsl ? 1 : 0)
    gl!.uniform3fv(a.u_hsl, u.hsl ?? new Float32Array(24))
    gl!.uniformMatrix3fv(a.u_proPhotoToSrgb, true, PROPHOTO_TO_SRGB)
    gl!.uniform1f(a.u_vibrance, u.vibrance)
    gl!.uniform1f(a.u_saturationFactor, u.saturationFactor)
    gl!.uniform1i(a.u_gradeEnabled, u.grade ? 1 : 0)
    gl!.uniform4fv(a.u_grade, u.grade?.zones ?? new Float32Array(16))
    gl!.uniform1f(a.u_gradePivot, u.grade?.pivot ?? 0.5)
    gl!.uniform1f(a.u_gradeExponent, u.grade?.exponent ?? 2)
    gl!.uniform1i(a.u_grayscale, u.grayscale ? 1 : 0)
    gl!.drawArrays(gl!.TRIANGLES, 0, 3)
  }

  /** The table pass of one table of the recipe, from one linear target into the other; per pixel, so any view works. */
  function drawTable(entry: RecipeTable, from: RenderTarget, to: RenderTarget): void {
    const r = resources!
    const t = r.table
    const { table, amount } = entry
    const uploaded = r.rgbTables.get(table)!
    const u = uploaded.uniforms
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, to.framebuffer)
    gl!.viewport(0, 0, to.width, to.height)
    gl!.useProgram(r.tableProgram)
    bind(UNIT.input, gl!.TEXTURE_2D, from.texture, t.u_input)
    bind(UNIT.rgbTable, gl!.TEXTURE_3D, uploaded.texture, t.u_table)
    bind(UNIT.gamma, gl!.TEXTURE_2D, uploaded.gamma, t.u_gamma)
    gl!.uniform1i(t.u_divisions, table.divisions)
    gl!.uniform1f(t.u_amount, amount)
    gl!.uniform1i(t.u_matrixEnabled, u.encodeMatrix ? 1 : 0)
    gl!.uniformMatrix3fv(t.u_encodeMatrix, true, u.encodeMatrix ?? IDENTITY)
    gl!.uniformMatrix3fv(t.u_decodeMatrix, true, u.decodeMatrix ?? IDENTITY)
    gl!.uniform1i(t.u_extendGamut, u.extendGamut ? 1 : 0)
    gl!.uniform1i(t.u_gammaEnabled, u.gammaLut ? 1 : 0)
    gl!.drawArrays(gl!.TRIANGLES, 0, 3)
  }

  /** The finish pass (vignette, sRGB output, grain) from the last linear target into the RGBA8 output. */
  function drawFinish(area: Area, from: RenderTarget, to: RenderTarget): void {
    const r = resources!
    const f = r.finish
    const img = image!
    const u = finishUniforms(recipe.layers, Math.max(img.width, img.height))
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, to.framebuffer)
    gl!.viewport(0, 0, to.width, to.height)
    gl!.useProgram(r.finishProgram)
    bind(UNIT.input, gl!.TEXTURE_2D, from.texture, f.u_input)
    gl!.uniformMatrix3fv(f.u_proPhotoToSrgb, true, PROPHOTO_TO_SRGB)
    gl!.uniform4f(f.u_view, area.x, area.y, area.width, area.height)
    gl!.uniform2f(f.u_outSize, to.width, to.height)
    gl!.uniform4f(f.u_crop, img.crop.left, img.crop.top, img.crop.width, img.crop.height)
    gl!.uniform1f(f.u_vignetteStops, u.vignetteStops)
    gl!.uniform4f(f.u_vignetteShape, ...u.vignetteShape)
    gl!.uniform1f(f.u_grainAmount, u.grainAmount)
    gl!.uniform1f(f.u_grainCell, u.grainCell)
    gl!.uniform1f(f.u_grainRoughness, u.grainRoughness)
    gl!.uniform1ui(f.u_seed, recipe.seed >>> 0)
    gl!.drawArrays(gl!.TRIANGLES, 0, 3)
  }

  const onLost = (e: Event) => {
    e.preventDefault() // without this the browser never restores the context
    resources = null
  }
  const onRestored = () => {
    build()
    for (const cb of restoredCallbacks) cb()
  }
  const events = canvas as EventTarget
  events.addEventListener('webglcontextlost', onLost)
  events.addEventListener('webglcontextrestored', onRestored)

  return {
    setImage(img, options) {
      if (img.data.length !== img.width * img.height * 3) throw new Error('image data has the wrong length')
      const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
      if (img.width > max || img.height > max) throw new Error(`image ${img.width}x${img.height} exceeds the GPU limit of ${max}`)
      const crop = img.crop ?? { left: 0, top: 0, width: img.width, height: img.height }
      checkCrop(crop, img)
      image = { width: img.width, height: img.height, crop, data: img.data }
      generation++
      deleteMaps()
      uploadImage()
      if (options?.keepData === false) image.data = null
    },

    setCrop(crop) {
      if (!image) throw new Error('setCrop() before setImage()')
      checkCrop(crop, image)
      // Only the finish pass reads the crop: no upload, and the maps (keyed on the image, camera and base pass) stay.
      image.crop = { ...crop }
    },

    setCamera(t) {
      camera = t
      generation++
      deleteMaps()
      uploadCamera()
    },

    setRecipe(r) {
      r.layers.forEach((layer, i) => {
        if (layer.curveLut.length !== CURVE_SIZE * 4) throw new Error(`layer ${i}: curveLut must hold ${CURVE_SIZE * 4} values`)
        if (layer.hsl.length !== 24) throw new Error(`layer ${i}: hsl must hold 24 values`)
      })
      r.tables.forEach(({ table: t, after }, i) => {
        if (t.samples.length !== t.divisions ** 3 * 3) throw new Error(`table ${i}: samples must hold ${t.divisions ** 3 * 3} values`)
        if (!Number.isInteger(after) || after < 0) throw new Error(`table ${i}: after must be a whole number of layers, not ${after}`)
        if (i > 0 && after < r.tables[i - 1].after) throw new Error(`table ${i}: after (${after}) is below that of the table before it`)
      })
      recipe = r
      uploadCurves()
      uploadRgbTables()
    },

    render(view) {
      if (!image) throw new Error('render() before setImage()')
      // Context lost: onContextRestored tells the caller when to render again.
      if (!resources || gl.isContextLost()) return
      const v = view ?? { x: 0, y: 0, width: image.width, height: image.height, outWidth: image.width, outHeight: image.height }
      const r = resources
      if (!r.source) throw new ContextLost('the WebGL context was restored but the image was set without keeping its pixels')
      gl.bindVertexArray(r.vao)
      if (recipe.layers.some(usesLocalMaps)) ensureMaps()
      const { base, adjust, output } = targets(v.outWidth, v.outHeight)

      drawBase(v, base)
      let linear = base
      const step = (draw: (from: RenderTarget, to: RenderTarget) => void) => {
        const next = linear === base ? adjust : base
        draw(linear, next)
        linear = next
      }
      // Before layer i, the tables whose after is i (the last round also takes any after beyond the layers), in list
      // order; after never decreases along the list, so one index walks it.
      const { layers, tables } = recipe
      let nextTable = 0
      for (let i = 0; i <= layers.length; i++) {
        while (nextTable < tables.length && (tables[nextTable].after <= i || i === layers.length)) {
          const entry = tables[nextTable++]
          step((from, to) => drawTable(entry, from, to))
        }
        if (i < layers.length) step((from, to) => drawAdjust(i, v, from, to))
      }
      drawFinish(v, linear, output)

      // Targets hold the top row at y = 0; the canvas has it at the top, so the copy flips vertically.
      if (canvas.width !== v.outWidth) canvas.width = v.outWidth
      if (canvas.height !== v.outHeight) canvas.height = v.outHeight
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, output.framebuffer)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
      gl.blitFramebuffer(0, 0, v.outWidth, v.outHeight, 0, v.outHeight, v.outWidth, 0, gl.COLOR_BUFFER_BIT, gl.NEAREST)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.bindVertexArray(null)
    },

    readPixels() {
      if (!resources || gl.isContextLost()) throw new ContextLost()
      const target = resources.outputTarget
      if (!target) throw new Error('readPixels() before render()')
      const pixels = new Uint8Array(target.width * target.height * 4)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.framebuffer)
      gl.readPixels(0, 0, target.width, target.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
      if (gl.isContextLost()) throw new ContextLost('the WebGL context was lost while reading the pixels')
      return pixels
    },

    isContextLost() {
      return gl.isContextLost()
    },

    onContextRestored(cb) {
      restoredCallbacks.push(cb)
    },

    destroy() {
      events.removeEventListener('webglcontextlost', onLost)
      events.removeEventListener('webglcontextrestored', onRestored)
      const r = resources
      resources = null
      image = null
      if (r) {
        gl.deleteProgram(r.baseProgram)
        gl.deleteProgram(r.adjustProgram)
        gl.deleteProgram(r.blurProgram)
        gl.deleteProgram(r.tableProgram)
        gl.deleteProgram(r.finishProgram)
        gl.deleteVertexArray(r.vao)
        for (const t of [r.baseCurve, r.source, r.hueSat, r.look, r.curves]) gl.deleteTexture(t)
        for (const { texture, gamma } of r.rgbTables.values()) {
          gl.deleteTexture(texture)
          gl.deleteTexture(gamma)
        }
        deleteRenderTarget(gl, r.baseTarget)
        deleteRenderTarget(gl, r.adjustTarget)
        deleteRenderTarget(gl, r.outputTarget)
        deleteRenderTarget(gl, r.fineMap)
        deleteRenderTarget(gl, r.coarseMap)
      }
      // Frees the context and its drawing buffer now instead of whenever the canvas is collected; the canvas cannot
      // hold a renderer again.
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }

  function bind(unit: number, target: number, texture: WebGLTexture | null, location: WebGLUniformLocation | null): void {
    gl!.activeTexture(gl!.TEXTURE0 + unit)
    gl!.bindTexture(target, texture)
    gl!.uniform1i(location, unit)
  }
}
