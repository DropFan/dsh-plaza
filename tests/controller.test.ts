import { describe, expect, it, vi } from 'vitest'
import { DETAIL_TIMEOUT_MS, PAGE_SIZE, PlazaController } from '../src/client/controller.js'
import type { MarketSearchResult, RemoteResult } from '../src/client/contracts.js'
import { INITIAL_QUERY, type PlazaQuery } from '../src/client/query.js'

type Deferred<T> = { promise: Promise<T>; resolve(value: T): void }

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

function result(names: readonly string[], fetchedAt: number, nextOffset: number | null): MarketSearchResult {
  return {
    url: 'https://example.test/index.json',
    title: 'Test',
    metadata: { categories: {}, labels: {}, sortKeys: {} },
    fetchedAt,
    entries: names.map(name => ({ name, versions: [], metadata: { keywords: [], labels: [], sortKeys: {} }, installation: { status: 'not-installed' } })),
    total: names.length + (nextOffset === null ? 0 : PAGE_SIZE),
    nextOffset,
  } as unknown as MarketSearchResult
}

function ok(value: MarketSearchResult): RemoteResult<MarketSearchResult> {
  return { ok: true, value }
}

function setup() {
  const listIndexes = vi.fn()
  const search = vi.fn()
  const setIndexes = vi.fn()
  const readEntryDetail = vi.fn()
  const fastest = vi.fn().mockResolvedValue({ ok: true, value: 'https://registry.npmmirror.com/' })
  const controller = new PlazaController({ pluginMarket: { listIndexes, setIndexes, search, readEntryDetail }, pluginRegistryProbe: { fastest } } as never)
  return { controller, listIndexes, setIndexes, search, readEntryDetail, fastest }
}

const otherQuery: PlazaQuery = { ...INITIAL_QUERY, text: 'new' }

