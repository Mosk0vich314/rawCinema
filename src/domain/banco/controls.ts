// The catalogue of the banco's controls: every editable slider of a look, with its range, its neutral value and the
// kind of track the slider draws. Keys are the crs setting names read by layerFromSettings (../recipe/layer.ts).
// Temperature and tint are not crs settings (white balance is a separate path) and are not listed here.

export type TrackId =
  | 'temperature' | 'tint' | 'light' | 'contrast' | 'highlights' | 'shadows' | 'whites' | 'blacks'
  | 'vibrance' | 'saturation' | 'hue' | 'bandHue' | 'bandSaturation' | 'bandLuminance' | 'amount' | 'neutral'

export interface Control {
  /** The crs setting name. */
  key: string
  /** Italian label shown next to the slider. */
  label: string
  min: number
  max: number
  step: number
  /** The value that changes nothing (Adobe's default for shape values). */
  neutral: number
  decimals: number
  /** Whether the value is shown with a plus or minus sign. */
  signed: boolean
  track: TrackId
}

export type SectionId = 'pellicola' | 'luce' | 'colore' | 'bande' | 'curve' | 'viraggio' | 'effetti'

export const SECTIONS: { id: SectionId; label: string }[] = [
  { id: 'pellicola', label: 'Pellicola' },
  { id: 'luce', label: 'Luce' },
  { id: 'colore', label: 'Colore' },
  { id: 'bande', label: 'Bande' },
  { id: 'curve', label: 'Curve' },
  { id: 'viraggio', label: 'Viraggio' },
  { id: 'effetti', label: 'Effetti' },
]

/** The eight HSL bands; ids are the suffixes of the crs keys. */
export const BANDS: { id: string; label: string; color: string }[] = [
  { id: 'Red', label: 'Rosso', color: '#d4443c' },
  { id: 'Orange', label: 'Arancione', color: '#e08a2e' },
  { id: 'Yellow', label: 'Giallo', color: '#e3cf3d' },
  { id: 'Green', label: 'Verde', color: '#57a84a' },
  { id: 'Aqua', label: 'Acqua', color: '#3fb0a8' },
  { id: 'Blue', label: 'Blu', color: '#3f78c9' },
  { id: 'Purple', label: 'Viola', color: '#8a55c9' },
  { id: 'Magenta', label: 'Magenta', color: '#c9499c' },
]

export const GRADE_ZONES: { id: 'Shadow' | 'Midtone' | 'Highlight' | 'Global'; label: string }[] = [
  { id: 'Shadow', label: 'Ombre' },
  { id: 'Midtone', label: 'Mezzitoni' },
  { id: 'Highlight', label: 'Luci' },
  { id: 'Global', label: 'Globale' },
]

function control(key: string, label: string, track: TrackId, o: Partial<Control> = {}): Control {
  return { key, label, min: -100, max: 100, step: 1, neutral: 0, decimals: 0, signed: true, track, ...o }
}

/** A control that runs from 0 up and is shown without a sign. */
function unsigned(key: string, label: string, track: TrackId, o: Partial<Control> = {}): Control {
  return control(key, label, track, { min: 0, max: 100, signed: false, ...o })
}

type Groups = { group: string | null; controls: Control[] }[]

const LUCE: Groups = [
  {
    group: 'Tono',
    controls: [
      control('Exposure2012', 'Esposizione', 'light', { min: -5, max: 5, step: 0.05, decimals: 2 }),
      control('Contrast2012', 'Contrasto', 'contrast'),
      control('Highlights2012', 'Luci', 'highlights'),
      control('Shadows2012', 'Ombre', 'shadows'),
      control('Whites2012', 'Bianchi', 'whites'),
      control('Blacks2012', 'Neri', 'blacks'),
    ],
  },
]

const COLORE: Groups = [
  { group: null, controls: [control('Vibrance', 'Vividezza', 'vibrance'), control('Saturation', 'Saturazione', 'saturation')] },
  {
    group: 'Calibrazione',
    controls: [
      control('ShadowTint', 'Tinta ombre', 'tint'),
      control('RedHue', 'Tonalità rosso', 'hue'),
      control('RedSaturation', 'Saturazione rosso', 'saturation'),
      control('GreenHue', 'Tonalità verde', 'hue'),
      control('GreenSaturation', 'Saturazione verde', 'saturation'),
      control('BlueHue', 'Tonalità blu', 'hue'),
      control('BlueSaturation', 'Saturazione blu', 'saturation'),
    ],
  },
]

const CURVE: Groups = [
  {
    group: null,
    controls: [
      control('ParametricShadows', 'Ombre', 'shadows'),
      control('ParametricDarks', 'Scuri', 'shadows'),
      control('ParametricLights', 'Chiari', 'highlights'),
      control('ParametricHighlights', 'Luci', 'highlights'),
    ],
  },
]

