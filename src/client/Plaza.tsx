import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { LocalizedText } from '@deepseek-ai/dsh-package-manifest'
import type { MarketEntry, MarketIndexSummary, PluginDetail, PluginTabProps } from './contracts.js'
import type { ClientContext } from './contracts.js'
import { Markdown, safeExternal } from './Markdown.js'
import { DETAIL_TIMEOUT_MS, PAGE_SIZE, PlazaController, type DetailState } from './controller.js'
import {
  DEFAULT_PREFERENCES, readPreferences, sourcePreference, updateSourcePreference, writePreferences, type PlazaPreferences,
} from './persistence.js'
import {
  INITIAL_QUERY, activeFilterCount, declaredQuery, filterChips, filterEntries, removeFilterChip, toggleLabel, withText, type PlazaQuery, type ViewMode,
} from './query.js'
import plazaCss from './plaza.css?inline'
import { PLAZA_VERSION } from './version.js'
import { canonicalIndexUrl, sourceAlreadyExists } from './sources.js'
import { installTargetLabel, presentedVersion, requestInstall, requestUpdate, sourceLabel, versionInstallable, type MarketVersion } from './install.js'
import { readmeLinkResolver } from './links.js'
import { readmeLanguageLabel, type ReadmeLanguage, type ReadmeVariant } from '../shared/readme.js'
import { AttentionPanel } from './AttentionPanel.js'
import { TaskPanel } from './TaskPanel.js'
import type { PlazaTaskCenter } from './tasks.js'

interface PlazaProps extends PluginTabProps {
  readonly ctx: ClientContext
  readonly controller: PlazaController
  readonly taskCenter: PlazaTaskCenter
  readonly t: (key: import('./locales.js').LocaleKey, params?: Record<string, string | number>) => string
}

function resolve(ctx: ClientContext, value: LocalizedText | undefined, fallback: string): string {
  return value === undefined ? fallback : ctx.locale.resolveText(value)
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>()
const dateTimeFormatters = new Map<string, Intl.DateTimeFormat>()

function formatDate(timestamp: number, language: string): string {
  let formatter = dateFormatters.get(language)
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat(language, { dateStyle: 'medium' })
    dateFormatters.set(language, formatter)
  }
  return formatter.format(new Date(timestamp * 1000))
}

function formatDateTime(timestamp: number, language: string): string {
  let formatter = dateTimeFormatters.get(language)
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' })
    dateTimeFormatters.set(language, formatter)
  }
  return formatter.format(new Date(timestamp))
}

function compatibilityText(version: MarketVersion, t: PlazaProps['t']): string {
  if (version.compatibility.compatible) return t('compatible')
  return version.compatibility.exempted ? t('compatibilityExempted') : t('incompatible')
}

function installationText(entry: MarketEntry, t: PlazaProps['t']): string {
  const installed = entry.installation.installedVersion
  if (entry.installation.status === 'not-installed') return t('notInstalled')
  if (entry.installation.status === 'provided') return t('provided')
  if (entry.installation.status === 'update-available') return installed
    ? t('updateFrom', { version: installed }) : t('update')
  if (entry.installation.status === 'different-version') return installed
    ? t('differentVersionValue', { version: installed }) : t('differentVersion')
  return installed ? t('installedVersion', { version: installed }) : t('installed')
}

function detailOriginText(origin: 'locale' | 'readme' | 'repository', t: PlazaProps['t']): string {
  return origin === 'locale' ? t('detailOriginLocale') : origin === 'readme' ? t('detailOriginReadme') : t('detailOriginRepository')
}

function compatibilityFilterText(filter: PlazaQuery['compatibility'], t: PlazaProps['t']): string {
  return filter === 'compatible' ? t('compatible') : filter === 'exempted' ? t('compatibilityExempted') : t('incompatible')
}

function installationFilterText(filter: PlazaQuery['installation'], t: PlazaProps['t']): string {
  if (filter === 'not-installed') return t('notInstalled')
  if (filter === 'update-available') return t('update')
  if (filter === 'different-version') return t('differentVersion')
  return filter === 'provided' ? t('provided') : t('installed')
}

function PluginIcon({ entry }: { readonly entry: MarketEntry }) {
  const [failed, setFailed] = useState(false)
  return <span className="plaza-icon" aria-hidden="true">{entry.icon !== undefined && !failed
    ? <img src={entry.icon} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
    : entry.name.slice(0, 1).toUpperCase()}</span>
}

const EMPTY_LABELS: Readonly<Record<string, { readonly title: LocalizedText }>> = {}

