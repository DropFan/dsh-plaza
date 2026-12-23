import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BundleInfo, ChangeResult } from '@deepseek-ai/dsh-api-remotes/client'
import { PlazaTaskCenter, type TaskStorage } from '../src/client/tasks.js'

type Handler = (...args: any[]) => void

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

function memoryStorage() {
  let data: string | null = null
  const storage: TaskStorage = {
    getItem: () => data,
    setItem: (_key, value) => { data = value },
    removeItem: () => { data = null },
  }
  return { storage, read: () => data }
}

function setup() {
  const handlers = new Map<string, Set<Handler>>()
  const on = vi.fn((name: string, handler: Handler) => {
    const set = handlers.get(name) ?? new Set<Handler>()
    set.add(handler)
    handlers.set(name, set)
    return () => { set.delete(handler) }
  })
  const pluginManager = {
    waitForInstall: vi.fn(),
    cancelInstall: vi.fn(),
    listBundles: vi.fn().mockResolvedValue({ ok: true, value: [] }),
  }
  const ctx = { remote: { pluginManager, $on: on }, on }
  const emit = (name: string, ...args: unknown[]) => {
    for (const handler of [...(handlers.get(name) ?? [])]) handler(...args)
  }
  return { ctx, emit, pluginManager }
}

const change = (application: ChangeResult['application'], extra: Partial<ChangeResult> = {}): ChangeResult => ({
  changed: true, application, stage: 'install', target: 'demo', ...extra,
})

const oldBundle: BundleInfo = {
  name: 'demo', official: false, availability: 'installation', installed: true, enabled: true,
  optional: false, removable: true, version: '1.0.0', rows: [], overrides: [],
}

afterEach(() => { vi.useRealTimers() })

