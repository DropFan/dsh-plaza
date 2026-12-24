import React, { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { Plaza } from '../src/client/Plaza.js'
import { PlazaController } from '../src/client/controller.js'
import { INITIAL_QUERY } from '../src/client/query.js'
import { PlazaTaskCenter } from '../src/client/tasks.js'

function context(listIndexes = vi.fn().mockResolvedValue({ ok: true, value: [] })) {
  const listeners = new Set<() => void>()
  const remoteListeners = new Map<string, Set<(payload?: unknown) => void>>()
  const connectionListeners = new Set<() => void>()
  const locale = { active: 'en', locales: [], revision: 0 }
  const search = vi.fn()
  const readEntryDetail = vi.fn()
  const listBundles = vi.fn().mockResolvedValue({ ok: true, value: [] })
  const listPlugins = vi.fn().mockResolvedValue({ ok: true, value: [] })
  const listVersions = vi.fn().mockResolvedValue({ ok: false, error: 'not-used' })
  const waitForInstall = vi.fn(async (): Promise<unknown> => ({ ok: true, value: null }))
  const cancelInstall = vi.fn(async (): Promise<unknown> => ({ ok: true, value: { status: 'cancelled' } }))
  const $on = vi.fn((event: string, listener: (payload?: unknown) => void) => {
    const entry = remoteListeners.get(event) ?? new Set()
    remoteListeners.set(event, entry)
    entry.add(listener)
    return () => { entry.delete(listener) }
  })
  const on = vi.fn((event: string, listener: () => void) => {
    if (event === 'connection/reset') connectionListeners.add(listener)
    return () => { connectionListeners.delete(listener) }
  })
  const ctx = {
    locale: {
      getLocale: () => locale, getSnapshot: () => locale,
      subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
      resolveText: (text: string | Record<string, string>) => typeof text === 'string' ? text : text[locale.active] ?? text.en ?? '',
    },
    remote: {
      pluginMarket: { listIndexes, search, readEntryDetail },
      pluginManager: { listBundles, listPlugins, listVersions, waitForInstall, cancelInstall },
      $on,
    },
    on,
  }
  const emit = (event: string, payload?: unknown) => {
    for (const listener of [...(remoteListeners.get(event) ?? [])]) listener(payload)
  }
  const resetConnection = () => {
    for (const listener of [...connectionListeners]) listener()
  }
  return {
    ctx,
    listIndexes,
    pluginManager: { listBundles, listPlugins, listVersions, waitForInstall, cancelInstall },
    taskCenter: new PlazaTaskCenter(ctx as never),
    emit,
    resetConnection,
  }
}

const t = (key: string, params?: Record<string, string | number>) =>
  params?.count !== undefined ? `${key}:${params.count}` : key === 'detailOrigin' ? `${key}:${params?.origin}` : key
const pageProps = { page: undefined, openPage: vi.fn(), closePage: vi.fn() }

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn(), writable: true })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function marketResult(
  installation: { status: string; installedVersion?: string } = { status: 'update-available', installedVersion: '1.0.0' },
  canUpdate = true,
) {
  const version = (value: string, update = false) => ({
    version: value, publishTimestamp: 1, source: { type: 'git', url: 'https://example.test/plugin.git', commit: '1234567890abcdef1234567890abcdef12345678' },
    engines: {}, install: { spec: `git+https://example.test/plugin.git#${value}` }, compatibility: { compatible: true }, ...(update ? { update: true } : {}),
  })
  return {
    url: 'https://example.test/index.json', title: 'Test', fetchedAt: 1, total: 1, nextOffset: null,
    metadata: { categories: {}, labels: {}, sortKeys: {} },
    entries: [{
      name: 'plugin', defaultVersion: '2.0.0', versions: [version('2.0.0', canUpdate), version('1.0.0')],
      metadata: { keywords: [], labels: [], sortKeys: {} }, installation,
    }],
  }
}

async function openDetail(detail: unknown, readme: unknown = { variants: [] }, listing = marketResult()) {
  const listIndexes = vi.fn().mockResolvedValue({ ok: true, value: [{ url: 'https://example.test/index.json', title: 'Test' }] })
  const { ctx, taskCenter } = context(listIndexes)
  ctx.remote.pluginMarket.search.mockResolvedValue({ ok: true, value: listing })
  ctx.remote.pluginMarket.readEntryDetail.mockResolvedValue({ ok: true, value: detail })
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => readme })
  vi.stubGlobal('fetch', fetchMock)
  const controller = new PlazaController({ ...ctx.remote, pluginRegistryProbe: { fastest: vi.fn().mockResolvedValue({ ok: false }) } } as never)
  const install = vi.fn()
  const update = vi.fn()
  const openPackage = vi.fn()
  render(<Plaza {...pageProps} ctx={ctx as never} controller={controller} taskCenter={taskCenter} t={t as never} install={install} update={update} openPackage={openPackage} />)
  await screen.findByLabelText('details: plugin')
  fireEvent.click(screen.getByLabelText('details: plugin'))
  return { ctx, fetchMock, controller, install, update, openPackage }
}

