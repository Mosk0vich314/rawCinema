// WebGL2 renderer. Passes: "base" into an RGBA16F target (camera profile, the summed exposure of the layers, look
// table, hue-preserving base tone curve, giving base-curved linear ProPhoto), one "adjust" pass per settings layer
// (global controls; RGBA16F targets used in turn) and "output" (ProPhoto to sRGB, clip, sRGB encoding, into an RGBA8
// target that readPixels reads and that is copied to the canvas). Textures and programs persist across renders and are
// all rebuilt when a lost context is restored.

import type { CameraTransform } from '../../domain/dcp/cameraTransform'
import { CURVE_SIZE, type RenderRecipe } from '../../domain/recipe/layer'
import { BASE_CURVE_TABLE } from '../baseCurve'
import { EXPOSURE_STOPS_PER_UNIT } from '../tuning'
import { adjustUniforms } from './adjust'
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
import fullscreenVertex from './shaders/fullscreen.vert.glsl?raw'
import outputFragment from './shaders/output.frag.glsl?raw'

/** WebGL2 or EXT_color_buffer_float is missing. */
export class RendererUnavailable extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RendererUnavailable'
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

export interface Renderer {
  /** Camera-space linear RGB, white balance applied, 3 values per pixel, 65535 = clip. */
  setImage(img: { width: number; height: number; data: Uint16Array }): void
  /** null: identity matrix and no hue/saturation map (approximate colours). */
  setCamera(t: CameraTransform | null): void
  setRecipe(r: RenderRecipe): void
  /** Renders the view (the whole image at its own size by default) and shows it on the canvas. */
  render(view?: RenderView): void
  /** RGBA, sRGB encoded, of the last render; rows top to bottom. */
  readPixels(): Uint8Array
  onContextRestored(cb: () => void): void
  destroy(): void
}

/**
 * ProPhoto and sRGB to XYZ D50 as defined in the DNG SDK 1.7.1 (dng_color_space.cpp), each row scaled so that the
 * space's white maps exactly to D50 as dng_color_space::SetMatrixToPCS does.
 */
const D50_XY = [0.3457, 0.3585]
const D50_XYZ = [D50_XY[0] / D50_XY[1], 1, (1 - D50_XY[0] - D50_XY[1]) / D50_XY[1]]
const PROPHOTO_TO_PCS = whiteToD50([0.7977, 0.1352, 0.0313, 0.288, 0.7119, 0.0001, 0, 0, 0.8249])
const SRGB_TO_PCS = whiteToD50([0.4361, 0.3851, 0.1431, 0.2225, 0.7169, 0.0606, 0.0139, 0.0971, 0.7141])
/** Linear ProPhoto to linear sRGB, row-major. */
export const PROPHOTO_TO_SRGB = multiply(invert(SRGB_TO_PCS), PROPHOTO_TO_PCS)
const SRGB_TO_PROPHOTO = invert(PROPHOTO_TO_SRGB)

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
const OUTPUT_UNIFORMS = ['u_input', 'u_proPhotoToSrgb'] as const

/** Texture units, one per sampler so that samplers of different types never share a unit. */
const UNIT = { source: 0, hueSat: 1, look: 2, baseCurve: 3, input: 4, curves: 5 } as const

const NEUTRAL_RECIPE: RenderRecipe = { layers: [], table: null, tablePosition: 'afterLayers', seed: 1, baseCurveEnabled: true }

