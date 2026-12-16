// Browser test harness: tests/gpu drive the engine through window.__harness in a real Chromium page.

import { decodeRaw } from '../engine/decode/decoder'

export interface DecodeSummary {
  width: number
  height: number
  crop: { left: number; top: number; width: number; height: number }
  neutral: [number, number, number]
  model: string
  /** Mean of each channel over the whole image, 0 to 1. */
  mean: [number, number, number]
}

const harness = {
  /** Decodes /samples/<name>, which the test server serves from samplesDir. */
  async decodeSample(name: string, half: boolean): Promise<DecodeSummary> {
    const response = await fetch(`/samples/${encodeURIComponent(name)}`)
    if (!response.ok) throw new Error(`sample ${name}: HTTP ${response.status}`)
    const image = await decodeRaw(await response.arrayBuffer(), { half })
    const sum = [0, 0, 0]
    const { data } = image
    for (let i = 0; i < data.length; i += 3) {
      sum[0] += data[i]
      sum[1] += data[i + 1]
      sum[2] += data[i + 2]
    }
    const pixels = image.width * image.height
    return {
      width: image.width,
      height: image.height,
      crop: image.crop,
      neutral: image.neutral,
      model: image.model,
      mean: [sum[0] / pixels / 65535, sum[1] / pixels / 65535, sum[2] / pixels / 65535],
    }
  },
}

declare global {
  interface Window {
    __harness: typeof harness
  }
}

window.__harness = harness
