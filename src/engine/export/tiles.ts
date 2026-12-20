// Pure helpers of the full-resolution export: the tiles it renders one by one, and the name of the exported file.

import { frameSuffix, type FrameFormat } from '../../domain/frame/frame'

export interface Tile {
  x: number
  y: number
  width: number
  height: number
}

/** Splits width x height into tiles of at most tile x tile pixels, row by row; the last column and row are narrower. */
export function planTiles(width: number, height: number, tile: number): Tile[] {
  for (const [name, v] of [['width', width], ['height', height], ['tile', tile]] as const) {
    if (!Number.isInteger(v) || v <= 0) throw new Error(`${name} must be a positive whole number, not ${v}`)
  }
  const tiles: Tile[] = []
  for (let y = 0; y < height; y += tile) {
    for (let x = 0; x < width; x += tile) {
      tiles.push({ x, y, width: Math.min(tile, width - x), height: Math.min(tile, height - y) })
    }
  }
  return tiles
}

/** Characters Windows, Android and macOS refuse in a file name. */
const FORBIDDEN = /[\\/:*?"<>|]/g

/**
 * "DSC01985-Titolo.jpg" from the photo's file name and the look's title; "DSC01985.jpg" without a look. A format other
 * than the original adds its suffix before the extension: "DSC01985-Titolo 2.39.jpg".
 */
export function exportFileName(original: string, lookTitle: string | null, format: FrameFormat = 'original'): string {
  const stem = original.replace(/\.[^.\\/]*$/, '')
  const parts = [stem, lookTitle].filter((p): p is string => p !== null).map((p) => p.replace(FORBIDDEN, '').trim())
  return `${parts.filter((p) => p !== '').join('-') || 'foto'}${frameSuffix(format)}.jpg`
}
