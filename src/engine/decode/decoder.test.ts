import { decodeRaw, rgbCamOf } from './decoder'

const opened: Record<string, unknown>[] = []

// A stand-in for libraw-wasm that records the settings decodeRaw opens the file with.
vi.mock('libraw-wasm', () => ({
  default: class {
    async open(_bytes: Uint8Array, settings: Record<string, unknown>) {
      opened.push(settings)
    }
    async metadata() {
      return { width: 2, height: 1, flip: 0, camera_make: 'Sony', camera_model: 'ILCE-6700', iso_speed: 100, color_data: { cam_mul: [2048, 1024, 1536, 1024] } }
    }
    async imageData() {
      // LibRaw's half-size output is ceil(width / 2) by ceil(height / 2).
      const width = opened[opened.length - 1].halfSize ? 1 : 2
      return { width, height: 1, colors: 3, bits: 16, dataSize: width * 6, data: new Uint16Array(width * 3) }
    }
    dispose() {}
  },
}))

describe('decodeRaw', () => {
  it('asks LibRaw for linear output: gamm is the six-entry array the binding applies, power 1 and toe slope 1', async () => {
    opened.length = 0
    await decodeRaw(new ArrayBuffer(8), { half: true })
    expect(opened).toHaveLength(1)
    // libraw-wasm 1.6.0 copies gamm into LibRaw's params.gamm[6] only when the array holds 6 values and silently keeps
    // LibRaw's default BT.709 curve (0.45, 4.5) otherwise (libraw_wrapper.cpp, applySettings).
    const gamm = opened[0].gamm as number[]
    expect(gamm).toHaveLength(6)
    expect(gamm.slice(0, 2)).toEqual([1, 1])
    expect(opened[0]).toMatchObject({ outputColor: 0, outputBps: 16, noAutoBright: true, halfSize: true })
  })

  it('turns off LibRaw\'s maximum adjustment: adjustMaximumThr 0, the name libraw-wasm 1.6.0 reads', async () => {
    opened.length = 0
    await decodeRaw(new ArrayBuffer(8), { half: false })
    // Below 0.00001 LibRaw keeps the camera's white level; its default 0.75 would replace it by the frame's brightest
    // value when that lies above 75 % of it.
    expect(opened[0].adjustMaximumThr).toBe(0)
  })
})

describe('rgbCamOf', () => {
  it("takes the 3x3 part of LibRaw's 3x4 rgb_cam, row-major", () => {
    expect(rgbCamOf([[1.5, -0.4, -0.1, 0], [-0.2, 1.4, -0.2, 0], [0, -0.5, 1.5, 0]])).toEqual([1.5, -0.4, -0.1, -0.2, 1.4, -0.2, 0, -0.5, 1.5])
  })

  it('gives null when LibRaw knows no matrix (identity), or the matrix is missing or not finite', () => {
    expect(rgbCamOf([[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]])).toBeNull()
    expect(rgbCamOf(undefined)).toBeNull()
    expect(rgbCamOf([[1, 0, Number.NaN, 0], [0, 1, 0, 0], [0, 0, 1, 0]])).toBeNull()
  })
})