describe('PlazaController', () => {
  it('saves index sources only through the official remote and refreshes the list', async () => {
    const { controller, listIndexes, setIndexes } = setup()
    setIndexes.mockResolvedValue({ ok: true, value: undefined })
    listIndexes.mockResolvedValue({ ok: true, value: [{ url: 'https://example.test/index.json' }] })

    await expect(controller.setIndexes(['https://example.test/index.json'])).resolves.toBe('saved')
    expect(setIndexes).toHaveBeenCalledWith(['https://example.test/index.json'])
    expect(controller.getSnapshot().indexes).toEqual([{ url: 'https://example.test/index.json' }])
  })

  it('clears a listing whose source was removed', async () => {
    const { controller, listIndexes, setIndexes, search } = setup()
    search.mockResolvedValue(ok(result(['old'], 1, null)))
    await controller.load('https://old.test/index.json', INITIAL_QUERY)
    setIndexes.mockResolvedValue({ ok: true, value: undefined })
    listIndexes.mockResolvedValue({ ok: true, value: [{ url: 'https://new.test/index.json' }] })

    await controller.setIndexes(['https://new.test/index.json'])

    expect(controller.getSnapshot().listing).toBeNull()
  })

  it('does not restore a removed source when its pending listing resolves', async () => {
    const { controller, listIndexes, setIndexes, search } = setup()
    const pending = deferred<RemoteResult<MarketSearchResult>>()
    search.mockReturnValue(pending.promise)
    const loading = controller.load('https://old.test/index.json', INITIAL_QUERY)
    setIndexes.mockResolvedValue({ ok: true, value: undefined })
    listIndexes.mockResolvedValue({ ok: true, value: [] })

    await controller.setIndexes([])
    pending.resolve(ok(result(['orphan'], 1, null)))
    await loading

    expect(controller.getSnapshot().listing).toBeNull()
  })

  it('preserves the official duplicate-index failure reason', async () => {
    const { controller, setIndexes } = setup()
    setIndexes.mockResolvedValue({
      ok: false,
      error: { code: 'plugin-market/invalid-index-url', message: 'duplicate', details: { reason: 'duplicate' } },
    })
    await expect(controller.setIndexes(['https://example.test/index.json'])).resolves.toBe('duplicate')
  })

  it('discards an older listing response after a newer request wins', async () => {
    const { controller, search } = setup()
    const oldRead = deferred<RemoteResult<MarketSearchResult>>()
    const newRead = deferred<RemoteResult<MarketSearchResult>>()
    search.mockReturnValueOnce(oldRead.promise).mockReturnValueOnce(newRead.promise)

    const oldLoad = controller.load('https://old.test/index.json', INITIAL_QUERY)
    const newLoad = controller.load('https://new.test/index.json', otherQuery)
    newRead.resolve(ok(result(['new'], 2, null)))
    await newLoad
    oldRead.resolve(ok(result(['old'], 1, null)))
    await oldLoad

    expect(controller.getSnapshot().listing).toMatchObject({
      url: 'https://new.test/index.json', query: otherQuery, status: 'ready',
      value: { fetchedAt: 2, entries: [{ name: 'new' }] },
    })
  })

  it('pins fetchedAt while merging pages from one document', async () => {
    const { controller, search } = setup()
    search
      .mockResolvedValueOnce(ok(result(['first'], 10, 1)))
      .mockResolvedValueOnce(ok(result(['second'], 10, null)))

    await controller.load('https://example.test/index.json', INITIAL_QUERY, 2)

    expect(search).toHaveBeenNthCalledWith(1, 'https://example.test/index.json', expect.objectContaining({ offset: 0, limit: 2 }))
    expect(search).toHaveBeenNthCalledWith(2, 'https://example.test/index.json', expect.objectContaining({ offset: 1, limit: 1, fetchedAt: 10 }))
    expect(controller.getSnapshot().listing?.value?.entries.map(entry => entry.name)).toEqual(['first', 'second'])
  })

  it('loads every server page before applying a local installation filter', async () => {
    const { controller, search } = setup()
    search
      .mockResolvedValueOnce(ok(result(['first-page'], 10, 1)))
      .mockResolvedValueOnce(ok(result(['installed-on-later-page'], 10, null)))

    await controller.load('https://example.test/index.json', { ...INITIAL_QUERY, installation: 'installed' })

    expect(search).toHaveBeenCalledTimes(2)
    expect(search).toHaveBeenNthCalledWith(1, 'https://example.test/index.json', expect.objectContaining({ offset: 0, limit: 100 }))
    expect(search).toHaveBeenNthCalledWith(2, 'https://example.test/index.json', expect.objectContaining({ offset: 1, limit: 100, fetchedAt: 10 }))
    expect(controller.getSnapshot().listing?.value?.entries.map(entry => entry.name)).toEqual(['first-page', 'installed-on-later-page'])
    expect(controller.getSnapshot().listing?.value?.nextOffset).toBeNull()
  })

  it('loads every server page before applying a local compatibility filter', async () => {
    const { controller, search } = setup()
    search
      .mockResolvedValueOnce(ok(result(['first-page'], 10, 1)))
      .mockResolvedValueOnce(ok(result(['incompatible-on-later-page'], 10, null)))

    await controller.load('https://example.test/index.json', { ...INITIAL_QUERY, compatibility: 'incompatible' })

    expect(search).toHaveBeenCalledTimes(2)
    expect(controller.getSnapshot().listing?.value?.nextOffset).toBeNull()
  })

  it('loads a 4000-entry index in bounded pages for a client filter', async () => {
    const { controller, search } = setup()
    search.mockImplementation((_url: string, query: { offset: number; limit: number }) => {
      const end = Math.min(4000, query.offset + query.limit)
      return Promise.resolve(ok(result(Array.from({ length: end - query.offset }, (_, index) => `plugin-${query.offset + index}`), 10, end < 4000 ? end : null)))
    })

    await controller.load('https://example.test/index.json', { ...INITIAL_QUERY, installation: 'installed' })

    expect(search).toHaveBeenCalledTimes(40)
    expect(controller.getSnapshot().listing?.value?.entries).toHaveLength(4000)
    expect(controller.getSnapshot().listing?.value?.nextOffset).toBeNull()
  })

  it('publishes local-filter pages while scanning the rest of the index', async () => {
    const { controller, search } = setup()
    const second = deferred<RemoteResult<MarketSearchResult>>()
    search
      .mockResolvedValueOnce(ok(result(['first-page'], 10, 1)))
      .mockReturnValueOnce(second.promise)

    const loading = controller.load('https://example.test/index.json', { ...INITIAL_QUERY, installation: 'installed' })
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(controller.getSnapshot().listing).toMatchObject({ status: 'loading', query: expect.objectContaining({ installation: 'installed' }) })
    expect(controller.getSnapshot().listing?.value?.entries.map(entry => entry.name)).toEqual(['first-page'])
    expect(controller.getSnapshot().listing?.answeredQuery).toBeNull()

    second.resolve(ok(result(['second-page'], 10, null)))
    await loading
    expect(controller.getSnapshot().listing?.status).toBe('ready')
    expect(controller.getSnapshot().listing?.value?.entries.map(entry => entry.name)).toEqual(['first-page', 'second-page'])
  })

  it('reuses a fully scanned listing when only local filters change', async () => {
    const { controller, search } = setup()
    search
      .mockResolvedValueOnce(ok(result(['first-page'], 10, 1)))
      .mockResolvedValueOnce(ok(result(['second-page'], 10, null)))
    const installed: PlazaQuery = { ...INITIAL_QUERY, installation: 'installed' }
    await controller.load('https://example.test/index.json', installed)
    search.mockClear()

    const compatible: PlazaQuery = { ...installed, compatibility: 'compatible' }
    expect(controller.refilter(compatible)).toBe(true)

    expect(search).not.toHaveBeenCalled()
    expect(controller.getSnapshot().listing).toMatchObject({ query: compatible, answeredQuery: compatible, status: 'ready' })
    expect(controller.getSnapshot().listing?.value?.entries.map(entry => entry.name)).toEqual(['first-page', 'second-page'])
  })

  it('does not reuse a partial listing or a different server query', async () => {
    const { controller, search } = setup()
    search.mockResolvedValueOnce(ok(result(['first'], 10, 1)))
    await controller.load('https://example.test/index.json', INITIAL_QUERY, 1)
    expect(controller.refilter({ ...INITIAL_QUERY, installation: 'installed' })).toBe(false)

    search
      .mockResolvedValueOnce(ok(result(['first'], 10, 1)))
      .mockResolvedValueOnce(ok(result(['second'], 10, null)))
    const installed: PlazaQuery = { ...INITIAL_QUERY, installation: 'installed' }
    await controller.load('https://example.test/index.json', installed)
    expect(controller.refilter({ ...installed, text: 'other' })).toBe(false)
  })

  it('reloads from the first page instead of merging when more sees a replaced document', async () => {
    const { controller, search } = setup()
    const stalePage = Array.from({ length: PAGE_SIZE }, (_, index) => `stale-${index}`)
    search
      .mockResolvedValueOnce(ok(result(stalePage, 10, PAGE_SIZE)))
      .mockResolvedValueOnce(ok(result(['replacement-tail'], 20, null)))
      .mockResolvedValueOnce(ok(result(['fresh'], 20, null)))

    await controller.load('https://example.test/index.json', INITIAL_QUERY)
    await controller.more()

    expect(search).toHaveBeenNthCalledWith(2, 'https://example.test/index.json', expect.objectContaining({ offset: PAGE_SIZE, fetchedAt: 10 }))
    expect(search).toHaveBeenNthCalledWith(3, 'https://example.test/index.json', expect.objectContaining({ offset: 0, limit: 100 }))
    expect(controller.getSnapshot().listing).toMatchObject({ status: 'ready', value: { fetchedAt: 20 } })
    expect(controller.getSnapshot().listing?.value?.entries.map(entry => entry.name)).toEqual(['fresh'])
  })

  it('prefers npmmirror for npm detail reads when its registry probes fastest', async () => {
    const { controller, readEntryDetail, fastest } = setup()
    readEntryDetail.mockResolvedValue({ ok: true, value: { status: 'none' } })
    await controller.readDetail('https://example.test/index.json', 'plugin', '1.0.0', 'en')
    expect(fastest).toHaveBeenCalledOnce()
    expect(readEntryDetail).toHaveBeenCalledWith(
      'https://example.test/index.json', 'plugin', '1.0.0', 'en', { npmFileSources: ['npmmirror'] },
    )
  })

  it('reuses a ready detail for the same plugin, version and language', async () => {
    const { controller, readEntryDetail, fastest } = setup()
    readEntryDetail.mockResolvedValue({ ok: true, value: { status: 'none' } })
    const first = await controller.readDetail('https://example.test/index.json', 'plugin', '1.0.0', 'en')
    const second = await controller.readDetail('https://example.test/index.json', 'plugin', '1.0.0', 'en')
    expect(second).toEqual(first)
    expect(readEntryDetail).toHaveBeenCalledOnce()
    expect(fastest).toHaveBeenCalledOnce()

    await controller.readDetail('https://example.test/index.json', 'plugin', '1.0.0', 'zh')
    expect(readEntryDetail).toHaveBeenCalledTimes(2)
    expect(fastest).toHaveBeenCalledOnce()

    controller.invalidateDetails()
    await controller.readDetail('https://example.test/index.json', 'plugin', '1.0.0', 'en')
    expect(readEntryDetail).toHaveBeenCalledTimes(2)
  })

  it('does not cache a failed detail read and retries it', async () => {
    const { controller, readEntryDetail } = setup()
    readEntryDetail.mockResolvedValueOnce({ ok: false, error: { code: 'plugin-market/network' } })
    await expect(controller.readDetail('https://example.test/index.json', 'plugin', '1.0.0', 'en'))
      .resolves.toEqual({ status: 'error', failure: 'remote' })
    readEntryDetail.mockResolvedValue({ ok: true, value: { status: 'none' } })
    await expect(controller.readDetail('https://example.test/index.json', 'plugin', '1.0.0', 'en'))
      .resolves.toEqual({ status: 'ready', detail: { status: 'none' } })
    expect(readEntryDetail).toHaveBeenCalledTimes(2)
  })

  it('retries the registry probe after an unavailable answer', async () => {
    const { controller, readEntryDetail, fastest } = setup()
    fastest.mockResolvedValueOnce({ ok: false, error: { code: 'plugin-market/network' } })
    readEntryDetail.mockResolvedValue({ ok: true, value: { status: 'none' } })
    await controller.readDetail('https://example.test/index.json', 'plugin', '1.0.0', 'en')
    await controller.readDetail('https://example.test/index.json', 'plugin', '1.0.0', 'zh')
    expect(fastest).toHaveBeenCalledTimes(2)
    expect(readEntryDetail).toHaveBeenNthCalledWith(1, 'https://example.test/index.json', 'plugin', '1.0.0', 'en', { npmFileSources: [] })
    expect(readEntryDetail).toHaveBeenNthCalledWith(2, 'https://example.test/index.json', 'plugin', '1.0.0', 'zh', { npmFileSources: ['npmmirror'] })
  })

  it('clears cached details when the connection resets', async () => {
    const { controller, listIndexes, search, readEntryDetail } = setup()
    listIndexes.mockResolvedValue({ ok: true, value: [{ url: 'https://example.test/index.json' }] })
    search.mockResolvedValue(ok(result(['plugin'], 1, null)))
    readEntryDetail.mockResolvedValue({ ok: true, value: { status: 'none' } })
    await controller.load('https://example.test/index.json', INITIAL_QUERY)
    await controller.readDetail('https://example.test/index.json', 'plugin', '1.0.0', 'en')
    await controller.connectionReset()
    await controller.readDetail('https://example.test/index.json', 'plugin', '1.0.0', 'en')
    expect(readEntryDetail).toHaveBeenCalledTimes(2)
  })

  it('settles a hanging detail read as a retryable timeout', async () => {
    vi.useFakeTimers()
    const { controller, readEntryDetail } = setup()
    readEntryDetail.mockReturnValue(new Promise(() => {}))
    const reading = controller.readDetail('https://example.test/index.json', 'plugin', '1.0.0', 'en')
    await vi.advanceTimersByTimeAsync(DETAIL_TIMEOUT_MS)
    await expect(reading).resolves.toEqual({ status: 'error', failure: 'timeout' })
    vi.useRealTimers()
  })

  it('caps a connection-reset reload at one page of results', async () => {
    const { controller, listIndexes, search } = setup()
    const url = 'https://example.test/index.json'
    const names = Array.from({ length: 250 }, (_, index) => `plugin-${index}`)
    listIndexes.mockResolvedValue({ ok: true, value: [{ url }] })
    search.mockImplementation((_url: string, options: { offset: number; limit: number }) => {
      const end = options.offset + options.limit
      return Promise.resolve(ok(result(names.slice(options.offset, end), 1, end < names.length ? end : null)))
    })
    await controller.load(url, INITIAL_QUERY, 150)
    expect(search).toHaveBeenCalledTimes(2)

    search.mockClear()
    await controller.connectionReset()

    expect(search).toHaveBeenCalledTimes(1)
    expect(search).toHaveBeenCalledWith(url, expect.objectContaining({ offset: 0, limit: 100 }))
    expect(controller.getSnapshot().listing?.value?.entries).toHaveLength(100)
  })

  it('does not publish a pending result after dispose', async () => {
    const { controller, listIndexes } = setup()
    const pending = deferred<RemoteResult<readonly []>>()
    listIndexes.mockReturnValueOnce(pending.promise)
    const listener = vi.fn()
    controller.subscribe(listener)

    const loading = controller.loadIndexes()
    expect(listener).toHaveBeenCalledOnce()
    controller.dispose()
    pending.resolve({ ok: true, value: [] })

    await expect(loading).resolves.toBeNull()
    expect(listener).toHaveBeenCalledOnce()
    expect(controller.getSnapshot()).toMatchObject({ indexesStatus: 'loading', indexes: [] })
  })

  it('cancels a local scan after the current page and continues from the partial result', async () => {
    const { controller, search } = setup()
    const url = 'https://example.test/index.json'
    const second = deferred<RemoteResult<MarketSearchResult>>()
    search
      .mockResolvedValueOnce(ok(result(['first-page'], 10, 1)))
      .mockReturnValueOnce(second.promise)
      .mockResolvedValueOnce(ok(result(['second-page'], 10, null)))

    const loading = controller.load(url, { ...INITIAL_QUERY, installation: 'installed' })
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(controller.getSnapshot().listing?.scanning).toBe(true)
    expect(controller.cancelScan()).toBe(true)
    expect(controller.getSnapshot().listing).toMatchObject({ status: 'stopped', scanning: false })
    expect(controller.cancelScan()).toBe(false)

    second.resolve(ok(result(['ignored-page'], 10, null)))
    await loading
    expect(controller.getSnapshot().listing).toMatchObject({ status: 'stopped', scanning: false })
    expect(controller.getSnapshot().listing?.value?.entries.map(entry => entry.name)).toEqual(['first-page'])

    await controller.continueScan()

    expect(search).toHaveBeenNthCalledWith(3, url, expect.objectContaining({ offset: 1, limit: 100, fetchedAt: 10 }))
    expect(controller.getSnapshot().listing).toMatchObject({ status: 'ready', scanning: false })
    expect(controller.getSnapshot().listing?.value?.entries.map(entry => entry.name)).toEqual(['first-page', 'second-page'])
  })

  it('restarts a local scan when cancelled before its first page arrives', async () => {
    const { controller, search } = setup()
    const url = 'https://example.test/index.json'
    const stale = deferred<RemoteResult<MarketSearchResult>>()
    search
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(ok(result(['fresh-page'], 10, null)))

    const loading = controller.load(url, { ...INITIAL_QUERY, compatibility: 'compatible' })
    expect(controller.cancelScan()).toBe(true)
    stale.resolve(ok(result(['stale-page'], 10, 1)))
    await loading
    expect(controller.getSnapshot().listing?.value).toBeNull()

    await controller.continueScan()

    expect(search).toHaveBeenLastCalledWith(url, expect.objectContaining({ offset: 0, limit: 100 }))
    expect(controller.getSnapshot().listing).toMatchObject({ status: 'ready', scanning: false })
    expect(controller.getSnapshot().listing?.value?.entries.map(entry => entry.name)).toEqual(['fresh-page'])
  })

  it('refreshes a listing and its index metadata without changing the query', async () => {
    const { controller, listIndexes, search } = setup()
    const url = 'https://example.test/index.json'
    listIndexes.mockResolvedValue({ ok: true, value: [{ url, title: 'Test' }] })
    search.mockResolvedValue(ok(result(['plugin'], 1, null)))
    await controller.load(url, INITIAL_QUERY)
    search.mockClear()
    listIndexes.mockClear()

    await controller.refresh(url, INITIAL_QUERY, 100)

    expect(search).toHaveBeenCalledWith(url, expect.objectContaining({ offset: 0, limit: 100, refresh: true }))
    expect(listIndexes).toHaveBeenCalledOnce()
    expect(controller.getSnapshot().listing).toMatchObject({ status: 'ready', scanning: false })
  })
})
