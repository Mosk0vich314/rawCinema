/// <reference types="node" />
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildDcp, hsvTable, profileTags, TIFF } from './dcp.testutil'
import { parseDcp } from './parseDcp'

describe('parseDcp', () => {
  it('reads back every field of a built profile', () => {
    const lookDims: [number, number, number] = [3, 2, 2]
    const tags = profileTags({
      50940: [0, 0, 0.25, 0.3, 1, 1],
      50981: lookDims,
      50982: hsvTable(lookDims, (i) => [i * 2, 0.5 + i / 32, 1 - i / 64]),
      51109: [0.35],
    })
    const p = parseDcp(buildDcp(tags))
    expect(p.cameraModel).toBe('Test Camera')
    expect(p.profileName).toBe('Test Profile')
    expect(p.illuminant1).toBe(17)
    expect(p.illuminant2).toBe(21)
    expect(p.colorMatrix1).toEqual(tags[50721])
    expect(p.colorMatrix2).toEqual(tags[50722])
    expect(p.forwardMatrix1).toEqual(tags[50964])
    expect(p.forwardMatrix2).toEqual(tags[50965])
    expect(p.hueSatDims).toEqual([4, 2, 1])
    expect(p.hueSatData1).toBeInstanceOf(Float32Array)
    expect(Array.from(p.hueSatData1)).toEqual(tags[50938])
    expect(Array.from(p.hueSatData2)).toEqual(tags[50939])
    expect(p.lookTableDims).toEqual(lookDims)
    expect(Array.from(p.lookTableData!)).toEqual(tags[50982])
    expect(Array.from(p.toneCurve!)).toEqual([0, 0, 0.25, Math.fround(0.3), 1, 1])
    expect(p.baselineExposureOffset).toBe(0.35)
  })

  it('leaves the optional tags unset when they are absent', () => {
    const p = parseDcp(buildDcp(profileTags()))
    expect(p.toneCurve).toBeUndefined()
    expect(p.baselineExposureOffset).toBe(0)
    expect(p.lookTableDims).toBeUndefined()
    expect(p.lookTableData).toBeUndefined()
  })

  it('accepts a negative exposure offset written as a signed rational', () => {
    const p = parseDcp(buildDcp(profileTags({ 51109: { type: TIFF.SRATIONAL, values: [-0.7] } })))
    expect(p.baselineExposureOffset).toBe(-0.7)
  })

  it('rejects a file that is not a camera profile', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01])
    expect(() => parseDcp(jpeg.buffer)).toThrow('not a camera profile')
    expect(() => parseDcp(new ArrayBuffer(3))).toThrow('not a camera profile')
  })

  it('names a missing required tag', () => {
    const tags = profileTags()
    delete tags[50964]
    expect(() => parseDcp(buildDcp(tags))).toThrow('50964')
  })

  it('rejects a hue/sat table whose length does not match its dimensions', () => {
    expect(() => parseDcp(buildDcp(profileTags({ 50938: [0, 1, 1] })))).toThrow('50938')
  })
})

// Reads the Adobe profile through the git-ignored tools/local.json; skipped without it.
const CONFIG_PATH = join(process.cwd(), 'tools', 'local.json')
const config: { dcpPath?: string } = existsSync(CONFIG_PATH) ? JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) : {}
const haveDcp = !!config.dcpPath && existsSync(config.dcpPath)

describe.skipIf(!haveDcp)('real camera profile', () => {
  it('reads the Adobe Standard profile', () => {
    const file = readFileSync(config.dcpPath!)
    const p = parseDcp(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer)
    expect(p.illuminant1).toBe(17)
    expect(p.illuminant2).toBe(21)
    expect(p.hueSatDims).toEqual([90, 30, 1])
    expect(p.hueSatData1.length).toBe(90 * 30 * 3)
    expect(p.hueSatData2.length).toBe(90 * 30 * 3)
    expect(p.lookTableDims).toEqual([36, 8, 16])
    expect(p.lookTableData!.length).toBe(36 * 8 * 16 * 3)
    expect(p.profileName).toBe('Adobe Standard')
    expect(p.toneCurve).toBeUndefined()
    expect(p.baselineExposureOffset).toBe(0)
  })
})