const Card = React.memo(function Card({ entry, onOpen, onInstall, onOpenInstalled, ctx, t, language, labels, category }: {
  readonly entry: MarketEntry
  readonly onOpen: (entry: MarketEntry, target: HTMLElement) => void
  readonly onInstall: (entry: MarketEntry, version: MarketVersion) => void
  readonly onOpenInstalled: (entry: MarketEntry) => void
  readonly ctx: ClientContext; readonly t: PlazaProps['t']; readonly language: string
  readonly labels: Readonly<Record<string, { readonly title: LocalizedText }>>; readonly category: LocalizedText | undefined
}) {
  const version = presentedVersion(entry)
  const shownLabels = entry.metadata.labels.slice(0, 2)
  const status = entry.installation.status
  return <article className="plaza-card" data-market-entry={entry.name}>
    <button className="plaza-card-main" type="button" onClick={() => onOpen(entry, document.activeElement as HTMLElement)} aria-label={`${t('details')}: ${entry.name}`}>
      <PluginIcon entry={entry} />
      <span className="plaza-card-copy">
        <strong>{resolve(ctx, entry.title, entry.name)}</strong>
        <span className="plaza-package">{entry.name}</span>
        <span className="plaza-description">{resolve(ctx, entry.description, entry.name)}</span>
        <span className="plaza-meta">{entry.author ? `${entry.author} · ` : ''}{t('versionValue', { version: version.version })} · {formatDate(version.publishTimestamp, language)}</span>
      </span>
    </button>
    <div className="plaza-card-tags">
      {category && <span>{resolve(ctx, category, entry.metadata.category ?? '')}</span>}
      {shownLabels.map(id => <span key={id}>{resolve(ctx, labels[id]?.title, id)}</span>)}
      {entry.metadata.labels.length > shownLabels.length && <span>+{entry.metadata.labels.length - shownLabels.length}</span>}
    </div>
    <footer>
      <span className="plaza-status"><span>{compatibilityText(version, t)}</span><span>{installationText(entry, t)}</span></span>
      {status === 'not-installed'
        ? <button type="button" className="plaza-action" disabled={!versionInstallable(version)} onClick={event => { event.stopPropagation(); onInstall(entry, version) }}>{t('install')}</button>
        : <button type="button" className="plaza-action" onClick={event => { event.stopPropagation(); onOpenInstalled(entry) }}>{status === 'update-available' ? t('update') : status === 'provided' ? t('provided') : t('installed')}</button>}
    </footer>
  </article>
})

type FoundDetail = Extract<PluginDetail, { status: 'found' }>

interface ReadmeState {
  readonly doc: FoundDetail
  readonly variants: readonly ReadmeVariant[]
  readonly selected: ReadmeLanguage | null
}

const README_TIMEOUT_MS = 12_000
const README_CACHE_LIMIT = 8
const RENDER_BATCH = 100

function restoredCount(count: number): number {
  return Math.min(RENDER_BATCH, Math.max(PAGE_SIZE, count))
}

function rememberReadme(cache: Map<string, readonly ReadmeVariant[]>, key: string, variants: readonly ReadmeVariant[]): void {
  cache.delete(key)
  cache.set(key, variants)
  if (cache.size > README_CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
}

function readmeVariants(value: unknown): readonly ReadmeVariant[] | undefined {
  if (typeof value !== 'object' || value === null || !('variants' in value) || !Array.isArray(value.variants)) return undefined
  const items: unknown[] = value.variants
  if (items.length < 2) return undefined
  const variants: ReadmeVariant[] = []
  for (const item of items) {
    if (typeof item !== 'object' || item === null) return undefined
    const { language, origin, path, markdown, document } = item as Record<string, unknown>
    if (typeof language !== 'string' || language === '' || (origin !== 'readme' && origin !== 'repository')
      || typeof path !== 'string' || typeof markdown !== 'string' || typeof document !== 'string') return undefined
    variants.push({ language, origin, path, markdown, document })
  }
  return new Set(variants.map(variant => variant.language)).size === variants.length ? variants : undefined
}

function detailImage(document: string, path: string): string | undefined {
  return imageUrl('api/plugin-market/detail-file', document, path)
}

function readmeImage(document: string, path: string): string | undefined {
  return imageUrl('api/plaza/readme-file', document, path)
}

function imageUrl(endpoint: string, document: string, path: string): string | undefined {
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/iu.test(path)) return undefined
  return new URL(`${endpoint}?document=${encodeURIComponent(document)}&path=${encodeURIComponent(path)}`, documentBase()).href
}

function documentBase(): string { return typeof document === 'undefined' ? 'http://localhost/' : document.baseURI }

