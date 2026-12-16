import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { overrideTuning, parseCompareArgs, tuningConstantNames } from './options.mjs'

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
  ])('rejects %j', (argv, message) => {
    expect(() => parseCompareArgs(argv, names)).toThrow(message)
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
