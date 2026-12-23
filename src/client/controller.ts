import type {
  ClientContext, MarketIndexSummary, MarketSearchResult, PluginDetail, RemoteResult,
} from './contracts.js'
import type { PlazaQuery } from './query.js'

export const PAGE_SIZE = 50
const MAX_PAGE_SIZE = 100

function hasLocalFilters(query: PlazaQuery): boolean {
  return query.compatibility !== 'all' || query.installation !== 'all'
}

function sameServerQuery(left: PlazaQuery, right: PlazaQuery): boolean {
  if (left.text !== right.text || left.category !== right.category) return false
  if (left.labels.length !== right.labels.length || left.labels.some(label => !right.labels.includes(label))) return false
  if (left.sort.kind !== right.sort.kind) return false
  if (left.sort.kind === 'key') {
    return right.sort.kind === 'key' && left.sort.id === right.sort.id && left.sort.direction === right.sort.direction
  }
  return left.sort.kind === 'published'
    ? right.sort.kind === 'published' && left.sort.direction === right.sort.direction : true
}

export interface ListingState {
  readonly url: string
  readonly query: PlazaQuery
  readonly status: 'loading' | 'more' | 'ready' | 'error' | 'stopped'
  readonly scanning: boolean
  readonly value: MarketSearchResult | null
  readonly answeredQuery: PlazaQuery | null
}

export interface PlazaState {
  readonly indexes: readonly MarketIndexSummary[]
  readonly indexesStatus: 'idle' | 'loading' | 'ready' | 'error'
  readonly listing: ListingState | null
}

export type DetailState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly detail: PluginDetail }
  | { readonly status: 'error'; readonly failure: 'remote' | 'timeout' }

export const DETAIL_TIMEOUT_MS = 70_000

const DETAIL_CACHE_LIMIT = 40

const INITIAL: PlazaState = { indexes: [], indexesStatus: 'idle', listing: null }

export class PlazaController {
  private state: PlazaState = INITIAL
  private readonly listeners = new Set<() => void>()
  private disposed = false
  private indexesRead = 0
  private listingRead = 0
  private detailRead = 0
  private scanResumable = false
  private readonly detailCache = new Map<string, PluginDetail>()
  private fastestRegistry: Promise<boolean> | null = null

  constructor(private readonly remote: ClientContext['remote']) {}

  getSnapshot = (): PlazaState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  dispose(): void {
    this.disposed = true
    this.indexesRead++
    this.listingRead++
    this.detailRead++
    this.detailCache.clear()
    this.fastestRegistry = null
    this.listeners.clear()
  }

  async setIndexes(urls: readonly string[]): Promise<'saved' | 'duplicate' | 'invalid' | 'unavailable' | 'error'> {
    const answer = await this.remote.pluginMarket.setIndexes([...urls])
    if (this.disposed) return 'error'
    if (!answer.ok) {
      if (answer.error.code === 'plugin-market/settings-unavailable') return 'unavailable'
      if (answer.error.code === 'plugin-market/invalid-index-url') {
        return answer.error.details.reason === 'duplicate' ? 'duplicate' : 'invalid'
      }
      return 'error'
    }
    await this.loadIndexes()
    return 'saved'
  }

  async loadIndexes(): Promise<readonly MarketIndexSummary[] | null> {
    const read = ++this.indexesRead
    this.patch({ indexesStatus: 'loading' })
    const answer = await this.remote.pluginMarket.listIndexes()
    if (!this.current(read, this.indexesRead)) return null
    if (!answer.ok) { this.patch({ indexesStatus: 'error' }); return null }
    const listing = this.state.listing
    const removedListing = listing !== null && !answer.value.some((index: MarketIndexSummary) => index.url === listing.url)
    if (removedListing) this.listingRead++
    this.patch({
      indexesStatus: 'ready',
      indexes: answer.value,
      ...(removedListing ? { listing: null } : {}),
    })
    return answer.value
  }

