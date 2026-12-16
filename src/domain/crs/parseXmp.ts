export type CurvePoints = [number, number][] // 0..255 pairs as written in the file

export interface CrsFile {
  /** "Look" (film profile) or "Normal" (look); empty when the file has no PresetType. */
  presetType: string
  uuid: string
  name: string
  group: string
  description: string
  /** Numeric crs attributes, key without "crs:" (for example Contrast2012). */
  values: Record<string, number>
  /** "True"/"False" attributes (for example ConvertToGrayscale). */
  flags: Record<string, boolean>
  curves: { master?: CurvePoints; red?: CurvePoints; green?: CurvePoints; blue?: CurvePoints }
  /** From the nested crs:Look: the film profile a look is built on. */
  lookRef?: { name: string; uuid: string; amount: number }
  /** crs:RGBTable id and the text of its crs:Table_<id> attribute. */
  table?: { id: string; encoded: string }
}

const CRS = 'http://ns.adobe.com/camera-raw-settings/1.0/'
const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#'
const NUMBER = /^[+-]?\d+(\.\d+)?$/
// Attributes that hold identifiers or encoded data, not slider values.
const NOT_VALUES = new Set(['UUID', 'RGBTable'])

const NOT_A_SETTINGS_FILE = 'not a crs settings file'

function childrenNS(el: Element, ns: string, local: string): Element[] {
  return Array.from(el.children).filter((c) => c.namespaceURI === ns && c.localName === local)
}

/** First text item of a language-alternative property such as crs:Name. */
function altText(desc: Element, local: string): string {
  const prop = childrenNS(desc, CRS, local)[0]
  return prop?.getElementsByTagNameNS(RDF, 'li')[0]?.textContent ?? ''
}

function curveOf(desc: Element, local: string): CurvePoints | undefined {
  const prop = childrenNS(desc, CRS, local)[0]
  if (!prop) return undefined
  const points = Array.from(prop.getElementsByTagNameNS(RDF, 'li')).map((li) => {
    const [x, y] = (li.textContent ?? '').split(',').map((s) => Number(s.trim()))
    return [x, y] as [number, number]
  })
  if (points.length === 0 || points.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) {
    // A corrupt curve must not pass as "no curve": that would silently render the photo unmodified.
    throw new Error(`malformed tone curve crs:${local}`)
  }
  return points.every(([x, y]) => x === y) ? undefined : points
}

export function parseCrsXmp(text: string): CrsFile {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length > 0) throw new Error(NOT_A_SETTINGS_FILE)
  const root = doc.getElementsByTagNameNS(RDF, 'RDF')[0]
  const desc = root
    ? childrenNS(root, RDF, 'Description').find((d) => Array.from(d.attributes).some((a) => a.namespaceURI === CRS))
    : undefined
  if (!desc) throw new Error(NOT_A_SETTINGS_FILE)

  const values: Record<string, number> = {}
  const flags: Record<string, boolean> = {}
  for (const a of Array.from(desc.attributes)) {
    if (a.namespaceURI !== CRS || NOT_VALUES.has(a.localName) || a.localName.startsWith('Table_')) continue
    if (a.value === 'True' || a.value === 'False') flags[a.localName] = a.value === 'True'
    else if (NUMBER.test(a.value)) values[a.localName] = Number(a.value)
  }

  const curves: CrsFile['curves'] = {}
  for (const [key, tag] of [
    ['master', 'ToneCurvePV2012'],
    ['red', 'ToneCurvePV2012Red'],
    ['green', 'ToneCurvePV2012Green'],
    ['blue', 'ToneCurvePV2012Blue'],
  ] as const) {
    const c = curveOf(desc, tag)
    if (c) curves[key] = c
  }

  const file: CrsFile = {
    presetType: desc.getAttributeNS(CRS, 'PresetType') ?? '',
    uuid: desc.getAttributeNS(CRS, 'UUID') ?? '',
    name: altText(desc, 'Name'),
    group: altText(desc, 'Group'),
    description: altText(desc, 'Description'),
    values,
    flags,
    curves,
  }

  const look = childrenNS(desc, CRS, 'Look')[0]?.getElementsByTagNameNS(RDF, 'Description')[0]
  if (look) {
    file.lookRef = {
      name: look.getAttributeNS(CRS, 'Name') ?? '',
      uuid: look.getAttributeNS(CRS, 'UUID') ?? '',
      amount: Number(look.getAttributeNS(CRS, 'Amount') ?? 1),
    }
  }

  const tableId = desc.getAttributeNS(CRS, 'RGBTable')
  const encoded = tableId ? desc.getAttributeNS(CRS, `Table_${tableId}`) : null
  if (tableId && encoded) file.table = { id: tableId, encoded }
  return file
}