describe('Plaza lifecycle', () => {
  it('routes the Git update button to owner.update and exposes the filter panel state', async () => {
    const listIndexes = vi.fn().mockResolvedValue({ ok: true, value: [{ url: 'https://example.test/index.json', title: 'Test' }] })
    const { ctx, taskCenter } = context(listIndexes)
    ctx.remote.pluginMarket.search.mockResolvedValue({ ok: true, value: marketResult() })
    ctx.remote.pluginMarket.readEntryDetail.mockResolvedValue({ ok: true, value: { status: 'none' } })
    const controller = new PlazaController({ ...ctx.remote, pluginRegistryProbe: { fastest: vi.fn().mockResolvedValue({ ok: false }) } } as never)
    const install = vi.fn()
    const update = vi.fn()
    render(<Plaza {...pageProps} ctx={ctx as never} controller={controller} taskCenter={taskCenter} t={t as never} install={install} update={update} openPackage={vi.fn()} />)

    await screen.findByLabelText('details: plugin')
    const toggle = screen.getByRole('button', { name: 'filters:0' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByLabelText('details: plugin'))
    fireEvent.click(await screen.findByRole('button', { name: 'updateVersion' }))

    expect(update).toHaveBeenCalledWith({ packageName: 'plugin', version: '2.0.0', spec: 'git+https://example.test/plugin.git#2.0.0' })
    expect(install).not.toHaveBeenCalled()
  })

  it('leads with the recommended install decision and collapses alternate versions', async () => {
    const { install, update } = await openDetail({ status: 'none' }, { variants: [] }, marketResult({ status: 'not-installed' }))

    expect(screen.getByText('decisionInstall')).toBeInTheDocument()
    expect(screen.getByText('installationStatus').parentElement).toHaveTextContent('notInstalled')
    expect(screen.getByText('recommendedVersion').parentElement).toHaveTextContent('2.0.0')
    expect(screen.getByText('packageSourceTitle').parentElement).toHaveTextContent('git · https://example.test/plugin.git#1234567890abcdef1234567890abcdef12345678')
    expect(screen.getByText('installTargetTitle').parentElement).toHaveTextContent('git+https://example.test/plugin.git#2.0.0')

    const primary = screen.getByRole('button', { name: 'installVersion' })
    expect(primary).toHaveClass('plaza-detail-primary')
    expect(document.getElementById('plaza-versions-list')).toBeNull()
    const toggle = screen.getByRole('button', { name: 'allVersions:2' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(primary)
    expect(install).toHaveBeenCalledWith({ spec: 'git+https://example.test/plugin.git#2.0.0', title: 'plugin', version: '2.0.0' })
    expect(update).not.toHaveBeenCalled()

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveTextContent('hideVersions')
    const list = document.getElementById('plaza-versions-list')
    expect(list).not.toBeNull()
    expect(within(list!).getByText('1.0.0')).toBeInTheDocument()
    expect(within(list!).getByRole('button', { name: 'installVersion' })).toHaveClass('plaza-version-action')
  })

  it('keeps one primary update action and moves alternate versions behind the disclosure', async () => {
    const listing = marketResult()
    const entry = listing.entries[0]!
    const older = entry.versions[1]!
    entry.versions.push({
      ...older,
      version: '1.5.0',
      install: { spec: 'git+https://example.test/plugin.git#1.5.0' },
      update: true,
    })
    const { update, openPackage } = await openDetail({ status: 'none' }, { variants: [] }, listing)

    expect(screen.getByText('decisionUpdate')).toBeInTheDocument()
    expect(screen.queryByText('publishDate')).toBeNull()
    expect(document.getElementById('plaza-versions-list')).toBeNull()
    const primary = screen.getByRole('button', { name: 'updateVersion' })
    expect(primary).toHaveClass('plaza-detail-primary')
    expect(screen.getByRole('button', { name: 'openInstalled' })).toHaveClass('plaza-detail-secondary')

    fireEvent.click(primary)
    expect(update).toHaveBeenCalledWith({ packageName: 'plugin', version: '2.0.0', spec: 'git+https://example.test/plugin.git#2.0.0' })
    fireEvent.click(screen.getByRole('button', { name: 'openInstalled' }))
    expect(openPackage).toHaveBeenCalledWith('plugin')

    fireEvent.click(screen.getByRole('button', { name: 'allVersions:3' }))
    expect(screen.getByRole('button', { name: 'hideVersions:3' })).toHaveAttribute('aria-expanded', 'true')
    const list = document.getElementById('plaza-versions-list')
    expect(list).not.toBeNull()
    expect(within(list!).getAllByRole('button')).toHaveLength(1)
    expect(within(list!).getByRole('button', { name: 'updateVersion' })).toHaveClass('plaza-version-action')
    expect(within(list!).getByText('1.5.0')).toBeInTheDocument()
  })

  it('keeps non-Git updates on the official Installed page and explains the decision', async () => {
    const { update, openPackage } = await openDetail(
      { status: 'none' },
      { variants: [] },
      marketResult({ status: 'update-available', installedVersion: '1.0.0' }, false),
    )

    const primary = screen.getByRole('button', { name: 'openInstalled' })
    expect(primary).toHaveClass('plaza-detail-primary')
    expect(screen.getByText('decisionOfficialUpdate')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'updateVersion' })).toBeNull()

    fireEvent.click(primary)
    expect(openPackage).toHaveBeenCalledWith('plugin')
    expect(update).not.toHaveBeenCalled()
  })

  it('shows update progress, logs, cancellation and the completion action', async () => {
    const listIndexes = vi.fn().mockResolvedValue({ ok: true, value: [{ url: 'https://example.test/index.json', title: 'Test' }] })
    const { ctx, taskCenter, pluginManager, emit } = context(listIndexes)
    ctx.remote.pluginMarket.search.mockResolvedValue({ ok: true, value: marketResult() })
    ctx.remote.pluginMarket.readEntryDetail.mockResolvedValue({ ok: true, value: { status: 'none' } })
    let settle!: (value: unknown) => void
    const installResult = new Promise<unknown>(resolve => { settle = resolve })
    pluginManager.waitForInstall.mockReturnValueOnce(installResult)
    pluginManager.cancelInstall.mockResolvedValueOnce({ ok: true, value: { status: 'too-late' } })
    const update = vi.fn()
    const openPackage = vi.fn()
    const controller = new PlazaController({ ...ctx.remote, pluginRegistryProbe: { fastest: vi.fn().mockResolvedValue({ ok: false }) } } as never)
    render(<Plaza {...pageProps} ctx={ctx as never} controller={controller} taskCenter={taskCenter} t={t as never} install={vi.fn()} update={update} openPackage={openPackage} />)

    await screen.findByLabelText('details: plugin')
    fireEvent.click(screen.getByLabelText('details: plugin'))
    fireEvent.click(await screen.findByRole('button', { name: 'updateVersion' }))
    expect(update).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'tasksCount:1' })).toBeNull()

    await act(async () => {
      emit('plugin-manager/update-state', { requestId: 'u1', step: 'checking' })
      emit('plugin-manager/update-state', { requestId: 'u1', step: 'removing' })
      emit('plugin-manager/update-state', { requestId: 'u1', step: 'installing' })
    })
    expect(pluginManager.waitForInstall).toHaveBeenCalledWith('u1')
    fireEvent.click(await screen.findByRole('button', { name: 'tasksCount:1' }))
    expect(screen.getByText('tasksNote')).toBeInTheDocument()
    expect(screen.getByText('tasksUpdate')).toBeInTheDocument()
    expect(screen.getByText('tasksInstalling')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'tasksShowLog' }))
    await act(async () => {
      emit('plugin-manager/install-log', { requestId: 'u1', jobId: 'j1', argv: [], cwd: '/tmp', stream: 'stdout', text: 'Resolving package\n' })
    })
    expect(screen.getByLabelText('tasksLogLabel')).toHaveTextContent('Resolving package')

    fireEvent.click(screen.getByRole('button', { name: 'tasksCancel' }))
    await waitFor(() => expect(pluginManager.cancelInstall).toHaveBeenCalledWith('u1'))
    expect(await screen.findByText('tasksCancelTooLate')).toBeInTheDocument()

    await act(async () => {
      settle({ ok: true, value: { changed: true, application: 'applied', stage: 'install', target: 'plugin' } })
      await installResult
    })
    expect(await screen.findByText('tasksDone')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'tasksOpen' }))
    expect(openPackage).toHaveBeenCalledWith('plugin')
  })

  it('renders large result sets in batches and reveals more without refetching', async () => {
    const listIndexes = vi.fn().mockResolvedValue({ ok: true, value: [{ url: 'https://example.test/index.json', title: 'Test' }] })
    const { ctx, taskCenter } = context(listIndexes)
    const base = marketResult()
    const value = {
      ...base, total: 250, nextOffset: null,
      entries: Array.from({ length: 250 }, (_, index) => ({ ...base.entries[0], name: `plugin-${index}` })),
    }
    ctx.remote.pluginMarket.search.mockResolvedValue({ ok: true, value })
    const controller = new PlazaController({ ...ctx.remote, pluginRegistryProbe: { fastest: vi.fn().mockResolvedValue({ ok: false }) } } as never)
    render(<Plaza {...pageProps} ctx={ctx as never} controller={controller} taskCenter={taskCenter} t={t as never} install={vi.fn()} update={vi.fn()} openPackage={vi.fn()} />)

    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(100))
    fireEvent.click(screen.getByRole('button', { name: 'more' }))
    expect(screen.getAllByRole('article')).toHaveLength(200)
    fireEvent.click(screen.getByRole('button', { name: 'more' }))
    expect(screen.getAllByRole('article')).toHaveLength(250)
    expect(screen.queryByRole('button', { name: 'more' })).toBeNull()
    expect(ctx.remote.pluginMarket.search).toHaveBeenCalledTimes(1)
  })

  it('caps restored result pages to one render batch', async () => {
    const url = 'https://example.test/index.json'
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
    })
    localStorage.setItem('dsh-plaza:preferences:v1', JSON.stringify({
      view: 'grid', selectedSource: url,
      sources: { [url]: { query: INITIAL_QUERY, loadedCount: 5000, scrollY: 0 } },
    }))
    const listIndexes = vi.fn().mockResolvedValue({ ok: true, value: [{ url, title: 'Test' }] })
    const { ctx, taskCenter } = context(listIndexes)
    const base = marketResult()
    const entries = Array.from({ length: 250 }, (_, index) => ({ ...base.entries[0], name: `plugin-${index}` }))
    ctx.remote.pluginMarket.search.mockImplementation((_url: string, options: { offset: number; limit: number }) => {
      const end = options.offset + options.limit
      return Promise.resolve({ ok: true, value: { ...base, total: 250, nextOffset: end < 250 ? end : null, entries: entries.slice(options.offset, end) } })
    })
    const controller = new PlazaController({ ...ctx.remote, pluginRegistryProbe: { fastest: vi.fn().mockResolvedValue({ ok: false }) } } as never)
    render(<Plaza {...pageProps} ctx={ctx as never} controller={controller} taskCenter={taskCenter} t={t as never} install={vi.fn()} update={vi.fn()} openPackage={vi.fn()} />)

    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(100))
    expect(ctx.remote.pluginMarket.search).toHaveBeenCalledTimes(1)
    expect(ctx.remote.pluginMarket.search).toHaveBeenCalledWith(url, expect.objectContaining({ offset: 0, limit: 100 }))
  })

  it('caps plugin-manager reloads at one render batch', async () => {
    const url = 'https://example.test/index.json'
    const listIndexes = vi.fn().mockResolvedValue({ ok: true, value: [{ url, title: 'Test' }] })
    const { ctx, taskCenter } = context(listIndexes)
    const base = marketResult()
    const entries = Array.from({ length: 250 }, (_, index) => ({ ...base.entries[0], name: `plugin-${index}` }))
    ctx.remote.pluginMarket.search.mockImplementation((_url: string, options: { offset: number; limit: number }) => {
      const end = options.offset + options.limit
      return Promise.resolve({ ok: true, value: { ...base, total: 250, nextOffset: end < 250 ? end : null, entries: entries.slice(options.offset, end) } })
    })
    const controller = new PlazaController({ ...ctx.remote, pluginRegistryProbe: { fastest: vi.fn().mockResolvedValue({ ok: false }) } } as never)
    render(<Plaza {...pageProps} ctx={ctx as never} controller={controller} taskCenter={taskCenter} t={t as never} install={vi.fn()} update={vi.fn()} openPackage={vi.fn()} />)

    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(50))
    fireEvent.click(screen.getByRole('button', { name: 'more' }))
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(100))
    fireEvent.click(screen.getByRole('button', { name: 'more' }))
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(150))
    expect(ctx.remote.pluginMarket.search).toHaveBeenCalledTimes(3)

    const listeners = ctx.remote.$on.mock.calls.filter(([event]) => event === 'plugin-manager/changed').map(([, listener]) => listener)
    expect(listeners.length).toBeGreaterThan(0)
    await act(async () => { for (const listener of listeners) listener() })
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(100))
    expect(ctx.remote.pluginMarket.search).toHaveBeenCalledTimes(4)
    expect(ctx.remote.pluginMarket.search).toHaveBeenLastCalledWith(url, expect.objectContaining({ offset: 0, limit: 100 }))
  })

  it('shows read-only plugin health findings and opens the official Installed page', async () => {
    const listIndexes = vi.fn().mockResolvedValue({ ok: true, value: [{ url: 'https://example.test/index.json', title: 'Test' }] })
    const { ctx, taskCenter, pluginManager } = context(listIndexes)
    ctx.remote.pluginMarket.search.mockResolvedValue({ ok: true, value: marketResult() })
    pluginManager.listBundles.mockResolvedValue({
      ok: true,
      value: [{
        name: 'plugin', official: false, availability: 'profile', enabled: false, installed: true, removable: true,
        readOnlyReason: 'management-required', rows: [], overrides: ['legacy'],
      }],
    })
    const openPackage = vi.fn()
    const controller = new PlazaController({ ...ctx.remote, pluginRegistryProbe: { fastest: vi.fn(), list: vi.fn() } } as never)
    render(<Plaza {...pageProps} ctx={ctx as never} controller={controller} taskCenter={taskCenter} t={t as never} install={vi.fn()} update={vi.fn()} openPackage={openPackage} />)

    await screen.findByLabelText('details: plugin')
    const toggle = await screen.findByRole('button', { name: 'attentionCount:2' })
    fireEvent.click(toggle)
    expect(screen.getByText('attentionNote')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'attentionKinds' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'attentionDisabled 1' })).toBeInTheDocument()
    expect(screen.getByText('attentionReadOnly')).toBeInTheDocument()
    expect(screen.getByText('attentionOverrides:1')).toBeInTheDocument()

    fireEvent.click(screen.getAllByRole('button', { name: 'attentionOpen' })[0]!)
    expect(openPackage).toHaveBeenCalledWith('plugin')
  })

  it('does not recheck attention in a loop when the remote getter returns a new proxy', async () => {
    const listIndexes = vi.fn().mockResolvedValue({ ok: true, value: [{ url: 'https://example.test/index.json', title: 'Test' }] })
    const { ctx, taskCenter, pluginManager } = context(listIndexes)
    let managerReads = 0
    Object.defineProperty(ctx.remote, 'pluginManager', {
      configurable: true,
      get: () => {
        managerReads++
        return { ...pluginManager }
      },
    })
    ctx.remote.pluginMarket.search.mockResolvedValue({ ok: true, value: marketResult() })
    pluginManager.listBundles.mockResolvedValue({
      ok: true,
      value: [{
        name: 'plugin', official: false, availability: 'profile', enabled: false, installed: true, removable: true,
        rows: [], overrides: [],
      }],
    })
    const controller = new PlazaController({ ...ctx.remote, pluginRegistryProbe: { fastest: vi.fn().mockResolvedValue({ ok: false }) } } as never)
    render(<Plaza {...pageProps} ctx={ctx as never} controller={controller} taskCenter={taskCenter} t={t as never} install={vi.fn()} update={vi.fn()} openPackage={vi.fn()} />)

    const toggle = await screen.findByRole('button', { name: 'attentionCount:1' })
    expect(pluginManager.listPlugins).toHaveBeenCalledTimes(1)
    fireEvent.click(toggle)
    expect(pluginManager.listPlugins).toHaveBeenCalledTimes(1)
    expect(managerReads).toBeGreaterThan(0)
  })

  it('keeps the last attention count visible while a recheck is pending', async () => {
    const listIndexes = vi.fn().mockResolvedValue({ ok: true, value: [{ url: 'https://example.test/index.json', title: 'Test' }] })
    const { ctx, taskCenter, pluginManager, emit } = context(listIndexes)
    ctx.remote.pluginMarket.search.mockResolvedValue({ ok: true, value: marketResult() })
    const bundle = {
      name: 'plugin', official: false, availability: 'profile', enabled: false, installed: true, removable: true,
      rows: [], overrides: [],
    }
    pluginManager.listBundles.mockResolvedValue({ ok: true, value: [bundle] })
    let finish: (() => void) | undefined
    pluginManager.listPlugins
      .mockResolvedValueOnce({ ok: true, value: [] })
      .mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ ok: true, value: [] }) }))
    const controller = new PlazaController({ ...ctx.remote, pluginRegistryProbe: { fastest: vi.fn().mockResolvedValue({ ok: false }) } } as never)
    render(<Plaza {...pageProps} ctx={ctx as never} controller={controller} taskCenter={taskCenter} t={t as never} install={vi.fn()} update={vi.fn()} openPackage={vi.fn()} />)

    await screen.findByRole('button', { name: 'attentionCount:1' })
    act(() => { emit('plugin-manager/changed') })
    await waitFor(() => expect(pluginManager.listPlugins).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('button', { name: 'attentionCount:1' })).toBeInTheDocument()
    await act(async () => { finish?.() })
    await waitFor(() => expect(screen.getByRole('button', { name: 'attentionCount:1' })).toBeInTheDocument())
  })

  it('shows filter scan progress and resumes after a stopped scan', async () => {
    const url = 'https://example.test/index.json'
    const listIndexes = vi.fn().mockResolvedValue({ ok: true, value: [{ url, title: 'Test' }] })
    const { ctx, taskCenter } = context(listIndexes)
    const base = marketResult()
    const template = base.entries[0]!
    const initialEntries = Array.from({ length: 120 }, (_, index) => ({ ...template, name: `initial-${index}` }))
    ctx.remote.pluginMarket.search.mockImplementation((_url: string, options: { offset: number; limit: number }) => {
      const end = options.offset + options.limit
      return Promise.resolve({
        ok: true,
        value: { ...base, total: initialEntries.length, nextOffset: end < initialEntries.length ? end : null, entries: initialEntries.slice(options.offset, end) },
      })
    })
    const controller = new PlazaController({ ...ctx.remote, pluginRegistryProbe: { fastest: vi.fn().mockResolvedValue({ ok: false }) } } as never)
    render(<Plaza {...pageProps} ctx={ctx as never} controller={controller} taskCenter={taskCenter} t={t as never} install={vi.fn()} update={vi.fn()} openPackage={vi.fn()} />)
    await screen.findByLabelText('details: initial-0')
    expect(screen.getByRole('button', { name: 'more' })).toBeInTheDocument()

    const scanEntries = [0, 1].map(index => ({ ...template, name: `scan-${index}` }))
    let resolveSecond!: (value: unknown) => void
    const second = new Promise(resolve => { resolveSecond = resolve })
    const firstPage = { ...base, total: 2, nextOffset: 1, entries: [scanEntries[0]!] }
    const secondPage = { ...base, total: 2, nextOffset: null, entries: [scanEntries[1]!] }
    ctx.remote.pluginMarket.search.mockReset()
    ctx.remote.pluginMarket.search.mockResolvedValueOnce({ ok: true, value: firstPage }).mockReturnValueOnce(second)
    fireEvent.change(screen.getByLabelText('installationFilter'), { target: { value: 'update-available' } })

    expect(await screen.findByLabelText('scanProgressLabel')).toBeInTheDocument()
    await waitFor(() => expect(controller.getSnapshot().listing?.value?.entries).toHaveLength(1))
    expect(screen.getByRole('button', { name: 'cancelScan' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'more' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'cancelScan' }))
    expect(await screen.findByText('scanStoppedResults')).toBeInTheDocument()
    expect(screen.getByText('scanStoppedHint')).toBeInTheDocument()
    expect(controller.getSnapshot().listing).toMatchObject({ status: 'stopped', scanning: false })
    expect(controller.getSnapshot().listing?.value?.entries.map(entry => entry.name)).toEqual(['scan-0'])
    expect(screen.queryByRole('button', { name: 'more' })).toBeNull()

    await act(async () => { resolveSecond({ ok: true, value: secondPage }); await second })
    expect(controller.getSnapshot().listing?.value?.entries.map(entry => entry.name)).toEqual(['scan-0'])

    ctx.remote.pluginMarket.search.mockResolvedValueOnce({ ok: true, value: secondPage })
    fireEvent.click(screen.getByRole('button', { name: 'continueScan' }))
    await waitFor(() => expect(controller.getSnapshot().listing?.status).toBe('ready'))
    expect(screen.getByLabelText('details: scan-0')).toBeInTheDocument()
    expect(screen.getByLabelText('details: scan-1')).toBeInTheDocument()
    expect(screen.queryByLabelText('scanProgressLabel')).toBeNull()
    expect(ctx.remote.pluginMarket.search).toHaveBeenLastCalledWith(url, expect.objectContaining({ offset: 1, limit: 100, fetchedAt: 1 }))
  })

  it('refreshes the selected index while keeping the active query, view, and scroll position', async () => {
    const url = 'https://example.test/index.json'
    const listIndexes = vi.fn().mockResolvedValue({ ok: true, value: [{ url, title: 'Test' }] })
    const { ctx, taskCenter } = context(listIndexes)
    ctx.remote.pluginMarket.search.mockResolvedValue({ ok: true, value: marketResult() })
    const controller = new PlazaController({ ...ctx.remote, pluginRegistryProbe: { fastest: vi.fn().mockResolvedValue({ ok: false }) } } as never)
    const { container } = render(<Plaza {...pageProps} ctx={ctx as never} controller={controller} taskCenter={taskCenter} t={t as never} install={vi.fn()} update={vi.fn()} openPackage={vi.fn()} />)
    await screen.findByLabelText('details: plugin')

    fireEvent.click(screen.getByRole('button', { name: 'viewList' }))
    expect(screen.getByRole('button', { name: 'viewList' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.change(screen.getByLabelText('sort'), { target: { value: 'published' } })
    await waitFor(() => expect(ctx.remote.pluginMarket.search).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.getByLabelText('sort')).toHaveValue('published'))
    const refresh = screen.getByRole('button', { name: 'refreshIndex' })
    await waitFor(() => expect(refresh).toBeEnabled())

    const scroller = container.querySelector('.plaza-scroll') as HTMLElement
    fireEvent.scroll(scroller, { target: { scrollTop: 137 } })
    const scrollTo = HTMLElement.prototype.scrollTo as unknown as ReturnType<typeof vi.fn>
    scrollTo.mockClear()
    fireEvent.click(refresh)

    await waitFor(() => expect(ctx.remote.pluginMarket.search).toHaveBeenCalledTimes(3))
    expect(ctx.remote.pluginMarket.search).toHaveBeenLastCalledWith(url, expect.objectContaining({
      refresh: true, offset: 0, sort: { kind: 'published', direction: 'desc' },
    }))
    await waitFor(() => expect(listIndexes).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ top: 137 }))
    expect(screen.getByRole('button', { name: 'viewList' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('sort')).toHaveValue('published')
  })

  it('refreshes all currently loaded pages without resetting the restored query and view', async () => {
    const url = 'https://example.test/index.json'
    const storage = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
    })
    const sort = { kind: 'published' as const, direction: 'desc' as const }
    localStorage.setItem('dsh-plaza:preferences:v1', JSON.stringify({
      view: 'list', selectedSource: url,
      sources: { [url]: { query: { ...INITIAL_QUERY, sort }, loadedCount: 150, scrollY: 137 } },
    }))
    const listIndexes = vi.fn().mockResolvedValue({ ok: true, value: [{ url, title: 'Test' }] })
    const { ctx, taskCenter } = context(listIndexes)
    const base = marketResult()
    const entries = Array.from({ length: 150 }, (_, index) => ({ ...base.entries[0], name: `plugin-${index}` }))
    ctx.remote.pluginMarket.search.mockImplementation((_url: string, options: { offset: number; limit: number }) => {
      const end = options.offset + options.limit
      return Promise.resolve({ ok: true, value: { ...base, total: 150, nextOffset: end < 150 ? end : null, entries: entries.slice(options.offset, end) } })
    })
    const controller = new PlazaController({ ...ctx.remote, pluginRegistryProbe: { fastest: vi.fn().mockResolvedValue({ ok: false }) } } as never)
    const { container } = render(<Plaza {...pageProps} ctx={ctx as never} controller={controller} taskCenter={taskCenter} t={t as never} install={vi.fn()} update={vi.fn()} openPackage={vi.fn()} />)

    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(100))
    fireEvent.click(screen.getByRole('button', { name: 'more' }))
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(150))
    expect(ctx.remote.pluginMarket.search).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: 'viewList' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('sort')).toHaveValue('published')

    const scroller = container.querySelector('.plaza-scroll') as HTMLElement
    fireEvent.scroll(scroller, { target: { scrollTop: 137 } })
    const scrollTo = HTMLElement.prototype.scrollTo as unknown as ReturnType<typeof vi.fn>
    scrollTo.mockClear()
    ctx.remote.pluginMarket.search.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'refreshIndex' }))

    await waitFor(() => expect(ctx.remote.pluginMarket.search).toHaveBeenCalledTimes(2))
    expect(ctx.remote.pluginMarket.search.mock.calls[0]).toEqual([url, expect.objectContaining({
      offset: 0, limit: 100, refresh: true, sort,
    })])
    expect(ctx.remote.pluginMarket.search.mock.calls[1]).toEqual([url, expect.objectContaining({ offset: 100, limit: 50 })])
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(150))
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ top: 137 }))
    await waitFor(() => expect(listIndexes).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('button', { name: 'viewList' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByLabelText('sort')).toHaveValue('published')
  })

  it('survives React StrictMode effect replay and shows empty-source state', async () => {
    const { ctx, listIndexes, taskCenter } = context()
    const controller = new PlazaController({ ...ctx.remote, pluginRegistryProbe: { fastest: vi.fn() } } as never)
    render(<StrictMode><Plaza {...pageProps} ctx={ctx as never} controller={controller} taskCenter={taskCenter} t={t as never} install={vi.fn()} update={vi.fn()} openPackage={vi.fn()} /></StrictMode>)
    await act(async () => {})
    expect(listIndexes).toHaveBeenCalled()
    expect(screen.getByText('empty')).toBeInTheDocument()
    expect(controller.getSnapshot().indexesStatus).toBe('ready')
  })

  it('switches between the official README and another language without refetching', async () => {
    const official = '# Plugin\n\nEnglish README body.\n\n![English](images/en.png)'
    const english = '# Plugin\n\nEnglish README body.\n\n![English](images/en.png)'
    const chinese = '# 中文说明\n\n这是中文 README 正文。\n\n![中文](images/zh.png)'
    const { ctx, fetchMock } = await openDetail(
      { status: 'found', origin: 'readme', markdown: official, document: 'doc-official' },
      { variants: [
        { language: 'zh', origin: 'repository', path: 'README.zh-CN.md', markdown: chinese, document: 'doc-zh' },
        { language: 'en', origin: 'readme', path: 'README.md', markdown: english, document: 'doc-en' },
      ] },
    )

    const group = await screen.findByRole('group', { name: 'readmeLanguage' })
    expect(group).toBeInTheDocument()
    const zhButton = screen.getByRole('button', { name: '中文' })
    const enButton = screen.getByRole('button', { name: 'English' })
    expect(zhButton).toHaveAttribute('aria-pressed', 'false')
    expect(enButton).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('detailOrigin:detailOriginReadme')).toBeInTheDocument()
    expect(screen.getByAltText('English').getAttribute('src')).toContain('api/plugin-market/detail-file?document=doc-official&path=images%2Fen.png')

    fireEvent.click(zhButton)
    expect(await screen.findByText('这是中文 README 正文。')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '中文说明' })).toBeInTheDocument()
    expect(zhButton).toHaveAttribute('aria-pressed', 'true')
    expect(enButton).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('detailOrigin:detailOriginRepository')).toBeInTheDocument()
    expect(screen.getByAltText('中文').getAttribute('src')).toContain('api/plaza/readme-file?document=doc-zh&path=images%2Fzh.png')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(ctx.remote.pluginMarket.readEntryDetail).toHaveBeenCalledTimes(1)

    fireEvent.click(enButton)
    expect(await screen.findByText('English README body.')).toBeInTheDocument()
    expect(enButton).toHaveAttribute('aria-pressed', 'true')
    expect(zhButton).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('detailOrigin:detailOriginReadme')).toBeInTheDocument()
    expect(screen.getByAltText('English').getAttribute('src')).toContain('api/plugin-market/detail-file?document=doc-official&path=images%2Fen.png')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(ctx.remote.pluginMarket.readEntryDetail).toHaveBeenCalledTimes(1)
  })

  it('reuses cached README variants when the same detail is reopened', async () => {
    const official = '# Plugin\n\nEnglish README body.'
    const { ctx, fetchMock } = await openDetail(
      { status: 'found', origin: 'readme', markdown: official, document: 'doc-official' },
      { variants: [
        { language: 'zh', origin: 'readme', path: 'README.zh-CN.md', markdown: '# 中文\n\n中文 README 正文。', document: 'doc-zh' },
        { language: 'en', origin: 'readme', path: 'README.md', markdown: official, document: 'doc-en' },
      ] },
    )
    expect(await screen.findByRole('group', { name: 'readmeLanguage' })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /back/u }))
    await screen.findByLabelText('details: plugin')
    fireEvent.click(screen.getByLabelText('details: plugin'))
    expect(await screen.findByRole('group', { name: 'readmeLanguage' })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(ctx.remote.pluginMarket.readEntryDetail).toHaveBeenCalledTimes(1)
  })

  it('shows a switch for every detected README language', async () => {
    const official = '# Plugin\n\nEnglish README body.'
    const { fetchMock } = await openDetail(
      { status: 'found', origin: 'readme', markdown: official, document: 'doc-official' },
      { variants: [
        { language: 'zh', origin: 'readme', path: 'README.zh-CN.md', markdown: '# 中文\n\n中文 README 正文。', document: 'doc-zh' },
        { language: 'es', origin: 'readme', path: 'README_ES.md', markdown: '# Español\n\nContenido en español.', document: 'doc-es' },
        { language: 'ja', origin: 'readme', path: 'README.ja.md', markdown: '# 日本語\n\n日本語の説明です。', document: 'doc-ja' },
        { language: 'en', origin: 'readme', path: 'README.md', markdown: official, document: 'doc-en' },
      ] },
    )

    const group = await screen.findByRole('group', { name: 'readmeLanguage' })
    expect(Array.from(group.querySelectorAll('button'), (button) => button.textContent)).toEqual([
      '中文', 'Español', '日本語', 'English',
    ])
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: '日本語' })).toHaveAttribute('aria-pressed', 'false')

    fireEvent.click(screen.getByRole('button', { name: '日本語' }))
    expect(await screen.findByRole('heading', { name: '日本語' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '日本語' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'false')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('hides the language switch when no bilingual README pair exists', async () => {
    const { fetchMock } = await openDetail(
      { status: 'found', origin: 'readme', markdown: '# Plugin\n\nEnglish only.', document: 'doc-official' },
    )
    expect(await screen.findByRole('heading', { name: 'Plugin' })).toBeInTheDocument()
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('group', { name: 'readmeLanguage' })).toBeNull()
  })

  it('shows README language switch for locale-origin README details', async () => {
    const chinese = '# 中文说明\n\n这是中文 README 正文。'
    const english = '# English README\n\nEnglish README body.'
    const { fetchMock } = await openDetail(
      { status: 'found', origin: 'locale', markdown: chinese, document: 'doc-local' },
      { variants: [
        { language: 'zh', origin: 'readme', path: 'README.md', markdown: chinese, document: 'doc-zh' },
        { language: 'en', origin: 'readme', path: 'README_en.md', markdown: english, document: 'doc-en' },
      ] },
    )

    const group = await screen.findByRole('group', { name: 'readmeLanguage' })
    expect(Array.from(group.querySelectorAll('button'), (button) => button.textContent)).toEqual(['中文', 'English'])
    expect(screen.getByRole('button', { name: '中文' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('detailOrigin:detailOriginLocale')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(new URL(String(fetchMock.mock.calls[0]![0])).searchParams.get('origin')).toBe('locale')

    fireEvent.click(screen.getByRole('button', { name: 'English' }))
    expect(await screen.findByText('English README body.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('detailOrigin:detailOriginReadme')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
