// Command-line options of the comparison tool (run.mjs) and the per-run override of tuning constants.
import { parseArgs } from 'node:util'

export const EXTRA_EXPOSURE = 'extraExposure'

/**
 * Short names of the controls a calibration reference may set (any other name starting with a capital letter is
 * taken as a crs setting name as it is); hue-, sat- and lum-<band> name the HSL sliders.
 */
export const CALIBRATION_CONTROLS = {
  exposure: 'Exposure2012',
  contrast: 'Contrast2012',
  highlights: 'Highlights2012',
  shadows: 'Shadows2012',
  whites: 'Whites2012',
  blacks: 'Blacks2012',
  texture: 'Texture',
  clarity: 'Clarity2012',
  dehaze: 'Dehaze',
  vibrance: 'Vibrance',
  saturation: 'Saturation',
  vignette: 'PostCropVignetteAmount',
  parametricshadows: 'ParametricShadows',
  parametricdarks: 'ParametricDarks',
  parametriclights: 'ParametricLights',
  parametrichighlights: 'ParametricHighlights',
  shadowhue: 'SplitToningShadowHue',
  shadowsat: 'SplitToningShadowSaturation',
  midtonehue: 'ColorGradeMidtoneHue',
  midtonesat: 'ColorGradeMidtoneSat',
  highlighthue: 'SplitToningHighlightHue',
  highlightsat: 'SplitToningHighlightSaturation',
  balance: 'SplitToningBalance',
  blending: 'ColorGradeBlending',
}
/** Ends of the master point curve: curveblack+N lifts the black end to N, curvewhite-N lowers the white end to 255 - N. */
const CURVE_ENDS = { curveblack: 0, curvewhite: 1 }
const HSL_CHANNEL = { hue: 'Hue', sat: 'Saturation', lum: 'Luminance' }
const HSL_BANDS = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta']

function calibrationKey(control) {
  const short = CALIBRATION_CONTROLS[control.toLowerCase()]
  if (short) return short
  const hsl = /^(hue|sat|lum)-(\w+)$/i.exec(control)
  if (hsl && HSL_CHANNEL[hsl[1].toLowerCase()] && HSL_BANDS.includes(hsl[2].toLowerCase())) {
    const band = hsl[2].toLowerCase()
    return `${HSL_CHANNEL[hsl[1].toLowerCase()]}Adjustment${band[0].toUpperCase()}${band.slice(1)}`
  }
  if (/^[A-Z]\w*$/.test(control)) return control
  throw new Error(`unknown control "${control}" (short names: ${Object.keys(CALIBRATION_CONTROLS).join(', ')}, hue-/sat-/lum-<band>, or a crs setting name)`)
}

/**
 * Reads the name of a calibration reference (the part of <photo>-<name>.jpg after the photo): null when the name is
 * not "cal-..."; otherwise either "cal-film-<any text>" (the film profile the export names, every slider at zero:
 * film true, no values) or "cal-<control><signed value>" with more controls joined by "_" (no film profile), for
 * example "cal-shadows+50", "cal-exposure-1_contrast+20" or "cal-curveblack+14_curvewhite-9" (the master point
 * curve from (0, 14) to (255, 246)). Throws on a malformed name.
 */
export function parseCalibrationName(name) {
  if (!/^cal-/i.test(name)) return null
  const rest = name.slice(4)
  if (/^film-./i.test(rest)) return { film: true, values: {}, curves: {} }
  const values = {}
  let curve = null
  for (const part of rest.split('_')) {
    const m = /^(.+?)([+-]\d+(?:\.\d+)?)$/.exec(part)
    if (!m) throw new Error(`calibration reference "${name}": "${part}" is not <control><signed value> (for example shadows+50)`)
    const end = CURVE_ENDS[m[1].toLowerCase()]
    if (end !== undefined) {
      const v = Number(m[2])
      if (!Number.isInteger(v) || (end === 0 ? v < 0 || v > 254 : v > 0 || v < -254)) {
        throw new Error(`calibration reference "${name}": ${m[1]} takes a whole number, ${end === 0 ? '0 to +254' : '0 to -254'}`)
      }
      curve ??= [[0, 0], [255, 255]]
      curve[end] = end === 0 ? [0, v] : [255, 255 + v]
      continue
    }
    const key = calibrationKey(m[1])
    if (key in values) throw new Error(`calibration reference "${name}": ${key} is given twice`)
    values[key] = Number(m[2])
  }
  return { film: false, values, curves: curve ? { master: curve } : {} }
}

