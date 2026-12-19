import { describe, expect, it } from 'vitest'
import { layerFromSettings } from '../recipe/layer'
import {
  BANDS,
  GRADE_SHARED,
  GRADE_ZONES,
  SECTIONS,
  bandControls,
  controlsOf,
  formatValue,
  gradeControls,
  sectionOfKey,
  type Control,
  type SectionId,
} from './controls'

/** The setting names layerFromSettings asks for, recorded through proxies. */
function keysRead(): { values: string[]; flags: string[] } {
  const values: string[] = []
  const flags: string[] = []
  const spy = (into: string[]) =>
    new Proxy({} as Record<string, never>, {
      get: (_, key) => {
        if (typeof key === 'string') into.push(key)
        return undefined
      },
    })
  layerFromSettings({ values: spy(values), flags: spy(flags), curves: {} } as never)
  return { values, flags }
}

const SPLIT_POINTS = ['ParametricShadowSplit', 'ParametricMidtoneSplit', 'ParametricHighlightSplit']

function allControls(): { section: SectionId; control: Control }[] {
  const out: { section: SectionId; control: Control }[] = []
  for (const section of ['luce', 'colore', 'curve', 'effetti'] as const) {
    for (const group of controlsOf(section)) for (const control of group.controls) out.push({ section, control })
  }
  for (const band of BANDS) for (const control of bandControls(band.id)) out.push({ section: 'bande', control })
  for (const zone of GRADE_ZONES) for (const control of gradeControls(zone.id)) out.push({ section: 'viraggio', control })
  for (const control of GRADE_SHARED) out.push({ section: 'viraggio', control })
  return out
}

describe('control catalogue', () => {
  it('produces every setting the recipe reads exactly once', () => {
    const read = new Set(keysRead().values.filter((k) => !SPLIT_POINTS.includes(k)))
    const produced = allControls().map((c) => c.control.key)
    expect(new Set(produced).size).toBe(produced.length)
    expect(new Set(produced)).toEqual(read)
  })

  it('knows the flag the recipe reads', () => {
    expect(keysRead().flags).toEqual(['ConvertToGrayscale'])
    expect(sectionOfKey('ConvertToGrayscale')).toBe('colore')
  })

  it('agrees with sectionOfKey', () => {
    for (const { section, control } of allControls()) expect(sectionOfKey(control.key), control.key).toBe(section)
  })

  it('refuses a key it does not know', () => {
    expect(() => sectionOfKey('Nonsense')).toThrow()
  })

  it('lists the sections in the order of the design', () => {
    expect(SECTIONS.map((s) => s.label)).toEqual(['Pellicola', 'Luce', 'Colore', 'Bande', 'Curve', 'Viraggio', 'Effetti'])
  })

  it('keeps every neutral value inside a sane range', () => {
    for (const { control: c } of allControls()) {
      expect(c.min, c.key).toBeLessThan(c.max)
      expect(c.neutral, c.key).toBeGreaterThanOrEqual(c.min)
      expect(c.neutral, c.key).toBeLessThanOrEqual(c.max)
      expect(c.step, c.key).toBeGreaterThan(0)
    }
  })

  it('uses the neutral values of the design', () => {
    const expected: Record<string, number> = {
      GrainSize: 25,
      GrainFrequency: 50,
      PostCropVignetteMidpoint: 50,
      PostCropVignetteFeather: 50,
      ColorGradeBlending: 50,
    }
    for (const { control: c } of allControls()) expect(c.neutral, c.key).toBe(expected[c.key] ?? 0)
  })

  it('describes exposure as five stops either side in hundredths', () => {
    const exposure = controlsOf('luce').flatMap((g) => g.controls).find((c) => c.key === 'Exposure2012')!
    expect([exposure.min, exposure.max, exposure.step, exposure.decimals]).toEqual([-5, 5, 0.05, 2])
  })

  it('groups the plain sections as the design lists them', () => {
    expect(controlsOf('luce').map((g) => g.group)).toEqual(['Tono'])
    expect(controlsOf('colore').map((g) => g.group)).toEqual([null, 'Calibrazione'])
    expect(controlsOf('effetti').map((g) => g.group)).toEqual([null, 'Grana', 'Vignettatura'])
    expect(controlsOf('curve').map((g) => g.group)).toEqual([null])
    expect(controlsOf('pellicola')).toEqual([])
  })

  it('gives the grade hue 0 to 360, saturation 0 to 100 and luminance -100 to 100 in every zone', () => {
    for (const zone of GRADE_ZONES) {
      const [hue, saturation, luminance] = gradeControls(zone.id)
      expect([hue.min, hue.max]).toEqual([0, 360])
      expect([saturation.min, saturation.max]).toEqual([0, 100])
      expect([luminance.min, luminance.max]).toEqual([-100, 100])
    }
  })

  it('has eight bands with three controls each, and rejects another name', () => {
    expect(BANDS).toHaveLength(8)
    for (const band of BANDS) expect(bandControls(band.id)).toHaveLength(3)
    expect(() => bandControls('Cyan')).toThrow()
    expect(() => gradeControls('Nowhere')).toThrow()
  })
})

describe('formatValue', () => {
  const find = (key: string) => allControls().find((c) => c.control.key === key)!.control

  it("shows Lightroom's sign and decimals with a comma", () => {
    expect(formatValue(find('Exposure2012'), 0.3)).toBe('+0,30')
    expect(formatValue(find('Exposure2012'), -1.25)).toBe('\u{2212}1,25')
    expect(formatValue(find('Highlights2012'), -24)).toBe('\u{2212}24')
    expect(formatValue(find('Highlights2012'), 24)).toBe('+24')
    expect(formatValue(find('Highlights2012'), 0)).toBe('0')
    expect(formatValue(find('ColorGradeGlobalHue'), 180)).toBe('180')
  })

  it('never prints a signed zero', () => {
    expect(formatValue(find('Exposure2012'), -0.001)).toBe('0,00')
    expect(formatValue(find('Exposure2012'), 0)).toBe('0,00')
  })
})
