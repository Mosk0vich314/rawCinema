import { describe, expect, it } from 'vitest'
import { layerFromSettings } from '../recipe/layer'
import { layerDifferences } from './layerDifferences'

const empty = { values: {}, flags: {}, curves: {} }

describe('layerDifferences', () => {
  it('finds nothing between equal layers', () => {
    expect(layerDifferences('look', layerFromSettings(empty), layerFromSettings(empty))).toEqual([])
  })

  it('names numbers that differ, also nested, and ignores differences up to 1e-5', () => {
    const a = layerFromSettings({ ...empty, values: { Contrast2012: 10, ColorGradeMidtoneHue: 30, ColorGradeMidtoneSat: 20 } })
    const b = layerFromSettings({ ...empty, values: { Contrast2012: 10.0000001, ColorGradeMidtoneHue: 40, ColorGradeMidtoneSat: 20 } })
    expect(layerDifferences('look', a, b)).toEqual(['look.grade.midtones.0: 30 from the settings files, 40 in the export'])
  })

  it('counts the entries of a table that differ', () => {
    const a = layerFromSettings(empty)
    const b = layerFromSettings({ ...empty, values: { HueAdjustmentRed: 50 } })
    expect(layerDifferences('look', a, b)).toEqual(['look.hsl: 1 of 24 entries differ (largest 0.5000)'])
  })

  it('reports tables of different lengths instead of comparing missing entries', () => {
    expect(layerDifferences('x', { t: new Float32Array(4) }, { t: new Float32Array(3) })).toEqual(['x.t: 4 entries from the settings files, 3 in the export'])
  })

  it('reports NaN as a difference', () => {
    expect(layerDifferences('x', { v: 1, t: Float32Array.of(0, 1) }, { v: NaN, t: Float32Array.of(0, NaN) })).toEqual([
      'x.v: 1 from the settings files, NaN in the export',
      'x.t: 1 of 2 entries differ (largest NaN)',
    ])
  })

  it('reports a field present on one side only and values of different kinds', () => {
    expect(layerDifferences('x', { a: 1, flag: true }, { flag: false })).toEqual([
      'x.a: 1 from the settings files, undefined in the export',
      'x.flag: true from the settings files, false in the export',
    ])
  })
})
