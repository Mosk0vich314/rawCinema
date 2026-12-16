import { zipSync } from 'fflate'
import { encodeRgbTable, identityRgbTable } from '../domain/crs/rgbTable.testutil'

const HEAD = `<x:xmpmeta xmlns:x="adobe:ns:meta/" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/">
 <rdf:RDF>`
const TAIL = `
 </rdf:RDF>
</x:xmpmeta>`

const alt = (tag: string, text: string) =>
  `<crs:${tag}><rdf:Alt><rdf:li xml:lang="x-default">${text}</rdf:li></rdf:Alt></crs:${tag}>`

/** A synthetic film profile (PresetType "Look") carrying a small encoded table. */
export function lookXmp(uuid: string, name: string, group = 'Gruppo Pellicole'): string {
  const table = encodeRgbTable(identityRgbTable(2))
  return `${HEAD}
  <rdf:Description rdf:about="" crs:PresetType="Look" crs:UUID="${uuid}" crs:Saturation="-10" crs:RGBTable="T1" crs:Table_T1="${table}">${alt('Name', name)}${alt('Group', group)}
  </rdf:Description>${TAIL}`
}

/** A synthetic look (PresetType "Normal") built on the film profile `profileUuid`. */
export function normalXmp(uuid: string, name: string, profileUuid: string, group = 'Gruppo Look'): string {
  return `${HEAD}
  <rdf:Description rdf:about="" crs:PresetType="Normal" crs:UUID="${uuid}" crs:Contrast2012="12" crs:Exposure2012="+0.50">${alt('Name', name)}${alt('Group', group)}${alt('Description', 'Fotografia: A · Regia: B · Profilo base: Pellicola.')}
   <crs:Look>
    <rdf:Description crs:Name="Pellicola" crs:Amount="1.000000" crs:UUID="${profileUuid}"/>
   </crs:Look>
  </rdf:Description>${TAIL}`
}

const bytesOf = (text: string) => new TextEncoder().encode(text)

export const toFile = (name: string, data: string | Uint8Array | ArrayBuffer): File =>
  new File([typeof data === 'string' ? bytesOf(data) : (data as BlobPart)], name)

/** A zip file holding the given entries (text or bytes). */
export function zipFile(name: string, entries: Record<string, string | Uint8Array>): File {
  const data = Object.fromEntries(
    Object.entries(entries).map(([path, content]) => [path, typeof content === 'string' ? bytesOf(content) : content]),
  )
  return toFile(name, zipSync(data))
}