export function Plaza({ ctx, controller, taskCenter, t, install, update, openPackage }: PlazaProps) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)
  const subscribeLocale = useCallback((listener: () => void) => ctx.locale.subscribe(listener), [ctx.locale])
  const getLocaleSnapshot = useCallback(() => ctx.locale.getSnapshot(), [ctx.locale])
  const localeSnapshot = useSyncExternalStore(subscribeLocale, getLocaleSnapshot, getLocaleSnapshot)
  const [initialPreferences] = useState<PlazaPreferences>(() => typeof localStorage === 'undefined' ? DEFAULT_PREFERENCES : readPreferences(localStorage))
  const preferencesRef = useRef(initialPreferences)
  const [source, setSourceState] = useState('')
  const sourceRef = useRef('')
  const setSource = (url: string) => { sourceRef.current = url; setSourceState(url) }
  const [query, setQuery] = useState<PlazaQuery>(INITIAL_QUERY)
  const [draft, setDraft] = useState('')
  const [renderLimit, setRenderLimit] = useState(RENDER_BATCH)
  const [view, setViewState] = useState<ViewMode>(initialPreferences.view)
  const [selected, setSelected] = useState<MarketEntry | null>(null)
  const [versionsOpen, setVersionsOpen] = useState(false)
  const [editingSources, setEditingSources] = useState(false)
  const [sourceDraft, setSourceDraft] = useState('')
  const [sourceError, setSourceError] = useState<'duplicate' | 'invalid' | 'unavailable' | 'error' | null>(null)
  const [savingSource, setSavingSource] = useState(false)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const selectedRef = useRef<MarketEntry | null>(null)
  const [detail, setDetail] = useState<DetailState | null>(null)
  const [detailRequest, setDetailRequest] = useState(0)
  const [readme, setReadme] = useState<ReadmeState | null>(null)
  const readmeCache = useRef(new Map<string, readonly ReadmeVariant[]>())
  const scrollRef = useRef<HTMLDivElement>(null)
  const scrollPosition = useRef(0)
  const returnFocus = useRef<HTMLElement | null>(null)
  const restoringScroll = useRef(false)
  const language = localeSnapshot.active
  const detailDoc = detail?.status === 'ready' && detail.detail.status === 'found' ? detail.detail : undefined
  const result = state.listing?.value ?? null
  const status = state.listing?.status ?? (state.indexesStatus === 'error' ? 'error' : state.indexesStatus === 'ready' ? 'empty' : 'loading')

  useEffect(() => {
    const tag = document.createElement('style'); tag.dataset.plugin = 'dsh-plaza'; tag.textContent = plazaCss; document.head.appendChild(tag)
    return () => tag.remove()
  }, [])
  useEffect(() => {
    void controller.loadIndexes().then(indexes => {
      if (indexes === null) return
      const preferred = preferencesRef.current.selectedSource
      const url = preferred && indexes.some(index => index.url === preferred) ? preferred : indexes[0]?.url ?? ''
      if (!url) return
      if (url !== preferred) save({ ...preferencesRef.current, selectedSource: url })
      const saved = sourcePreference(preferencesRef.current, url)
      setSource(url); setQuery(saved.query); setDraft(saved.query.text); restoringScroll.current = true
      void controller.load(url, saved.query, restoredCount(saved.loadedCount))
    })
  }, [controller])
  useEffect(() => {
    if (state.indexesStatus !== 'ready' || !source || state.indexes.some(index => index.url === source)) return
    const nextUrl = state.indexes[0]?.url ?? ''
    setSource(nextUrl)
    if (!nextUrl) {
      const { selectedSource: _selectedSource, ...withoutSelectedSource } = preferencesRef.current
      setQuery(INITIAL_QUERY); setDraft(''); save(withoutSelectedSource)
      return
    }
    const next = sourcePreference(preferencesRef.current, nextUrl)
    setQuery(next.query); setDraft(next.query.text); restoringScroll.current = true
    save({ ...preferencesRef.current, selectedSource: nextUrl })
    void controller.load(nextUrl, next.query, restoredCount(next.loadedCount))
  }, [state.indexesStatus, state.indexes, source])
  useEffect(() => {
    const disposers = [
      ctx.remote.$on('plugin-market/changed', () => { void controller.sourcesChanged() }),
      ctx.remote.$on('plugin-manager/changed', () => { const listing = controller.getSnapshot().listing; if (listing) void controller.load(listing.url, listing.query, restoredCount(listing.value?.entries.length ?? PAGE_SIZE)) }),
      ctx.on('connection/reset' as never, () => { readmeCache.current.clear(); setDetail(null); void controller.connectionReset().then(() => { const entry = selectedRef.current; if (entry !== null) void readDetail(entry) }) }),
    ]
    return () => { for (const dispose of disposers) dispose() }
  }, [controller, ctx])
  useEffect(() => {
    if (!restoringScroll.current || status !== 'ready' || !source) return
    restoringScroll.current = false
    requestAnimationFrame(() => scrollRef.current?.scrollTo({ top: sourcePreference(preferencesRef.current, source).scrollY }))
  }, [status, source])
  useEffect(() => {
    if (!source || draft === query.text) return
    const handle = window.setTimeout(() => applyQuery(withText(query, draft)), 250)
    return () => window.clearTimeout(handle)
  }, [draft, query, source])
  useEffect(() => {
    if (selected === null) return
    const listener = (event: KeyboardEvent) => { if (event.key === 'Escape') closeDetail() }
    document.addEventListener('keydown', listener)
    return () => document.removeEventListener('keydown', listener)
  }, [selected])
  useEffect(() => {
    const entry = selectedRef.current
    if (entry !== null) void readDetail(entry)
  }, [language])
  useEffect(() => {
    if (selected === null || detailDoc === undefined) {
      setReadme(null)
      return
    }
    const key = `${sourceRef.current}\u0000${selected.name}\u0000${presentedVersion(selected).version}\u0000${detailDoc.origin}`
    const cached = readmeCache.current.get(key)
    if (cached !== undefined) {
      setReadme({ doc: detailDoc, variants: cached, selected: null })
      return
    }
    setReadme(null)
    const abort = new AbortController()
    const timer = window.setTimeout(() => abort.abort(), README_TIMEOUT_MS)
    const url = new URL('api/plaza/readme', documentBase())
    url.searchParams.set('index', sourceRef.current)
    url.searchParams.set('name', selected.name)
    url.searchParams.set('version', presentedVersion(selected).version)
    url.searchParams.set('origin', detailDoc.origin)
    void fetch(url, { signal: abort.signal }).then(async response => {
      if (!response.ok) return
      const variants = readmeVariants(await response.json() as unknown)
      if (variants !== undefined && !abort.signal.aborted) {
        rememberReadme(readmeCache.current, key, variants)
        setReadme({ doc: detailDoc, variants, selected: null })
      }
    }).catch(() => {})
    return () => { window.clearTimeout(timer); abort.abort() }
  }, [detailDoc, selected, source, language])
  useEffect(() => {
    if (detail?.status !== 'loading') return
    const request = detailRequest
    const timer = window.setTimeout(() => {
      setDetail(current => current?.status === 'loading' && request === detailRequest
        ? { status: 'error', failure: 'timeout' } : current)
    }, DETAIL_TIMEOUT_MS)
    return () => window.clearTimeout(timer)
  }, [detail?.status, detailRequest])

  const save = useCallback((next: PlazaPreferences) => {
    preferencesRef.current = next; writePreferences(localStorage, next)
  }, [])
  const remember = useCallback((patch: Parameters<typeof updateSourcePreference>[2]) => {
    const currentSource = sourceRef.current
    if (currentSource) save(updateSourcePreference(preferencesRef.current, currentSource, patch))
  }, [save])
  const rememberScroll = useCallback(() => {
    const count = controller.getSnapshot().listing?.value?.entries.length ?? PAGE_SIZE
    remember({ scrollY: scrollPosition.current, loadedCount: count })
  }, [controller, remember])
  const applyQuery = useCallback((next: PlazaQuery) => {
    setQuery(next); setDraft(next.text); remember({ query: next, loadedCount: PAGE_SIZE, scrollY: 0 })
    if (!controller.refilter(next)) void controller.load(sourceRef.current, next)
  }, [controller, remember])
  const chooseSource = (url: string) => {
    rememberScroll()
    const saved = sourcePreference(preferencesRef.current, url)
    setSource(url); setQuery(saved.query); setDraft(saved.query.text); restoringScroll.current = true
    save({ ...preferencesRef.current, selectedSource: url }); void controller.load(url, saved.query, restoredCount(saved.loadedCount))
  }
  const setView = (next: ViewMode) => { setViewState(next); save({ ...preferencesRef.current, view: next }) }
  const installVersion = useCallback((entry: MarketEntry, version: MarketVersion) => {
    const title = resolve(ctx, entry.title, entry.name)
    const forget = taskCenter.expectInstall(entry, version.version, title)
    if (!requestInstall(install, entry, version, title)) forget()
  }, [ctx, install, taskCenter])
  const updateVersion = useCallback((entry: MarketEntry, version: MarketVersion) => {
    const forget = taskCenter.expectUpdate(entry, version.version, resolve(ctx, entry.title, entry.name), entry.installation.installedVersion)
    if (!requestUpdate(update, entry, version)) forget()
  }, [ctx, taskCenter, update])
  const readDetail = useCallback(async (entry: MarketEntry) => {
    setDetailRequest(value => value + 1)
    setDetail({ status: 'loading' })
    const version = presentedVersion(entry)
    const answer = await controller.readDetail(sourceRef.current, entry.name, version.version, language)
    if (answer !== null) setDetail(answer)
  }, [controller, language])
  const openDetail = useCallback(async (entry: MarketEntry, target: HTMLElement) => {
    returnFocus.current = target; rememberScroll(); selectedRef.current = entry; setSelected(entry); setVersionsOpen(false)
    await readDetail(entry)
  }, [rememberScroll, readDetail])
  const openInstalled = useCallback((entry: MarketEntry) => { openPackage(entry.name) }, [openPackage])
  const closeDetail = () => {
    controller.invalidateDetails(); selectedRef.current = null; setSelected(null); setDetail(null)
    requestAnimationFrame(() => { returnFocus.current?.focus(); const top = sourcePreference(preferencesRef.current, source).scrollY; scrollRef.current?.scrollTo({ top }) })
  }
  const showMore = async () => {
    await controller.more()
    const count = controller.getSnapshot().listing?.value?.entries.length
    if (count) { setRenderLimit(limit => Math.max(limit, count)); remember({ loadedCount: count }) }
  }
  const refreshIndex = useCallback(() => {
    if (!sourceRef.current) return
    rememberScroll()
    restoringScroll.current = true
    const current = controller.getSnapshot().listing
    void controller.refresh(sourceRef.current, query, Math.max(PAGE_SIZE, current?.value?.entries.length ?? PAGE_SIZE))
  }, [controller, query, rememberScroll])
  const addSource = async () => {
    const draft = sourceDraft.trim()
    if (!draft) return
    const url = canonicalIndexUrl(draft)
    if (url === undefined) { setSourceError('invalid'); return }
    if (sourceAlreadyExists(state.indexes.map(index => index.url), url)) { setSourceError('duplicate'); return }
    setSavingSource(true); setSourceError(null)
    const saved = await controller.setIndexes([...state.indexes.map(index => index.url), url])
    setSavingSource(false)
    if (saved !== 'saved') { setSourceError(saved); return }
    setSourceDraft(''); setEditingSources(false); setSource(url)
    const next = sourcePreference(preferencesRef.current, url)
    setQuery(next.query); setDraft(next.query.text); save({ ...preferencesRef.current, selectedSource: url })
    void controller.load(url, next.query, restoredCount(next.loadedCount))
  }
  const removeSource = async (url: string) => {
    setSavingSource(true); setSourceError(null)
    const saved = await controller.setIndexes(state.indexes.map(index => index.url).filter(item => item !== url))
    setSavingSource(false)
    if (saved !== 'saved') setSourceError(saved)
  }

  const metadata = result?.metadata
  useEffect(() => {
    if (!metadata) return
    const reduced = declaredQuery(query, metadata)
    if (reduced !== query) applyQuery(reduced)
  }, [metadata])
  useEffect(() => { setRenderLimit(RENDER_BATCH) }, [query, source])
  const categories = Object.entries(metadata?.categories ?? {})
  const labels = Object.entries(metadata?.labels ?? {})
  const sortKeys = Object.entries(metadata?.sortKeys ?? {})
  const chips = filterChips(query)
  const visibleEntries = useMemo(() => result === null ? [] : filterEntries(result.entries, query), [result, query])
  const shownEntries = visibleEntries.slice(0, renderLimit)
  const usesLocalFilters = query.compatibility !== 'all' || query.installation !== 'all'
  const scanningResults = usesLocalFilters && state.listing?.scanning === true && result !== null
  const scanStopped = usesLocalFilters && status === 'stopped' && result !== null
  const currentIndex = state.indexes.find(index => index.url === source)

  const selectedVersion = selected === null ? undefined : presentedVersion(selected)
  const activeReadme = detailDoc !== undefined && readme?.doc === detailDoc ? readme : null
  const selectedVariant = activeReadme?.selected == null
    ? undefined : activeReadme.variants.find(variant => variant.language === activeReadme.selected)
  const shown = selectedVariant ?? detailDoc
  const resolveLink = useMemo(
    () => selected === null || selectedVersion === undefined || shown === undefined || shown.origin === 'locale'
      ? undefined : readmeLinkResolver(selected, selectedVersion, shown.origin),
    [selected, selectedVersion, shown],
  )
  const resolveImage = useCallback((path: string) => {
    if (shown === undefined) return undefined
    return selectedVariant === undefined ? detailImage(shown.document, path) : readmeImage(shown.document, path)
  }, [shown, selectedVariant])
  const copyLabel = t('copyCode')
  const copiedLabel = t('copiedCode')
  const codeLabels = useMemo(() => ({ copyLabel, copiedLabel }), [copyLabel, copiedLabel])
  const mermaidLoading = t('mermaidLoading')
  const mermaidError = t('mermaidError')
  const mermaidLabels = useMemo(() => ({ loading: mermaidLoading, error: mermaidError }), [mermaidLoading, mermaidError])

  if (selected !== null) {
    const version = presentedVersion(selected)
    const primaryUpdate = selected.installation.status !== 'not-installed'
      && selected.installation.status !== 'provided'
      && selected.installation.installedVersion !== version.version
      && version.update === true
      && version.source.type === 'git'
      && versionInstallable(version)
    const doc = detailDoc
    const matchedLanguage = doc === undefined ? undefined : activeReadme?.variants.find(variant => variant.markdown === doc.markdown)?.language
    const readmeLanguage = activeReadme?.selected ?? matchedLanguage
    const chooseReadme = (next: ReadmeLanguage) => {
      if (doc === undefined || activeReadme === null) return
      const variant = activeReadme.variants.find(item => item.language === next)
      if (variant !== undefined) setReadme({ ...activeReadme, selected: variant.markdown === doc.markdown ? null : next })
    }
    return <section className="plaza-detail" aria-labelledby="plaza-detail-title">
      <button type="button" className="plaza-back" autoFocus onClick={closeDetail}>← {t('back')}</button>
      <TaskPanel center={taskCenter} t={t} onOpen={openPackage} />
      <header><PluginIcon entry={selected} /><div className="plaza-detail-heading"><h2 id="plaza-detail-title">{resolve(ctx, selected.title, selected.name)}</h2><p>{selected.name} · {version.version}</p></div><div className="plaza-detail-actions">{selected.installation.status === 'not-installed'
        ? <button type="button" className="plaza-action plaza-detail-primary" disabled={!versionInstallable(version)} onClick={() => installVersion(selected, version)}>{t('installVersion', { version: version.version })}</button>
        : primaryUpdate
          ? <><button type="button" className="plaza-action plaza-detail-primary" onClick={() => updateVersion(selected, version)}>{t('updateVersion', { version: version.version })}</button><button type="button" className="plaza-detail-secondary" onClick={() => openPackage(selected.name)}>{t('openInstalled')}</button></>
          : <button type="button" className="plaza-action plaza-detail-primary" onClick={() => openPackage(selected.name)}>{t('openInstalled')}</button>}</div></header>
      <p>{resolve(ctx, selected.description, '')}</p>
      <p className="plaza-trust" role="note">{t('installTrust', { source: resolve(ctx, currentIndex?.title, currentIndex?.url ?? source) })}</p>
      {!version.compatibility.compatible && <div className="plaza-notice" role="note"><strong>{compatibilityText(version, t)}</strong><span>{t('runtimeVersion', { version: version.compatibility.runtimeVersion })}</span>{Object.entries(version.compatibility.requirements).map(([engine, requirement]) => <span key={engine}>{t('engineRequirement', { engine, requirement })}</span>)}</div>}
      <dl className="plaza-summary">
        <div><dt>{t('installationStatus')}</dt><dd>{installationText(selected, t)}</dd></div>
        <div><dt>{t('recommendedVersion')}</dt><dd>{version.version}</dd></div>
        <div><dt>{t('compatibility')}</dt><dd>{compatibilityText(version, t)}</dd></div>
        <div><dt>{t('packageSourceTitle')}</dt><dd>{sourceLabel(selected.name, version)}</dd></div>
        <div><dt>{t('installTargetTitle')}</dt><dd>{installTargetLabel(version)}</dd></div>
      </dl>
      {selected.installation.status === 'not-installed'
        ? <p className="plaza-decision-note">{t('decisionInstall', { version: version.version })}</p>
        : primaryUpdate
          ? <p className="plaza-decision-note">{t('decisionUpdate', { version: version.version })}</p>
          : selected.installation.status === 'update-available'
            ? <p className="plaza-decision-note">{t('decisionOfficialUpdate')}</p>
            : null}
      <div className="plaza-detail-body">{detail?.status === 'loading' || detail === null ? t('detailLoading') : detail.status === 'error' ? <><p>{t(detail.failure === 'timeout' ? 'detailTimeout' : 'detailError')}</p><button onClick={() => void readDetail(selected)}>{t('retry')}</button></> : shown === undefined ? t('noDetail') : <><div className="plaza-detail-origin-row"><p className="plaza-detail-origin">{t('detailOrigin', { origin: detailOriginText(shown.origin, t) })}</p>{activeReadme !== null && <div className="plaza-readme-switch" role="group" aria-label={t('readmeLanguage')}>{activeReadme.variants.map(item => <button key={item.language} type="button" aria-pressed={readmeLanguage === item.language} title={item.language} onClick={() => chooseReadme(item.language)}>{readmeLanguageLabel(item.language)}</button>)}</div>}</div><Markdown source={shown.markdown} resolveLink={resolveLink} resolveImage={resolveImage} codeLabels={codeLabels} mermaidLabels={mermaidLabels} /></>}</div>
      <section className="plaza-versions" aria-labelledby="plaza-versions-title">
        <div className="plaza-versions-heading"><h3 id="plaza-versions-title">{t('versions')}</h3><button type="button" className="plaza-versions-toggle" aria-expanded={versionsOpen} aria-controls="plaza-versions-list" onClick={() => setVersionsOpen(open => !open)}>{t(versionsOpen ? 'hideVersions' : 'allVersions', { count: selected.versions.length })}</button></div>
        {versionsOpen && <ul id="plaza-versions-list">{selected.versions.map(item => {
          const current = selected.installation.installedVersion === item.version
          const offered = selected.installation.status !== 'provided' && !current && versionInstallable(item)
            && !(item.version === version.version && (selected.installation.status === 'not-installed' || primaryUpdate))
          const gitUpdate = offered && item.update && item.source.type === 'git' && selected.installation.status !== 'not-installed'
          return <li key={item.version}><div><strong>{item.version}</strong>{item.version === selected.defaultVersion && <span className="plaza-badge">{t('recommended')}</span>}{current && <span className="plaza-badge">{t('current')}</span>}{item.update && <span className="plaza-badge">{t('gitUpdate')}</span>}{!item.compatibility.compatible && item.compatibility.exempted && <span className="plaza-badge">{t('compatibilityExempted')}</span>}<span>{formatDate(item.publishTimestamp, language)} · {compatibilityText(item, t)}</span>{item.engines.dsh && <small>{t('requiresDsh', { requirement: item.engines.dsh })}</small>}{!item.compatibility.compatible && <small>{t('runtimeVersion', { version: item.compatibility.runtimeVersion })}</small>}<small>{t('packageSource', { source: sourceLabel(selected.name, item) })}</small><small>{t('installTarget', { target: installTargetLabel(item) })}</small></div>{offered && <button type="button" className="plaza-version-action" onClick={() => gitUpdate ? updateVersion(selected, item) : installVersion(selected, item)}>{t(gitUpdate ? 'updateVersion' : 'installVersion', { version: item.version })}</button>}{!versionInstallable(item) && <span className="plaza-version-status">{t('incompatible')}</span>}</li>
        })}</ul>}
      </section>
      <dl className="plaza-facts">
        {selected.author && <div><dt>{t('author')}</dt><dd>{selected.author}</dd></div>}
        {selected.metadata.category && <div><dt>{t('category')}</dt><dd>{resolve(ctx, metadata?.categories[selected.metadata.category]?.title, selected.metadata.category)}</dd></div>}
        {selected.metadata.labels.length > 0 && <div><dt>{t('labels')}</dt><dd>{selected.metadata.labels.map(id => resolve(ctx, metadata?.labels[id]?.title, id)).join(', ')}</dd></div>}
        {selected.metadata.keywords.length > 0 && <div><dt>{t('keywords')}</dt><dd>{selected.metadata.keywords.join(', ')}</dd></div>}
        {Object.keys(selected.metadata.sortKeys).length > 0 && <div><dt>{t('sortValues')}</dt><dd>{Object.entries(selected.metadata.sortKeys).map(([id, value]) => `${resolve(ctx, metadata?.sortKeys[id]?.title, id)}: ${value}`).join(', ')}</dd></div>}
        {selected.homepage && safeExternal(selected.homepage) && <div><dt>{t('homepage')}</dt><dd><a href={safeExternal(selected.homepage)} target="_blank" rel="noopener noreferrer">{selected.homepage} ↗</a></dd></div>}
        {selected.repository && safeExternal(selected.repository.url) && <div><dt>{t('sourceCode')}</dt><dd><a href={safeExternal(selected.repository.url)} target="_blank" rel="noopener noreferrer">{selected.repository.url} ↗</a>{selected.repository.directory && <small>{t('repositoryDirectory', { directory: selected.repository.directory })}</small>}</dd></div>}
      </dl>
    </section>
  }

  return <section className="plaza" aria-labelledby="plaza-title"><div className="plaza-scroll" ref={scrollRef} onScroll={event => { scrollPosition.current = event.currentTarget.scrollTop }} onPointerUp={rememberScroll} onKeyUp={rememberScroll}>
    <header className="plaza-heading"><div><h2 id="plaza-title">{t('title')} <span className="plaza-version">Beta {PLAZA_VERSION}</span></h2><p>{t('subtitle')}</p></div><div className="plaza-source-controls"><select aria-label={t('source')} value={source} disabled={state.indexes.length === 0} onChange={event => chooseSource(event.target.value)}>{state.indexes.length === 0 && <option value="">{t('noSources')}</option>}{state.indexes.map((index: MarketIndexSummary) => <option value={index.url} key={index.url}>{resolve(ctx, index.title, index.url)}</option>)}</select><button type="button" onClick={refreshIndex} disabled={!source || status === 'loading' || status === 'more'}>{t('refreshIndex')}</button><button type="button" onClick={() => setEditingSources(value => !value)}>{t('manageSources')}</button></div></header>
    <AttentionPanel ctx={ctx} t={t} onOpen={openPackage} />
    <TaskPanel center={taskCenter} t={t} onOpen={openPackage} />
    {editingSources && <section className="plaza-sources" aria-labelledby="plaza-sources-title"><h3 id="plaza-sources-title">{t('sourcesTitle')}</h3><p>{t('sourcesTrust')}</p><ul>{state.indexes.map(index => <li key={index.url}><div><strong>{resolve(ctx, index.title, index.url)}</strong><span>{index.url}</span>{index.description && <small>{resolve(ctx, index.description, '')}</small>}{index.error && <small className="plaza-source-error">{t('sourceLastError', { error: index.error })}</small>}</div><button type="button" disabled={savingSource} onClick={() => void removeSource(index.url)}>{t('removeSource')}</button></li>)}</ul><div className="plaza-source-add"><input type="url" value={sourceDraft} onChange={event => setSourceDraft(event.target.value)} placeholder="https://example.com/index.json" aria-label={t('sourceUrl')} /><button type="button" disabled={savingSource || sourceDraft.trim() === ''} onClick={() => void addSource()}>{t('addSource')}</button></div>{sourceError !== null && <p className="plaza-source-error" role="alert">{t(sourceError === 'duplicate' ? 'sourceDuplicate' : sourceError === 'invalid' ? 'sourceInvalid' : sourceError === 'unavailable' ? 'sourceUnavailable' : 'sourceError')}</p>}</section>}
    <button type="button" className="plaza-filter-toggle" aria-expanded={filtersOpen} aria-controls="plaza-filters" onClick={() => setFiltersOpen(value => !value)}>{t('filters', { count: activeFilterCount(query) })}</button>
    <div id="plaza-filters" className={`plaza-toolbar${filtersOpen ? ' plaza-toolbar-open' : ''}`}>
      <input type="search" value={draft} onChange={event => setDraft(event.target.value)} placeholder={t('search')} aria-label={t('search')} />
      <select aria-label={t('allCategories')} value={query.category} onChange={event => applyQuery({ ...query, category: event.target.value })}><option value="">{t('allCategories')}</option>{categories.map(([id, item]) => <option key={id} value={id}>{resolve(ctx, item.title, id)}</option>)}</select>
      <select aria-label={t('compatibilityFilter')} value={query.compatibility} onChange={event => applyQuery({ ...query, compatibility: event.target.value as PlazaQuery['compatibility'] })}><option value="all">{t('allCompatibility')}</option><option value="compatible">{t('compatible')}</option><option value="exempted">{t('compatibilityExempted')}</option><option value="incompatible">{t('incompatible')}</option></select>
      <select aria-label={t('installationFilter')} value={query.installation} onChange={event => applyQuery({ ...query, installation: event.target.value as PlazaQuery['installation'] })}><option value="all">{t('allInstallation')}</option><option value="not-installed">{t('notInstalled')}</option><option value="installed">{t('installed')}</option><option value="update-available">{t('update')}</option><option value="different-version">{t('differentVersion')}</option><option value="provided">{t('provided')}</option></select>
      <select aria-label={t('sort')} value={query.sort.kind === 'key' ? `key:${query.sort.id}` : query.sort.kind} onChange={event => { const value = event.target.value; applyQuery({ ...query, sort: value.startsWith('key:') ? { kind: 'key', id: value.slice(4), direction: metadata!.sortKeys[value.slice(4)]?.order ?? 'asc' } : value === 'published' ? { kind: 'published', direction: 'desc' } : value === 'relevance' ? { kind: 'relevance' } : { kind: 'index' } }) }}>
        <option value="index">{t('sortIndex')}</option><option value="relevance">{t('sortRelevance')}</option><option value="published">{t('sortNewest')}</option>{sortKeys.map(([id, item]) => <option key={id} value={`key:${id}`}>{resolve(ctx, item.title, id)}</option>)}
      </select>
      <div className="plaza-view" role="group" aria-label={t('view')}><button type="button" aria-label={t('viewGrid')} aria-pressed={view === 'grid'} onClick={() => setView('grid')}>▦</button><button type="button" aria-label={t('viewList')} aria-pressed={view === 'list'} onClick={() => setView('list')}>☷</button></div>
    </div>
    {labels.length > 0 && <fieldset className={`plaza-labels${filtersOpen ? ' plaza-labels-open' : ''}`}><legend>{t('labels')}</legend>{labels.map(([id, item]) => <label key={id}><input type="checkbox" checked={query.labels.includes(id)} onChange={() => applyQuery({ ...query, labels: toggleLabel(query.labels, id) })} />{resolve(ctx, item.title, id)}</label>)}</fieldset>}
    {activeFilterCount(query) > 0 && <div className="plaza-chips">{query.text && <button aria-label={t('removeFilter', { name: query.text })} onClick={() => applyQuery(withText(query, ''))}>“{query.text}” ×</button>}{chips.map(chip => <button key={`${chip.kind}:${chip.id}`} aria-label={t('removeFilter', { name: chip.id })} onClick={() => applyQuery(removeFilterChip(query, chip))}>{chip.id} ×</button>)}{query.compatibility !== 'all' && <button onClick={() => applyQuery({ ...query, compatibility: 'all' })}>{compatibilityFilterText(query.compatibility, t)} ×</button>}{query.installation !== 'all' && <button onClick={() => applyQuery({ ...query, installation: 'all' })}>{installationFilterText(query.installation, t)} ×</button>}<button onClick={() => applyQuery(INITIAL_QUERY)}>{t('clear')}</button></div>}
    <div className="plaza-result-meta" aria-live="polite">{result && (scanningResults ? t('scanningResults', { visible: visibleEntries.length, scanned: result.entries.length, total: result.total }) : scanStopped ? t('scanStoppedResults', { visible: visibleEntries.length, scanned: result.entries.length, total: result.total }) : usesLocalFilters ? t('filteredResults', { visible: visibleEntries.length, total: result.total }) : t('results', { count: result.total }))}{result && <span>{t('indexFetchedAt', { date: formatDateTime(result.fetchedAt, language) })}</span>}</div>
    {scanningResults && result && <div className="plaza-scan" role="status"><progress max={Math.max(1, result.total)} value={Math.min(result.entries.length, result.total)} aria-label={t('scanProgressLabel')} /><button type="button" onClick={() => controller.cancelScan()}>{t('cancelScan')}</button></div>}
    {scanStopped && result && <div className="plaza-scan plaza-scan-stopped" role="status"><span>{t('scanStoppedHint')}</span><button type="button" onClick={() => void controller.continueScan()}>{t('continueScan')}</button></div>}
    {status === 'error' ? <div className="plaza-state">{t('error')}<button onClick={() => void controller.load(source, query, Math.max(PAGE_SIZE, result?.entries.length ?? PAGE_SIZE))}>{t('retry')}</button></div> : status === 'loading' && visibleEntries.length === 0 ? <div className="plaza-state">{t('loading')}</div> : status === 'empty' || visibleEntries.length === 0 ? <div className="plaza-state">{scanStopped ? t('scanStoppedNoResults') : t('empty')}{activeFilterCount(query) > 0 && <button type="button" onClick={() => applyQuery(INITIAL_QUERY)}>{t('clear')}</button>}</div> : <div className={view === 'grid' ? 'plaza-grid' : 'plaza-list'}>{shownEntries.map(entry => <Card key={entry.name} entry={entry} onOpen={openDetail} onInstall={installVersion} onOpenInstalled={openInstalled} ctx={ctx} t={t} language={language} labels={metadata?.labels ?? EMPTY_LABELS} category={entry.metadata.category ? metadata?.categories[entry.metadata.category]?.title : undefined} />)}</div>}
    {!scanningResults && !scanStopped && (result?.nextOffset != null || visibleEntries.length > renderLimit) && <button className="plaza-more" type="button" disabled={status === 'more'} onClick={() => { if (visibleEntries.length > renderLimit) setRenderLimit(limit => limit + RENDER_BATCH); else void showMore() }}>{status === 'more' ? t('loading') : t('more')}</button>}
  </div></section>
}