  async load(url: string, query: PlazaQuery, count = PAGE_SIZE, refresh = false): Promise<void> {
    const read = ++this.listingRead
    const kept = this.state.listing?.url === url ? this.state.listing.value : null
    const answeredQuery = this.state.listing?.url === url ? this.state.listing.answeredQuery : null
    this.scanResumable = false
    this.patch({ listing: { url, query, status: 'loading', scanning: hasLocalFilters(query), value: kept, answeredQuery } })
    await this.followPages(read, url, query, count, refresh, null, kept, answeredQuery)
  }

  private async followPages(
    read: number, url: string, query: PlazaQuery, count: number, refresh: boolean,
    initial: MarketSearchResult | null, fallback: MarketSearchResult | null, fallbackAnswered: PlazaQuery | null,
  ): Promise<void> {
    let value = initial
    let restarted = false
    const local = hasLocalFilters(query)
    while (value === null || (value.nextOffset !== null && (local || value.entries.length < count))) {
      const offset = value?.entries.length ?? 0
      const remaining = local ? MAX_PAGE_SIZE : count - offset
      const answer = await this.page(url, query, offset, Math.min(MAX_PAGE_SIZE, remaining), value?.fetchedAt, refresh && value === null && !restarted)
      if (!this.current(read, this.listingRead)) return
      if (!answer.ok) {
        this.scanResumable = false
        this.patch({ listing: { url, query, status: 'error', scanning: false, value: fallback, answeredQuery: fallbackAnswered } })
        return
      }
      if (value === null || answer.value.fetchedAt === value.fetchedAt) {
        value = value === null ? answer.value : { ...answer.value, entries: [...value.entries, ...answer.value.entries] }
        if (local) {
          this.scanResumable = true
          this.patch({ listing: { url, query, status: 'loading', scanning: true, value, answeredQuery: null } })
        }
      } else if (!restarted) {
        restarted = true
        value = null
        this.scanResumable = false
        if (local) this.patch({ listing: { url, query, status: 'loading', scanning: true, value: null, answeredQuery: null } })
      } else {
        this.scanResumable = false
        this.patch({ listing: { url, query, status: 'error', scanning: false, value: fallback, answeredQuery: fallbackAnswered } })
        return
      }
    }
    this.scanResumable = false
    this.patch({ listing: { url, query, status: 'ready', scanning: false, value, answeredQuery: query } })
  }

  cancelScan(): boolean {
    const listing = this.state.listing
    if (listing === null || listing.status !== 'loading' || listing.scanning !== true) return false
    this.listingRead++
    this.patch({ listing: { ...listing, status: 'stopped', scanning: false, answeredQuery: null } })
    return true
  }

  async continueScan(): Promise<void> {
    const listing = this.state.listing
    if (listing === null || listing.status !== 'stopped' || listing.scanning !== false) return
    if (listing.value === null || listing.value.nextOffset === null || !this.scanResumable) {
      await this.load(listing.url, listing.query)
      return
    }
    const read = ++this.listingRead
    this.patch({ listing: { ...listing, status: 'loading', scanning: true } })
    await this.followPages(read, listing.url, listing.query, 0, false, listing.value, listing.value, null)
  }

  async refresh(url: string, query: PlazaQuery, count = PAGE_SIZE): Promise<void> {
    await this.load(url, query, count, true)
    await this.loadIndexes()
  }

  async more(): Promise<void> {
    const listing = this.state.listing
    if (listing === null || listing.value === null || listing.value.nextOffset === null || listing.status === 'loading' || listing.status === 'more' || listing.answeredQuery !== listing.query) return
    const { url, query, value } = listing
    const read = ++this.listingRead
    this.patch({ listing: { ...listing, status: 'more' } })
    const answer = await this.page(url, query, value.nextOffset as number, PAGE_SIZE, value.fetchedAt, false)
    if (!this.current(read, this.listingRead)) return
    if (!answer.ok) { this.patch({ listing: { ...listing, status: 'error' } }); return }
    if (answer.value.fetchedAt !== value.fetchedAt) {
      await this.load(url, query, value.entries.length + PAGE_SIZE)
      return
    }
    this.patch({ listing: { url, query, status: 'ready', scanning: false, value: { ...answer.value, entries: [...value.entries, ...answer.value.entries] }, answeredQuery: query } })
  }

