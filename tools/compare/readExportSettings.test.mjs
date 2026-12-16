import { describe, expect, it } from 'vitest'
import { readExportSettings, xmpPacketOf } from './readExportSettings.mjs'

// A synthetic Lightroom-style packet: top-level settings, an applied film profile with its own parameters.
const PACKET = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
   crs:WhiteBalance="As Shot"
   crs:Temperature="4321"
   crs:Contrast2012="+7"
   crs:Highlights2012="-33"
   crs:LensProfileEnable="1"
   crs:CameraProfile="Adobe Standard"
   crs:CropTop="0"
   crs:CropLeft="0.1"
   crs:CropBottom="1"
   crs:CropRight="0.9"
   crs:CropAngle="0"
   crs:HasCrop="True"
   crs:Note="a &gt; b &amp; c">
   <crs:ToneCurvePV2012>
    <rdf:Seq>
     <rdf:li>0, 0</rdf:li>
     <rdf:li>255, 255</rdf:li>
    </rdf:Seq>
   </crs:ToneCurvePV2012>
   <crs:Look>
    <rdf:Description
     crs:Name="Film A"
     crs:Amount="0.8"
     crs:UUID="ABC123">
    <crs:Parameters>
     <rdf:Description
      crs:Contrast2012="+20"
      crs:RGBTable="T1">
     <crs:ToneCurvePV2012>
      <rdf:Seq>
       <rdf:li>0, 0</rdf:li>
       <rdf:li>121, 117</rdf:li>
       <rdf:li>255, 229</rdf:li>
      </rdf:Seq>
     </crs:ToneCurvePV2012>
     </rdf:Description>
    </crs:Parameters>
    </rdf:Description>
   </crs:Look>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`

const XMP_ID = 'http://ns.adobe.com/xap/1.0/\0'

/** A JPEG holding only segments: SOI, an Exif APP1, the XMP APP1, SOS, EOI. */
function jpegWith(packet) {
  const segment = (marker, payload) => {
    const length = payload.length + 2
    return [0xff, marker, length >> 8, length & 0xff, ...payload]
  }
  const ascii = (s) => [...new TextEncoder().encode(s)]
  return Uint8Array.from([
    0xff, 0xd8,
    ...segment(0xe1, ascii('Exif\0\0II*\0')),
    ...segment(0xe1, ascii(XMP_ID + packet)),
    ...segment(0xda, [0, 0]),
    0xff, 0xd9,
  ])
}

describe('readExportSettings', () => {
  it('finds the XMP packet among the APP1 segments', () => {
    expect(xmpPacketOf(jpegWith(PACKET))).toBe(PACKET)
    expect(xmpPacketOf(jpegWith('').subarray(0, 4))).toBeNull()
  })

  it('reads the settings, crop, applied film profile and lens-profile flag', () => {
    const s = readExportSettings(jpegWith(PACKET))
    expect(s.packet).toBe(PACKET)
    expect(s.values).toMatchObject({ Temperature: 4321, Contrast2012: 7, Highlights2012: -33, LensProfileEnable: 1 })
    expect(s.strings).toMatchObject({ WhiteBalance: 'As Shot', CameraProfile: 'Adobe Standard', Note: 'a > b & c' })
    expect(s.crop).toEqual({ top: 0, left: 0.1, bottom: 1, right: 0.9, angle: 0, hasCrop: true })
    expect(s.lensProfile).toBe(true)
    expect(s.look).toMatchObject({ name: 'Film A', uuid: 'ABC123', amount: 0.8, rgbTable: 'T1' })
    // The profile's own parameters as a standalone settings packet, read by the app's parser in the harness.
    expect(s.look.packet).toContain('crs:Contrast2012="+20"')
    expect(s.look.packet).toContain('<rdf:li>121, 117</rdf:li>')
    expect(s.look.packet).toContain('xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"')
  })

  it('gives no look and no lens profile when the export has none', () => {
    const plain = PACKET.replace(/<crs:Look>[\s\S]*<\/crs:Look>/, '').replace('crs:LensProfileEnable="1"', 'crs:LensProfileEnable="0"')
    const s = readExportSettings(jpegWith(plain))
    expect(s.look).toBeNull()
    expect(s.lensProfile).toBe(false)
  })

  it('throws on a JPEG without an XMP packet', () => {
    expect(() => readExportSettings(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]))).toThrow(/no XMP/)
  })
})
