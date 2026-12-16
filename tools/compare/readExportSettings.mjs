// Reads the develop settings Lightroom embeds in an exported JPEG (its XMP packet): the crs: values, the crop, the
// applied film profile (crs:Look, with its own parameters) and whether a lens profile was on.
import { readFileSync } from 'node:fs'

const XMP_ID = 'http://ns.adobe.com/xap/1.0/\0'
const CRS_NS = 'http://ns.adobe.com/camera-raw-settings/1.0/'
const RDF_NS = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#'
const NUMBER = /^[+-]?\d+(\.\d+)?$/

/** The text of the standard XMP packet in a JPEG's APP1 segments, or null. */
export function xmpPacketOf(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let i = 2
  while (i + 4 <= bytes.length && bytes[i] === 0xff) {
    const marker = bytes[i + 1]
    if (marker === 0xda || marker === 0xd9) break // image data follows: no more metadata segments
    const length = (bytes[i + 2] << 8) | bytes[i + 3]
    const payload = bytes.subarray(i + 4, i + 2 + length)
    if (marker === 0xe1 && payload.length > XMP_ID.length) {
      const id = new TextDecoder('latin1').decode(payload.subarray(0, XMP_ID.length))
      if (id === XMP_ID) return new TextDecoder('utf-8').decode(payload.subarray(XMP_ID.length))
    }
    i += 2 + length
  }
  return null
}

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()]
  })
}

/** The attributes of the first rdf:Description start tag in text (quoted values may hold '>'), or null. */
function firstDescription(text) {
  const m = /<rdf:Description\b((?:[^>"']|"[^"]*"|'[^']*')*)>/.exec(text)
  if (!m) return null
  const attributes = {}
  for (const [, name, value] of m[1].matchAll(/([\w.:-]+)\s*=\s*"([^"]*)"/g)) attributes[name] = decodeEntities(value)
  return { attributes, end: m.index + m[0].length }
}

/** crs: attributes split into numbers and other strings, keys without the prefix. */
function crsValues(attributes) {
  const values = {}
  const strings = {}
  for (const [name, value] of Object.entries(attributes)) {
    if (!name.startsWith('crs:')) continue
    const key = name.slice(4)
    if (NUMBER.test(value)) values[key] = Number(value)
    else strings[key] = value
  }
  return { values, strings }
}

/**
 * The film profile (crs:Look) of an export or a preset: name, UUID, amount, and, when the text lists its parameters
 * (exports do), its RGBTable id and those parameters as a standalone settings packet; null when there is none.
 */
export function readLook(packet) {
  const block = /<crs:Look>([\s\S]*?)<\/crs:Look>/.exec(packet)?.[1]
  if (!block) return null
  const head = firstDescription(block)
  if (!head) return null
  const parameters = /<crs:Parameters>\s*([\s\S]*?)\s*<\/crs:Parameters>/.exec(block)?.[1] ?? null
  const own = parameters ? firstDescription(parameters) : null
  return {
    name: head.attributes['crs:Name'] ?? '',
    uuid: head.attributes['crs:UUID'] ?? '',
    amount: Number(head.attributes['crs:Amount'] ?? 1),
    rgbTable: own?.attributes['crs:RGBTable'] ?? null,
    packet: parameters
      ? `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="${RDF_NS}" xmlns:crs="${CRS_NS}">${parameters}</rdf:RDF></x:xmpmeta>`
      : null,
  }
}

/**
 * Settings of an exported JPEG (bytes). packet: the whole XMP text, to be read with the app's own parser; values and
 * strings: the top-level crs: attributes; crop in Lightroom's 0..1 coordinates; look: the applied film profile.
 */
export function readExportSettings(bytes) {
  const packet = xmpPacketOf(bytes)
  if (packet === null) throw new Error('no XMP packet in the JPEG')
  const head = firstDescription(packet)
  if (!head) throw new Error('no rdf:Description in the XMP packet')
  const { values, strings } = crsValues(head.attributes)
  return {
    packet,
    values,
    strings,
    crop: {
      top: values.CropTop ?? 0,
      left: values.CropLeft ?? 0,
      bottom: values.CropBottom ?? 1,
      right: values.CropRight ?? 1,
      angle: values.CropAngle ?? 0,
      hasCrop: strings.HasCrop === 'True',
    },
    lensProfile: values.LensProfileEnable === 1,
    look: readLook(packet),
  }
}

export function readExportSettingsFile(path) {
  return readExportSettings(new Uint8Array(readFileSync(path)))
}