  refilter(query: PlazaQuery): boolean {
    const listing = this.state.listing
    if (listing === null || listing.value === null || listing.value.nextOffset !== null || listing.answeredQuery === null
      || !sameServerQuery(listing.answeredQuery, query)) return false
    this.listingRead++
    this.patch({ listing: { url: listing.url, query, status: 'ready', scanning: false, value: listing.value, answeredQuery: query } })
    return true
  }

  async readDetail(url: string, name: string, version: string, language: string): Promise<DetailState | null> {
    const read = ++this.detailRead
    const key = `${url}\u0000${name}\u0000${version}\u0000${language}`
    const cached = this.detailCache.get(key)
    if (cached !== undefined) return { status: 'ready', detail: cached }
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<'timeout'>(resolve => { timer = setTimeout(() => resolve('timeout'), DETAIL_TIMEOUT_MS) })
    const fastest = await this.npmMirror()
    if (!this.current(read, this.detailRead)) return null
    const npmFileSources: 'npmmirror'[] = fastest ? ['npmmirror'] : []
    const answer = await Promise.race([
      this.remote.pluginMarket.readEntryDetail(url, name, version, language, { npmFileSources }), timeout,
    ])
    if (timer !== undefined) clearTimeout(timer)
    if (!this.current(read, this.detailRead)) return null
    if (answer === 'timeout') return { status: 'error', failure: 'timeout' }
    if (!answer.ok) return { status: 'error', failure: 'remote' }
    this.rememberDetail(key, answer.value)
    return { status: 'ready', detail: answer.value }
  }

  invalidateDetails(): void { this.detailRead++ }

  private rememberDetail(key: string, detail: PluginDetail): void {
    this.detailCache.delete(key)
    this.detailCache.set(key, detail)
    if (this.detailCache.size > DETAIL_CACHE_LIMIT) {
      const oldest = this.detailCache.keys().next().value
      if (oldest !== undefined) this.detailCache.delete(oldest)
    }
  }

  private npmMirror(): Promise<boolean> {
    if (this.fastestRegistry === null) {
      this.fastestRegistry = Promise.resolve()
        .then(() => this.remote.pluginRegistryProbe.fastest())
        .then(answer => {
          if (answer.ok && answer.value === 'https://registry.npmmirror.com/') return true
          this.fastestRegistry = null
          return false
        }, () => {
          this.fastestRegistry = null
          return false
        })
    }
    return this.fastestRegistry
  }

  async sourcesChanged(): Promise<void> {
    await this.loadIndexes()
  }

  async connectionReset(): Promise<void> {
    this.listingRead++
    this.invalidateDetails()
    this.detailCache.clear()
    this.fastestRegistry = null
    const indexes = await this.loadIndexes()
    const listing = this.state.listing
    if (indexes !== null && listing !== null && indexes.some(index => index.url === listing.url)) {
      await this.load(listing.url, listing.query, Math.min(MAX_PAGE_SIZE, Math.max(PAGE_SIZE, listing.value?.entries.length ?? PAGE_SIZE)))
    }
  }

  private page(url: string, query: PlazaQuery, offset: number, limit: number, fetchedAt?: number, refresh = false): Promise<RemoteResult<MarketSearchResult>> {
    return this.remote.pluginMarket.search(url, {
      ...(query.text.trim() ? { text: query.text.trim() } : {}),
      ...(query.category ? { category: query.category } : {}),
      ...(query.labels.length ? { labels: query.labels } : {}),
      sort: query.sort, offset, limit,
      ...(fetchedAt === undefined ? {} : { fetchedAt }),
      ...(refresh ? { refresh: true } : {}),
    })
  }

  private current(read: number, current: number): boolean { return !this.disposed && read === current }

  private patch(patch: Partial<PlazaState>): void {
    if (this.disposed) return
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }
}