describe('PlazaTaskCenter', () => {
  it('binds an install request, records its progress and logs, and keeps the final result', async () => {
    const { ctx, emit, pluginManager } = setup()
    const pending = deferred<unknown>()
    pluginManager.waitForInstall.mockReturnValueOnce(pending.promise)
    const center = new PlazaTaskCenter(ctx as never)

    const forget = center.expectInstall({ name: 'demo' }, '2.0.0', 'Demo')
    emit('plugin-manager/install-log', { requestId: 'r1', jobId: 'j1', argv: [], cwd: '/tmp', stream: 'stdout', text: 'too early\n' })
    emit('plugin-manager/install-state', {
      requestId: 'r1', phase: 'installing', attempt: { registry: {}, index: 1, total: 2 },
    })

    expect(pluginManager.waitForInstall).toHaveBeenCalledWith('r1')
    expect(center.getSnapshot().tasks[0]).toMatchObject({
      id: 'r1', kind: 'install', name: 'demo', title: 'Demo', to: '2.0.0', phase: 'installing',
      attempt: { index: 1, total: 2 }, logs: '',
    })
    emit('plugin-manager/install-log', { requestId: 'r1', jobId: 'j1', argv: [], cwd: '/tmp', stream: 'stdout', text: 'one\n' })
    emit('plugin-manager/install-state', { requestId: 'r1', phase: 'applying' })
    emit('plugin-manager/install-log', { requestId: 'r1', jobId: 'j1', argv: [], cwd: '/tmp', stream: 'stderr', text: 'two\n' })
    expect(center.getSnapshot().tasks[0]).toMatchObject({ phase: 'applying', logs: 'one\ntwo\n' })

    pending.resolve({ ok: true, value: change('restart-required') })
    await pending.promise
    await Promise.resolve()
    expect(center.getSnapshot().tasks[0]).toMatchObject({
      phase: 'done', application: 'restart-required', restartRequired: true, connectionLost: false,
    })
    forget()
  })

  it('distinguishes cancellation from a cancellation that was too late', async () => {
    const { ctx, emit, pluginManager } = setup()
    const pending = deferred<unknown>()
    pluginManager.waitForInstall.mockReturnValueOnce(pending.promise)
    pluginManager.cancelInstall.mockResolvedValueOnce({ ok: true, value: { status: 'too-late' } })
    const center = new PlazaTaskCenter(ctx as never)
    center.expectInstall({ name: 'demo' }, '2.0.0', 'Demo')
    emit('plugin-manager/install-state', { requestId: 'r1', phase: 'installing' })

    await center.cancel('r1')
    expect(center.getSnapshot().tasks[0]).toMatchObject({ phase: 'installing', cancelTooLate: true, cancelRequested: false })

    emit('plugin-manager/install-state', { requestId: 'r1', phase: 'applying' })
    await center.cancel('r1')
    expect(pluginManager.cancelInstall).toHaveBeenCalledTimes(1)
    pending.resolve({ ok: true, value: change('applied') })
    await pending.promise
    await Promise.resolve()
    expect(center.getSnapshot().tasks[0]).toMatchObject({ phase: 'done', cancelTooLate: true })
  })

  it('shows a cancellation request and settles into cancelled', async () => {
    const { ctx, emit, pluginManager } = setup()
    const pending = deferred<unknown>()
    pluginManager.waitForInstall.mockReturnValueOnce(pending.promise)
    pluginManager.cancelInstall.mockResolvedValueOnce({ ok: true, value: { status: 'cancelled' } })
    const center = new PlazaTaskCenter(ctx as never)
    center.expectInstall({ name: 'demo' }, '2.0.0', 'Demo')
    emit('plugin-manager/install-state', { requestId: 'r1', phase: 'installing' })

    await center.cancel('r1')
    expect(center.getSnapshot().tasks[0]).toMatchObject({ cancelRequested: true })
    emit('plugin-manager/install-state', { requestId: 'r1', phase: 'cancelling' })
    expect(center.getSnapshot().tasks[0]).toMatchObject({ phase: 'cancelling', cancelRequested: true })
    pending.resolve({ ok: true, value: change('cancelled') })
    await pending.promise
    await Promise.resolve()
    expect(center.getSnapshot().tasks[0]).toMatchObject({ phase: 'cancelled', application: 'cancelled' })
  })

  it('keeps an active task after a lost reply and re-attaches after reconnect', async () => {
    const { ctx, emit, pluginManager } = setup()
    const first = deferred<unknown>()
    const second = deferred<unknown>()
    pluginManager.waitForInstall.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const center = new PlazaTaskCenter(ctx as never)
    center.expectInstall({ name: 'demo' }, '2.0.0', 'Demo')
    emit('plugin-manager/install-state', { requestId: 'r1', phase: 'installing' })

    first.resolve({ ok: false, error: 'offline' })
    await first.promise
    await Promise.resolve()
    expect(center.getSnapshot().tasks[0]).toMatchObject({ phase: 'installing', connectionLost: true })
    emit('connection/reset')
    expect(pluginManager.waitForInstall).toHaveBeenCalledTimes(2)

    second.resolve({ ok: true, value: change('applied') })
    await second.promise
    await Promise.resolve()
    expect(center.getSnapshot().tasks[0]).toMatchObject({ phase: 'done', connectionLost: false })
  })

  it('restores an active task handle from session storage and attaches a new waiter', async () => {
    const { ctx, emit, pluginManager } = setup()
    const storage = memoryStorage()
    const first = deferred<unknown>()
    pluginManager.waitForInstall.mockReturnValueOnce(first.promise)
    const original = new PlazaTaskCenter(ctx as never, storage.storage)
    original.expectInstall({ name: 'demo' }, '2.0.0', 'Demo')
    emit('plugin-manager/install-state', { requestId: 'r1', phase: 'installing', attempt: { registry: {}, index: 1, total: 2 } })
    emit('plugin-manager/install-log', { requestId: 'r1', jobId: 'j1', argv: [], cwd: '/tmp', stream: 'stdout', text: 'private log\n' })
    const saved = JSON.parse(storage.read()!) as Record<string, unknown>[]
    expect(saved).toEqual([{
      id: 'r1', kind: 'install', name: 'demo', title: 'Demo', to: '2.0.0', phase: 'installing', removed: false,
    }])
    expect(saved[0]).not.toHaveProperty('logs')
    original.dispose()

    const second = deferred<unknown>()
    pluginManager.waitForInstall.mockReturnValueOnce(second.promise)
    const restored = new PlazaTaskCenter(ctx as never, storage.storage)
    await Promise.resolve()
    await Promise.resolve()
    expect(restored.getSnapshot().tasks[0]).toMatchObject({ id: 'r1', phase: 'installing', logs: '' })
    expect(pluginManager.waitForInstall).toHaveBeenLastCalledWith('r1')
    second.resolve({ ok: true, value: change('applied') })
    await second.promise
    await Promise.resolve()
    expect(restored.getSnapshot().tasks[0]?.phase).toBe('done')
    expect(storage.read()).toBeNull()
  })

  it('tracks an update only once the target install starts, then restores the old version on failure', async () => {
    const { ctx, emit, pluginManager } = setup()
    const pending = deferred<unknown>()
    pluginManager.waitForInstall.mockReturnValueOnce(pending.promise)
    pluginManager.listBundles.mockResolvedValueOnce({ ok: true, value: [] })
    const center = new PlazaTaskCenter(ctx as never)
    center.expectUpdate({ name: 'demo' }, '2.0.0', 'Demo', '1.0.0')

    emit('plugin-manager/update-state', { requestId: 'u1', step: 'checking' })
    emit('plugin-manager/update-state', { requestId: 'u1', step: 'removing' })
    expect(center.getSnapshot().tasks).toEqual([])
    emit('plugin-manager/update-state', { requestId: 'u1', step: 'installing' })
    expect(center.getSnapshot().tasks[0]).toMatchObject({
      id: 'u1', kind: 'update', from: '1.0.0', to: '2.0.0', removed: true, phase: 'installing',
    })

    pending.resolve({ ok: true, value: change('failed', { error: { code: 'operation-error', diagnostic: 'boom' } }) })
    await pending.promise
    await vi.waitFor(() => {
      expect(center.getSnapshot().tasks[0]?.phase).toBe('restoring')
    })
    expect(pluginManager.listBundles).toHaveBeenCalledWith({ names: ['demo'] })

    pluginManager.listBundles.mockResolvedValue({ ok: true, value: [oldBundle] })
    emit('plugin-manager/changed', { reason: 'bundle' })
    await vi.waitFor(() => {
      expect(center.getSnapshot().tasks[0]).toMatchObject({ phase: 'failed', restored: true, message: 'operation-error: boom' })
    })
    expect(center.getSnapshot().tasks[0]?.restored).toBe(true)
  })

  it('ignores events for requests that Plaza did not start, and can check an unknown task again', async () => {
    const { ctx, emit, pluginManager } = setup()
    const center = new PlazaTaskCenter(ctx as never)
    emit('plugin-manager/install-state', { requestId: 'foreign', phase: 'installing' })
    expect(center.getSnapshot().tasks).toEqual([])

    const first = deferred<unknown>()
    const second = deferred<unknown>()
    pluginManager.waitForInstall.mockReturnValueOnce(first.promise)
    center.expectInstall({ name: 'demo' }, '2.0.0', 'Demo')
    emit('plugin-manager/install-state', { requestId: 'r2', phase: 'installing' })
    first.resolve({ ok: true, value: null })
    await first.promise
    await Promise.resolve()
    expect(center.getSnapshot().tasks[0]?.phase).toBe('unknown')

    pluginManager.waitForInstall.mockReturnValueOnce(second.promise)
    center.retry('r2')
    second.resolve({ ok: true, value: change('applied') })
    await second.promise
    await Promise.resolve()
    expect(center.getSnapshot().tasks[0]?.phase).toBe('done')
  })
})
