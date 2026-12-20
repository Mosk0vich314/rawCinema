import { exportFileName, planTiles } from './tiles'

describe('planTiles', () => {
  it('covers a 5504x4128 frame with nine tiles of at most 2048, every pixel exactly once', () => {
    const tiles = planTiles(5504, 4128, 2048)
    expect(tiles).toHaveLength(9)
    const hits = new Uint8Array(5504 * 4128)
    for (const t of tiles) {
      expect(t.width).toBeLessThanOrEqual(2048)
      expect(t.height).toBeLessThanOrEqual(2048)
      for (let y = t.y; y < t.y + t.height; y++) for (let x = t.x; x < t.x + t.width; x++) hits[y * 5504 + x]++
    }
    expect(hits.every((h) => h === 1)).toBe(true)
    expect(tiles.filter((t) => t.x === 4096).map((t) => t.width)).toEqual([1408, 1408, 1408])
    expect(tiles.filter((t) => t.y === 4096).map((t) => t.height)).toEqual([32, 32, 32])
  })

  it('returns one tile for an image smaller than a tile', () => {
    expect(planTiles(100, 100, 2048)).toEqual([{ x: 0, y: 0, width: 100, height: 100 }])
  })

  it('rejects sizes that are not positive whole numbers', () => {
    expect(() => planTiles(0, 100, 2048)).toThrow()
    expect(() => planTiles(100, 100, 0)).toThrow()
    expect(() => planTiles(100.5, 100, 2048)).toThrow()
  })
})

describe('exportFileName', () => {
  it('joins the photo name without its extension and the look title', () => {
    expect(exportFileName('DSC01985.ARW', 'Titolo Finto')).toBe('DSC01985-Titolo Finto.jpg')
  })

  it('uses the photo name alone without a look', () => {
    expect(exportFileName('DSC01985.ARW', null)).toBe('DSC01985.jpg')
  })

  it('removes the characters file systems refuse', () => {
    expect(exportFileName('DSC01985.ARW', 'A\\B/C:D*E?F"G<H>I|J')).toBe('DSC01985-ABCDEFGHIJ.jpg')
  })

  it('keeps a name without extension whole', () => {
    expect(exportFileName('foto', 'Roma')).toBe('foto-Roma.jpg')
  })

  it("puts the format's suffix before the extension, and nothing for the original format", () => {
    expect(exportFileName('DSC1.ARW', 'Look', '2.39:1')).toBe('DSC1-Look 2.39.jpg')
    expect(exportFileName('DSC1.ARW', 'Look', '16:9')).toBe('DSC1-Look 16x9.jpg')
    expect(exportFileName('DSC1.ARW', null, '4:5')).toBe('DSC1 4x5.jpg')
    expect(exportFileName('DSC1.ARW', 'Look', 'original')).toBe('DSC1-Look.jpg')
    expect(exportFileName('DSC1.ARW', 'Look')).toBe('DSC1-Look.jpg')
  })
})