const EFFETTI: Groups = [
  {
    group: null,
    controls: [control('Texture', 'Texture', 'neutral'), control('Clarity2012', 'Chiarezza', 'neutral'), control('Dehaze', 'Foschia', 'neutral')],
  },
  {
    group: 'Grana',
    controls: [
      unsigned('GrainAmount', 'Quantità', 'amount'),
      unsigned('GrainSize', 'Dimensione', 'neutral', { neutral: 25 }),
      unsigned('GrainFrequency', 'Ruvidità', 'neutral', { neutral: 50 }),
    ],
  },
  {
    group: 'Vignettatura',
    controls: [
      control('PostCropVignetteAmount', 'Quantità', 'amount'),
      unsigned('PostCropVignetteMidpoint', 'Punto medio', 'neutral', { neutral: 50 }),
      unsigned('PostCropVignetteFeather', 'Sfumatura', 'neutral', { neutral: 50 }),
      control('PostCropVignetteRoundness', 'Rotondità', 'neutral'),
    ],
  },
]

const BY_SECTION: Partial<Record<SectionId, Groups>> = { luce: LUCE, colore: COLORE, curve: CURVE, effetti: EFFETTI }

/** The plain sliders of a section; bande and viraggio have their own functions and pellicola has none. */
export function controlsOf(section: SectionId): Groups {
  return BY_SECTION[section] ?? []
}

export function bandControls(band: string): Control[] {
  if (!BANDS.some((b) => b.id === band)) throw new Error(`unknown band: ${band}`)
  return [
    control(`HueAdjustment${band}`, 'Tonalità', 'bandHue'),
    control(`SaturationAdjustment${band}`, 'Saturazione', 'bandSaturation'),
    control(`LuminanceAdjustment${band}`, 'Luminanza', 'bandLuminance'),
  ]
}

// Lightroom keeps the shadow and highlight wheels in the older split-toning fields (see layerFromSettings).
const GRADE_KEYS: Record<string, [string, string, string]> = {
  Shadow: ['SplitToningShadowHue', 'SplitToningShadowSaturation', 'ColorGradeShadowLum'],
  Midtone: ['ColorGradeMidtoneHue', 'ColorGradeMidtoneSat', 'ColorGradeMidtoneLum'],
  Highlight: ['SplitToningHighlightHue', 'SplitToningHighlightSaturation', 'ColorGradeHighlightLum'],
  Global: ['ColorGradeGlobalHue', 'ColorGradeGlobalSat', 'ColorGradeGlobalLum'],
}

export function gradeControls(zone: string): Control[] {
  const keys = GRADE_KEYS[zone]
  if (!keys) throw new Error(`unknown grading zone: ${zone}`)
  return [
    unsigned(keys[0], 'Tonalità', 'hue', { max: 360 }),
    unsigned(keys[1], 'Saturazione', 'saturation'),
    control(keys[2], 'Luminanza', 'light'),
  ]
}

export const GRADE_SHARED: Control[] = [
  unsigned('ColorGradeBlending', 'Fusione', 'neutral', { neutral: 50 }),
  control('SplitToningBalance', 'Bilanciamento', 'neutral'),
]

const SECTION_OF_KEY: Map<string, SectionId> = new Map()
for (const section of ['luce', 'colore', 'curve', 'effetti'] as const) {
  for (const g of controlsOf(section)) for (const c of g.controls) SECTION_OF_KEY.set(c.key, section)
}
for (const b of BANDS) for (const c of bandControls(b.id)) SECTION_OF_KEY.set(c.key, 'bande')
for (const z of GRADE_ZONES) for (const c of gradeControls(z.id)) SECTION_OF_KEY.set(c.key, 'viraggio')
for (const c of GRADE_SHARED) SECTION_OF_KEY.set(c.key, 'viraggio')
SECTION_OF_KEY.set('ConvertToGrayscale', 'colore')

/** The section a crs key belongs to. */
export function sectionOfKey(key: string): SectionId {
  const section = SECTION_OF_KEY.get(key)
  if (!section) throw new Error(`no section for key: ${key}`)
  return section
}

/** Lightroom's notation: a sign on signed controls (U+2212 for minus), the control's decimals, a comma as decimal mark. */
export function formatValue(c: Control, v: number): string {
  const text = Math.abs(v).toFixed(c.decimals)
  const isZero = Number(text) === 0
  const sign = !c.signed || isZero ? '' : v < 0 ? '\u{2212}' : '+'
  return sign + text.replace('.', ',')
}