interface Resources {
  baseProgram: WebGLProgram
  base: Record<(typeof BASE_UNIFORMS)[number], WebGLUniformLocation | null>
  adjustProgram: WebGLProgram
  adjust: Record<(typeof ADJUST_UNIFORMS)[number], WebGLUniformLocation | null>
  outputProgram: WebGLProgram
  output: Record<(typeof OUTPUT_UNIFORMS)[number], WebGLUniformLocation | null>
  vao: WebGLVertexArrayObject
  baseCurve: WebGLTexture
  source: WebGLTexture | null
  hueSat: WebGLTexture | null
  look: WebGLTexture | null
  /** The curves of every layer, four rows per layer. */
  curves: WebGLTexture | null
  baseTarget: RenderTarget | null
  /** Second linear target: the adjust passes alternate between it and baseTarget. */
  adjustTarget: RenderTarget | null
  outputTarget: RenderTarget | null
}

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas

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

  let image: { width: number; height: number; data: Uint16Array } | null = null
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
    const outputProgram = compileProgram(gl!, fullscreenVertex, outputFragment)
    const curve = createTexture(gl!, gl!.TEXTURE_2D)
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.R32F, BASE_CURVE_TABLE.length, 1, 0, gl!.RED, gl!.FLOAT, BASE_CURVE_TABLE)
    const built: Resources = {
      baseProgram,
      base: uniformLocations(gl!, baseProgram, BASE_UNIFORMS),
      adjustProgram,
      adjust: uniformLocations(gl!, adjustProgram, ADJUST_UNIFORMS),
      outputProgram,
      output: uniformLocations(gl!, outputProgram, OUTPUT_UNIFORMS),
      vao: gl!.createVertexArray(),
      baseCurve: curve,
      source: null,
      hueSat: null,
      look: null,
      curves: null,
      baseTarget: null,
      adjustTarget: null,
      outputTarget: null,
    }
    resources = built
    uploadImage()
    uploadCamera()
    uploadCurves()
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

  function uploadImage(): void {
    if (!resources || !image) return
    gl!.deleteTexture(resources.source)
    resources.source = createTexture(gl!, gl!.TEXTURE_2D)
    gl!.pixelStorei(gl!.UNPACK_ALIGNMENT, 1)
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGB16UI, image.width, image.height, 0, gl!.RGB_INTEGER, gl!.UNSIGNED_SHORT, image.data)
  }

  function uploadCamera(): void {
    if (!resources) return
    gl!.deleteTexture(resources.hueSat)
    gl!.deleteTexture(resources.look)
    resources.hueSat = camera ? uploadTable(camera.hueSatDims, camera.hueSat) : null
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

  /** One adjust pass: layer `index` of the recipe, from one linear target into the other. */
  function drawAdjust(index: number, from: RenderTarget, to: RenderTarget): void {
    const r = resources!
    const a = r.adjust
    const u = adjustUniforms(recipe.layers[index], SRGB_TO_PROPHOTO)
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, to.framebuffer)
    gl!.useProgram(r.adjustProgram)
    bind(UNIT.input, gl!.TEXTURE_2D, from.texture, a.u_input)
    bind(UNIT.curves, gl!.TEXTURE_2D, r.curves, a.u_curves)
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
    setImage(img) {
      if (img.data.length !== img.width * img.height * 3) throw new Error('image data has the wrong length')
      const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
      if (img.width > max || img.height > max) throw new Error(`image ${img.width}x${img.height} exceeds the GPU limit of ${max}`)
      image = img
      uploadImage()
    },

    setCamera(t) {
      camera = t
      uploadCamera()
    },

    setRecipe(r) {
      r.layers.forEach((layer, i) => {
        if (layer.curveLut.length !== CURVE_SIZE * 4) throw new Error(`layer ${i}: curveLut must hold ${CURVE_SIZE * 4} values`)
        if (layer.hsl.length !== 24) throw new Error(`layer ${i}: hsl must hold 24 values`)
      })
      recipe = r
      uploadCurves()
    },

    render(view) {
      if (!image) throw new Error('render() before setImage()')
      if (!resources) return // context lost: onContextRestored tells the caller when to render again
      const v = view ?? { x: 0, y: 0, width: image.width, height: image.height, outWidth: image.width, outHeight: image.height }
      const { base, adjust, output } = targets(v.outWidth, v.outHeight)
      const r = resources
      gl.bindVertexArray(r.vao)
      gl.viewport(0, 0, v.outWidth, v.outHeight)

      gl.bindFramebuffer(gl.FRAMEBUFFER, base.framebuffer)
      gl.useProgram(r.baseProgram)
      bind(UNIT.source, gl.TEXTURE_2D, r.source, r.base.u_source)
      bind(UNIT.hueSat, gl.TEXTURE_3D, r.hueSat, r.base.u_hueSat)
      bind(UNIT.look, gl.TEXTURE_3D, r.look, r.base.u_look)
      bind(UNIT.baseCurve, gl.TEXTURE_2D, r.baseCurve, r.base.u_baseCurve)
      gl.uniform4f(r.base.u_view, v.x, v.y, v.width, v.height)
      gl.uniform2f(r.base.u_outSize, v.outWidth, v.outHeight)
      gl.uniformMatrix3fv(r.base.u_cameraToProPhoto, true, camera?.cameraToProPhoto ?? IDENTITY)
      gl.uniform1i(r.base.u_hueSatEnabled, r.hueSat ? 1 : 0)
      gl.uniform3i(r.base.u_hueSatDims, ...(camera?.hueSatDims ?? [1, 1, 1]))
      const exposure = recipe.layers.reduce((sum, layer) => sum + layer.exposure, 0)
      const ev = EXPOSURE_STOPS_PER_UNIT * exposure + (camera?.baselineExposureOffset ?? 0)
      gl.uniform1f(r.base.u_exposureGain, 2 ** ev)
      gl.uniform1i(r.base.u_lookEnabled, r.look ? 1 : 0)
      gl.uniform3i(r.base.u_lookDims, ...(camera?.lookTableDims ?? [1, 1, 1]))
      gl.uniform1i(r.base.u_baseCurveEnabled, recipe.baseCurveEnabled ? 1 : 0)
      gl.drawArrays(gl.TRIANGLES, 0, 3)

      let linear = base
      recipe.layers.forEach((_, i) => {
        const next = linear === base ? adjust : base
        drawAdjust(i, linear, next)
        linear = next
      })

      gl.bindFramebuffer(gl.FRAMEBUFFER, output.framebuffer)
      gl.useProgram(r.outputProgram)
      bind(UNIT.input, gl.TEXTURE_2D, linear.texture, r.output.u_input)
      gl.uniformMatrix3fv(r.output.u_proPhotoToSrgb, true, PROPHOTO_TO_SRGB)
      gl.drawArrays(gl.TRIANGLES, 0, 3)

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
      const target = resources?.outputTarget
      if (!target) throw new Error(resources ? 'readPixels() before render()' : 'the WebGL context is lost')
      const pixels = new Uint8Array(target.width * target.height * 4)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.framebuffer)
      gl.readPixels(0, 0, target.width, target.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
      return pixels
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
      if (!r) return
      gl.deleteProgram(r.baseProgram)
      gl.deleteProgram(r.adjustProgram)
      gl.deleteProgram(r.outputProgram)
      gl.deleteVertexArray(r.vao)
      for (const t of [r.baseCurve, r.source, r.hueSat, r.look, r.curves]) gl.deleteTexture(t)
      deleteRenderTarget(gl, r.baseTarget)
      deleteRenderTarget(gl, r.adjustTarget)
      deleteRenderTarget(gl, r.outputTarget)
    },
  }

  function bind(unit: number, target: number, texture: WebGLTexture | null, location: WebGLUniformLocation | null): void {
    gl!.activeTexture(gl!.TEXTURE0 + unit)
    gl!.bindTexture(target, texture)
    gl!.uniform1i(location, unit)
  }
}

function whiteToD50(m: number[]): number[] {
  return m.map((v, i) => {
    const row = Math.floor(i / 3)
    return (v * D50_XYZ[row]) / (m[row * 3] + m[row * 3 + 1] + m[row * 3 + 2])
  })
}

function multiply(a: number[], b: number[]): number[] {
  return Array.from({ length: 9 }, (_, i) => {
    const r = Math.floor(i / 3)
    const c = i % 3
    return a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]
  })
}

function invert(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, k] = m
  const det = a * (e * k - f * h) - b * (d * k - f * g) + c * (d * h - e * g)
  return [
    (e * k - f * h) / det,
    (c * h - b * k) / det,
    (b * f - c * e) / det,
    (f * g - d * k) / det,
    (a * k - c * g) / det,
    (c * d - a * f) / det,
    (d * h - e * g) / det,
    (b * g - a * h) / det,
    (a * e - b * d) / det,
  ]
}
