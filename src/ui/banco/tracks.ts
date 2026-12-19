// The gradient behind each slider: it shows what moving the control does (dark to light, cold to warm, green to
// magenta ...). Band controls pass the band's own colour as the accent.

import { BANDS, type TrackId } from '../../domain/banco/controls'

const GREY = '#8f8f8f'
const DEFAULT_ACCENT = '#c9a35a'
const SPECTRUM = `${[...BANDS.map((b) => b.color), BANDS[0].color].join(',')}`

function linear(stops: string): string {
  return `linear-gradient(90deg,${stops})`
}

/** The band hue track runs from the neighbouring band on one side, through the band, to the one on the other side. */
function bandHue(accent: string | undefined): string {
  const i = BANDS.findIndex((b) => b.color === accent)
  if (i < 0) return linear(accent ? `${GREY},${accent} 50%,${GREY}` : SPECTRUM)
  const prev = BANDS[(i + BANDS.length - 1) % BANDS.length].color
  const next = BANDS[(i + 1) % BANDS.length].color
  return linear(`${prev},${BANDS[i].color} 50%,${next}`)
}

export function trackGradient(track: TrackId, accent?: string): string {
  switch (track) {
    case 'temperature':
      return linear('#3f78c9,#d9d9d9 50%,#e0a23a')
    case 'tint':
      return linear('#4fa857,#d9d9d9 50%,#c153b0')
    case 'light':
      return linear('#000,#fff')
    case 'contrast':
      return linear('#777,#777 10%,#111 50%,#eee 50%,#777 90%')
    case 'highlights':
      return linear('#8a8a8a,#fff')
    case 'shadows':
      return linear('#000,#6a6a6a')
    case 'whites':
      return linear('#bdbdbd,#fff')
    case 'blacks':
      return linear('#000,#333')
    case 'vibrance':
      return linear(`${GREY},#4a9bd6 50%,#e0683a`)
    case 'saturation':
      return accent ? linear(`${GREY},${accent}`) : linear(`${GREY},#d43c7c 35%,#3cbf6a 70%,#3f78c9`)
    case 'hue':
      return linear(SPECTRUM)
    case 'bandHue':
      return bandHue(accent)
    case 'bandSaturation':
      return linear(`${GREY},${accent ?? DEFAULT_ACCENT}`)
    case 'bandLuminance': {
      const colour = accent ?? DEFAULT_ACCENT
      return linear(`color-mix(in srgb,${colour} 35%,#000),${colour} 50%,color-mix(in srgb,${colour} 45%,#fff)`)
    }
    case 'amount':
      return linear(`#2a2a2a,${accent ?? DEFAULT_ACCENT}`)
    case 'neutral':
      return linear('#2a2a2a,#5a5750')
  }
}
