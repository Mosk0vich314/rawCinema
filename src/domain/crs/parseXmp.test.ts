import { describe, expect, it } from 'vitest'
import { parseCrsXmp } from './parseXmp'
import { encodeRgbTable, identityRgbTable } from './rgbTable.testutil'

const HEAD = `<x:xmpmeta xmlns:x="adobe:ns:meta/" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/">
 <rdf:RDF>`
const TAIL = `
 </rdf:RDF>
</x:xmpmeta>`

const alt = (tag: string, text: string) => `
   <crs:${tag}><rdf:Alt><rdf:li xml:lang="x-default">${text}</rdf:li></rdf:Alt></crs:${tag}>`
const curve = (tag: string, pts: string[]) => `
   <crs:${tag}><rdf:Seq>${pts.map((p) => `<rdf:li>${p}</rdf:li>`).join('')}</rdf:Seq></crs:${tag}>`
const IDENTITY = ['0, 0', '255, 255']

const NORMAL = `${HEAD}
  <rdf:Description rdf:about="" crs:PresetType="Normal" crs:UUID="AAAA0000BBBB1111CCCC2222DDDD3333"
   crs:Version="15.0" crs:Contrast2012="12" crs:Highlights2012="-25" crs:Exposure2012="+0.65"
   crs:Temperature="5500" crs:ConvertToGrayscale="False" crs:HasSettings="True"
   crs:ToneCurveName2012="Custom" crs:WhiteBalance="As Shot">${alt('Name', '1972 · Titolo Finto')}${alt('Group', 'Gruppo Finto')}${alt('Description', 'Fotografia: Nome Finto. Descrizione di prova.')}${curve('ToneCurvePV2012', ['0, 2', '128, 132', '255, 251'])}${curve('ToneCurvePV2012Red', IDENTITY)}${curve('ToneCurvePV2012Green', IDENTITY)}${curve('ToneCurvePV2012Blue', IDENTITY)}
   <crs:Look>
    <rdf:Description crs:Name="Pellicola Finta" crs:Amount="1.000000" crs:UUID="11112222333344445555666677778888" crs:Stubbed="true"/>
   </crs:Look>
  </rdf:Description>${TAIL}`

const table = identityRgbTable(2)
const encoded = encodeRgbTable(table)
const LOOK = `${HEAD}
  <rdf:Description rdf:about="" crs:PresetType="Look" crs:UUID="11112222333344445555666677778888"
   crs:Saturation="-100" crs:Shadows2012="+20" crs:ConvertToGrayscale="True" crs:RGBTable="ABC" crs:Table_ABC="${encoded}">${alt('Name', 'Pellicola Finta')}${alt('Group', 'Gruppo Pellicole')}
   <crs:Description><rdf:Alt><rdf:li xml:lang="x-default"/></rdf:Alt></crs:Description>${curve('ToneCurvePV2012', IDENTITY)}
  </rdf:Description>${TAIL}`

describe('parseCrsXmp', () => {
  it('reads a look file (PresetType Normal)', () => {
    const f = parseCrsXmp(NORMAL)
    expect(f.presetType).toBe('Normal')
    expect(f.uuid).toBe('AAAA0000BBBB1111CCCC2222DDDD3333')
    expect(f.name).toBe('1972 · Titolo Finto')
    expect(f.group).toBe('Gruppo Finto')
    expect(f.description).toBe('Fotografia: Nome Finto. Descrizione di prova.')
    expect(f.values.Contrast2012).toBe(12)
    expect(f.values.Highlights2012).toBe(-25)
    expect(f.values.Exposure2012).toBe(0.65)
    expect(f.values.Temperature).toBe(5500)
    expect(f.flags).toEqual({ ConvertToGrayscale: false, HasSettings: true })
    expect(f.curves).toEqual({
      master: [
        [0, 2],
        [128, 132],
        [255, 251],
      ],
    })
    expect(f.lookRef).toEqual({ name: 'Pellicola Finta', uuid: '11112222333344445555666677778888', amount: 1 })
    expect(f.table).toBeUndefined()
  })

  it('keeps only numeric attributes in values', () => {
    const f = parseCrsXmp(NORMAL)
    expect(f.values).not.toHaveProperty('ToneCurveName2012')
    expect(f.values).not.toHaveProperty('WhiteBalance')
    expect(f.values).not.toHaveProperty('PresetType')
    expect(f.values).not.toHaveProperty('UUID')
    expect(f.flags).not.toHaveProperty('Contrast2012')
  })

  it('reads a film profile file (PresetType Look) with its colour table', () => {
    const f = parseCrsXmp(LOOK)
    expect(f.presetType).toBe('Look')
    expect(f.uuid).toBe('11112222333344445555666677778888')
    expect(f.name).toBe('Pellicola Finta')
    expect(f.group).toBe('Gruppo Pellicole')
    expect(f.description).toBe('')
    expect(f.values).toEqual({ Saturation: -100, Shadows2012: 20 })
    expect(f.flags).toEqual({ ConvertToGrayscale: true })
    expect(f.curves).toEqual({})
    expect(f.lookRef).toBeUndefined()
    expect(f.table).toEqual({ id: 'ABC', encoded })
    expect(f.values).not.toHaveProperty('RGBTable')
  })

  it('throws on a malformed tone curve instead of treating it as absent', () => {
    const withCurve = (pts: string[]) =>
      `${HEAD}<rdf:Description rdf:about="" crs:PresetType="Normal">${curve('ToneCurvePV2012', pts)}</rdf:Description>${TAIL}`
    expect(() => parseCrsXmp(withCurve(['0, 0', 'abc, 10', '255, 255']))).toThrow(/malformed tone curve crs:ToneCurvePV2012/)
    expect(() => parseCrsXmp(withCurve(['0, 0', '128', '255, 255']))).toThrow(/malformed tone curve/)
    expect(() => parseCrsXmp(withCurve([]))).toThrow(/malformed tone curve/)
  })

  it('accepts an XMP packet wrapper', () => {
    const wrapped = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>${NORMAL}<?xpacket end="w"?>`
    expect(parseCrsXmp(wrapped).name).toBe('1972 · Titolo Finto')
  })

  it('throws on anything that is not a settings file', () => {
    expect(() => parseCrsXmp('not xml at all')).toThrow('not a crs settings file')
    expect(() => parseCrsXmp('<a><b/></a>')).toThrow('not a crs settings file')
    expect(() => parseCrsXmp(`${HEAD}<rdf:Description rdf:about=""/>${TAIL}`)).toThrow('not a crs settings file')
  })
})
