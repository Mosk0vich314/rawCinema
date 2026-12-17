import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { overrideTuning, parseCalibrationName, parseCompareArgs, tuningConstantNames } from './options.mjs'

const TUNING = readFileSync(join(process.cwd(), 'src', 'engine', 'tuning.ts'), 'utf8')
const names = tuningConstantNames(TUNING)

describe('parseCompareArgs', () => {
  it('reads the options, overrides and extra exposure, and builds a label from them', () => {
    const a = parseCompareArgs(
      ['--order', 'profileFirst', '--table-position', 'betweenLayers', '--seed', '3', '--set', 'CONTRAST_STOPS=0.9', '--set', 'extraExposure=-1.5', '--refs', 'looks'],
      names,
    )
    expect(a.options).toEqual({ order: 'profileFirst', tablePosition: 'betweenLayers', seed: 3 })
    expect(a.overrides).toEqual({ CONTRAST_STOPS: 0.9 })
    expect(a.extraExposure).toBe(-1.5)
    expect(a.refs).toBe('looks')
    expect(a.allowMismatch).toBe(false)
    expect(a.label).toBe('profileFirst-betweenLayers-CONTRAST_STOPS=0.9-extraExposure=-1.5')
    expect(a.drop).toEqual({ look: [], profile: [], table: false })
  })

  it('reads the groups to drop and names the run after them', () => {
    const a = parseCompareArgs(['--drop', 'look.hsl', '--drop', 'profile.curves', '--drop', 'table', '--refs', 'cal'], names)
    expect(a.drop).toEqual({ look: ['hsl'], profile: ['curves'], table: true })
    expect(a.refs).toBe('cal')
    expect(a.label).toBe('defaultOrder-defaultTable-drop=look.hsl+profile.curves+table')
  })

  it('leaves unset options to the defaults and honours --label', () => {
    const a = parseCompareArgs(['--label', 'mine', '--allow-mismatch'], names)
    expect(a.options).toEqual({})
    expect(a.refs).toBe('all')
    expect(a.allowMismatch).toBe(true)
    expect(a.label).toBe('mine')
    expect(parseCompareArgs([], names).label).toBe('defaultOrder-defaultTable')
  })

  it.each([
    [['--order', 'first'], /--order/],
    [['--table-position', 'before'], /--table-position/],
    [['--refs', 'some'], /--refs/],
    [['--seed', '1.5'], /--seed/],
    [['--set', 'CONTRAST_STOPS'], /KEY=NUMBER/],
    [['--set', 'CONTRAST_STOPS=abc'], /KEY=NUMBER/],
    [['--set', 'NOT_A_KEY=1'], /not a constant/],
    [['--bogus'], /bogus/],
    [['--drop', 'hsl'], /--drop hsl/],
    [['--drop', 'film.hsl'], /--drop film.hsl/],
  ])('rejects %j', (argv, message) => {
    expect(() => parseCompareArgs(argv, names)).toThrow(message)
  })
})

describe('parseCalibrationName', () => {
  it('is null for a look title or base', () => {
    expect(parseCalibrationName('Paris, Texas')).toBeNull()
    expect(parseCalibrationName('base')).toBeNull()
  })

  it('reads one or more controls with signed values', () => {
    const only = (values) => ({ film: false, values, curves: {} })
    expect(parseCalibrationName('cal-shadows+50')).toEqual(only({ Shadows2012: 50 }))
    expect(parseCalibrationName('cal-exposure-1_contrast+20')).toEqual(only({ Exposure2012: -1, Contrast2012: 20 }))
    expect(parseCalibrationName('cal-exposure+0.5')).toEqual(only({ Exposure2012: 0.5 }))
    expect(parseCalibrationName('cal-lum-blue-30')).toEqual(only({ LuminanceAdjustmentBlue: -30 }))
    expect(parseCalibrationName('cal-ParametricDarks+40')).toEqual(only({ ParametricDarks: 40 }))
    expect(parseCalibrationName('cal-shadowhue+200_shadowsat+30')).toEqual(only({ SplitToningShadowHue: 200, SplitToningShadowSaturation: 30 }))
  })

  it('reads the ends of the master point curve', () => {
    expect(parseCalibrationName('cal-curveblack+14')).toEqual({ film: false, values: {}, curves: { master: [[0, 14], [255, 255]] } })
    expect(parseCalibrationName('cal-curveblack+14_curvewhite-9')).toEqual({ film: false, values: {}, curves: { master: [[0, 14], [255, 246]] } })
  })

  it('reads a film profile reference', () => {
    expect(parseCalibrationName('cal-film-Kodak Portra 160')).toEqual({ film: true, values: {}, curves: {} })
  })

  it.each([
    ['cal-shadows50', /not <control><signed value>/],
    ['cal-shadows+50_shadows+20', /given twice/],
    ['cal-sharpness+40', /unknown control "sharpness"/],
    ['cal-hue-teal+10', /unknown control "hue-teal"/],
    ['cal-curveblack-5', /0 to \+254/],
    ['cal-curvewhite+5', /0 to -254/],
    ['cal-curveblack+1.5', /whole number/],
  ])('rejects %s', (name, message) => {
    expect(() => parseCalibrationName(name)).toThrow(message)
  })
})

describe('overrideTuning', () => {
  it('replaces only the overridden constants of tuning.ts', () => {
    expect(names.has('CONTRAST_STOPS')).toBe(true)
    const code = overrideTuning(TUNING, { CONTRAST_STOPS: 0.9, GRAIN_CELL_MIN: 2 })
    expect(code).toMatch(/^export const CONTRAST_STOPS = 0\.9$/m)
    expect(code).toMatch(/^export const GRAIN_CELL_MIN = 2$/m)
    const changed = code.split('\n').filter((line, i) => line !== TUNING.split('\n')[i])
    expect(changed).toHaveLength(2)
  })

  it('throws when a constant is not found', () => {
    expect(() => overrideTuning('export const A = 1\n', { B: 2 })).toThrow(/B/)
  })
})
