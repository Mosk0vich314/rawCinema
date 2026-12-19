import { BANDS, type TrackId } from '../../domain/banco/controls'
import { trackGradient } from './tracks'

const ALL: TrackId[] = [
  'temperature', 'tint', 'light', 'contrast', 'highlights', 'shadows', 'whites', 'blacks',
  'vibrance', 'saturation', 'hue', 'bandHue', 'bandSaturation', 'bandLuminance', 'amount', 'neutral',
]

describe('trackGradient', () => {
  it('returns a linear gradient for every track, with and without an accent', () => {
    for (const id of ALL) {
      expect(trackGradient(id)).toMatch(/^linear-gradient\(/)
      expect(trackGradient(id, '#3f78c9')).toMatch(/^linear-gradient\(/)
    }
  })

  it('draws the band saturation track in the band colour', () => {
    expect(trackGradient('bandSaturation', '#d4443c')).toContain('#d4443c')
  })

  it('draws the band luminance track from the band colour', () => {
    expect(trackGradient('bandLuminance', '#57a84a')).toContain('#57a84a')
  })

  it('draws the band hue track from the previous band to the next one, wrapping round', () => {
    const first = trackGradient('bandHue', BANDS[0].color)
    expect(first).toContain(BANDS[BANDS.length - 1].color)
    expect(first).toContain(BANDS[0].color)
    expect(first).toContain(BANDS[1].color)
    const last = trackGradient('bandHue', BANDS[BANDS.length - 1].color)
    expect(last).toContain(BANDS[BANDS.length - 2].color)
    expect(last).toContain(BANDS[0].color)
  })

  it('falls back to the whole spectrum for a band hue without a known band colour', () => {
    expect(trackGradient('bandHue')).toMatch(/^linear-gradient\(/)
    expect(trackGradient('bandHue', '#123456')).toContain('#123456')
  })
})