/** Names of the constants a tuning.ts source declares. */
export function tuningConstantNames(source) {
  return new Set([...source.matchAll(/^export const (\w+) =/gm)].map((m) => m[1]))
}

/**
 * Parses the arguments; throws an Error with a message for the user on anything invalid. options holds only the
 * recipe options given (the page fills in defaultRecipeOptions); label names the output folder.
 */
export function parseCompareArgs(argv, tuningNames) {
  const { values: args } = parseArgs({
    args: argv,
    options: {
      order: { type: 'string' },
      'table-position': { type: 'string' },
      seed: { type: 'string' },
      set: { type: 'string', multiple: true, default: [] },
      refs: { type: 'string', default: 'all' },
      label: { type: 'string' },
      drop: { type: 'string', multiple: true, default: [] },
      'allow-mismatch': { type: 'boolean', default: false },
    },
  })
  if (args.order && !['lookFirst', 'profileFirst'].includes(args.order)) throw new Error(`--order: lookFirst or profileFirst, not ${args.order}`)
  const tablePosition = args['table-position']
  if (tablePosition && !['afterLayers', 'betweenLayers'].includes(tablePosition)) {
    throw new Error(`--table-position: afterLayers or betweenLayers, not ${tablePosition}`)
  }
  if (!['all', 'base', 'looks', 'cal'].includes(args.refs)) throw new Error(`--refs: all, base, looks or cal, not ${args.refs}`)
  if (args.seed !== undefined && !Number.isInteger(Number(args.seed))) throw new Error(`--seed: an integer, not ${args.seed}`)

  const overrides = {}
  let extraExposure = 0
  for (const item of args.set) {
    const m = /^(\w+)=(.+)$/.exec(item)
    const value = m ? Number(m[2]) : NaN
    if (!m || !Number.isFinite(value)) throw new Error(`--set ${item}: expected KEY=NUMBER`)
    if (m[1] === EXTRA_EXPOSURE) extraExposure = value
    else if (tuningNames.has(m[1])) overrides[m[1]] = value
    else throw new Error(`--set ${m[1]}: not a constant of src/engine/tuning.ts nor ${EXTRA_EXPOSURE}`)
  }

  const drop = { look: [], profile: [], table: false }
  for (const item of args.drop) {
    const m = /^(look|profile)\.(\w+)$/.exec(item)
    if (item === 'table') drop.table = true
    else if (m) drop[m[1]].push(m[2])
    else throw new Error(`--drop ${item}: expected table, look.<group> or profile.<group>`)
  }

  const options = {
    ...(args.order && { order: args.order }),
    ...(tablePosition && { tablePosition }),
    ...(args.seed !== undefined && { seed: Number(args.seed) }),
  }
  const settings = { ...overrides, ...(extraExposure ? { [EXTRA_EXPOSURE]: extraExposure } : {}) }
  const label =
    args.label ??
    [
      args.order ?? 'defaultOrder',
      tablePosition ?? 'defaultTable',
      ...Object.entries(settings).map(([k, v]) => `${k}=${v}`),
      ...(args.drop.length ? [`drop=${args.drop.join('+')}`] : []),
    ].join('-')
  return { options, overrides, extraExposure, refs: args.refs, label, allowMismatch: args['allow-mismatch'], drop }
}

/** tuning.ts source with the given constants' values replaced; throws when a constant is not declared. */
export function overrideTuning(code, overrides) {
  for (const [key, value] of Object.entries(overrides)) {
    const declaration = new RegExp(`^(export const ${key} =)[^\\n]*`, 'm')
    if (!declaration.test(code)) throw new Error(`tuning override: no constant ${key}`)
    code = code.replace(declaration, `$1 ${value}`)
  }
  return code
}
