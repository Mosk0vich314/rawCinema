import { act, renderHook, waitFor } from '@testing-library/react'
import { db } from '../../data/db'
import { resetDb } from '../../data/db.testutil'
import { draftOf, editValue, type Draft } from '../../domain/banco/draft'
import { DRAFT_WRITE_MS, useDrafts } from './useDrafts'

const NOW = '2026-12-19T00:00:00.000Z'

const draft = (key: string, exposure: number): Draft => editValue({ ...draftOf(null, NOW), key }, 'Exposure2012', exposure, NOW)

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(async () => {
  await resetDb()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  Reflect.deleteProperty(document, 'visibilityState')
})

/** Renders the hook and waits for the first read of the stored drafts. */
async function loadedHook() {
  const hook = renderHook(() => useDrafts())
  await waitFor(() => expect(hook.result.current.loaded).toBe(true))
  return hook
}

describe('useDrafts', () => {
  it('reads the stored drafts once', async () => {
    await db.putDraft(draft('a', 1))
    const spy = vi.spyOn(db, 'getDrafts')
    const { result, rerender } = await loadedHook()
    rerender()
    expect(result.current.drafts.get('a')?.settings.values.Exposure2012).toBe(1)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('writes a draft once, DRAFT_WRITE_MS after the last change to it', async () => {
    const { result } = await loadedHook()
    const put = vi.spyOn(db, 'putDraft').mockResolvedValue()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    act(() => result.current.set(draft('a', 1)))
    act(() => vi.advanceTimersByTime(DRAFT_WRITE_MS - 1))
    act(() => result.current.set(draft('a', 2)))
    expect(result.current.drafts.get('a')?.settings.values.Exposure2012).toBe(2)
    act(() => vi.advanceTimersByTime(DRAFT_WRITE_MS - 1))
    expect(put).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(1))
    expect(put).toHaveBeenCalledTimes(1)
    expect(put.mock.calls[0][0].settings.values.Exposure2012).toBe(2)
  })

  it('keeps a separate delay for each key', async () => {
    const { result } = await loadedHook()
    const put = vi.spyOn(db, 'putDraft').mockResolvedValue()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    act(() => result.current.set(draft('a', 1)))
    act(() => result.current.set(draft('b', 1)))
    act(() => vi.advanceTimersByTime(DRAFT_WRITE_MS))
    expect(put.mock.calls.map(([d]) => d.key).sort()).toEqual(['a', 'b'])
  })

  it('writes the waiting drafts at once when the page is hidden', async () => {
    const { result } = await loadedHook()
    const put = vi.spyOn(db, 'putDraft').mockResolvedValue()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    act(() => result.current.set(draft('a', 1)))
    setVisibility('hidden')
    expect(put).toHaveBeenCalledTimes(1)
    act(() => vi.advanceTimersByTime(DRAFT_WRITE_MS))
    expect(put).toHaveBeenCalledTimes(1)
  })

  it('writes the waiting drafts at once when the screen goes away', async () => {
    const { result, unmount } = await loadedHook()
    act(() => result.current.set(draft('a', 3)))
    unmount()
    await waitFor(async () => expect((await db.getDrafts()).map((d) => d.settings.values.Exposure2012)).toEqual([3]))
  })

  it('drops a draft at once, with its waiting write', async () => {
    await db.putDraft(draft('a', 1))
    const { result } = await loadedHook()
    act(() => result.current.set(draft('a', 2)))
    act(() => result.current.drop('a'))
    expect(result.current.drafts.has('a')).toBe(false)
    await new Promise((r) => setTimeout(r, DRAFT_WRITE_MS + 50))
    expect(await db.getDrafts()).toEqual([])
  })

  it('does not bring back from the device a draft dropped before the first read finished', async () => {
    await db.putDraft(draft('a', 1))
    let release!: () => void
    const stored = await db.getDrafts()
    vi.spyOn(db, 'getDrafts').mockImplementation(() => new Promise((r) => (release = () => r(stored))))
    const { result } = renderHook(() => useDrafts())
    act(() => result.current.drop('a'))
    await act(async () => release())
    expect(result.current.loaded).toBe(true)
    expect(result.current.drafts.has('a')).toBe(false)
  })

  it('reports a failed write and keeps the draft in memory', async () => {
    const onError = vi.fn()
    const { result } = renderHook(() => useDrafts(onError))
    await waitFor(() => expect(result.current.loaded).toBe(true))
    vi.spyOn(db, 'putDraft').mockRejectedValue(new Error('disco pieno'))
    act(() => result.current.set(draft('a', 1)))
    setVisibility('hidden')
    await waitFor(() => expect(onError).toHaveBeenCalledWith(new Error('disco pieno')))
    expect(result.current.drafts.has('a')).toBe(true)
  })
})
