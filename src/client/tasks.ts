import type {
  BundleInfo, ChangeResult, PluginInstallCancellation, PluginInstallLogChunk, PluginInstallProgress,
  PluginInstallRequestId, PluginUpdateProgress,
} from '@deepseek-ai/dsh-api-remotes/client'
import type { ClientContext, RemoteResult } from './contracts.js'

export type TaskKind = 'install' | 'update'
export type TaskPhase = 'installing' | 'cancelling' | 'applying' | 'restoring' | 'done' | 'failed' | 'cancelled' | 'unknown'

export interface PlazaTask {
  readonly id: string
  readonly kind: TaskKind
  readonly name: string
  readonly title: string | undefined
  readonly from: string | undefined
  readonly to: string
  readonly phase: TaskPhase
  readonly attempt: { readonly index: number; readonly total: number } | undefined
  readonly application: ChangeResult['application'] | undefined
  readonly restartRequired: boolean
  readonly message: string | undefined
  readonly cancelTooLate: boolean
  readonly cancelRequested: boolean
  readonly connectionLost: boolean
  readonly removed: boolean
  readonly restored: boolean
  readonly logs: string
  readonly logTruncated: boolean
  readonly updatedAt: number
}

export interface PlazaTaskSnapshot {
  readonly tasks: readonly PlazaTask[]
}

type PlazaTaskPatch = { -readonly [K in keyof PlazaTask]?: PlazaTask[K] }

export interface TaskStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface TaskRemote {
  readonly waitForInstall: (requestId: PluginInstallRequestId) => Promise<RemoteResult<ChangeResult | null>>
  readonly cancelInstall: (requestId: PluginInstallRequestId) => Promise<RemoteResult<PluginInstallCancellation>>
  readonly listBundles: (options: { readonly names?: readonly string[] }) => Promise<RemoteResult<BundleInfo[]>>
}

interface Intent {
  readonly kind: TaskKind
  readonly name: string
  readonly title: string | undefined
  readonly from: string | undefined
  readonly to: string
  readonly since: number
  requestId: string | undefined
  removing: boolean
}

const STORAGE_KEY = 'dsh-plaza:tasks:v1'
const INTENT_TTL_MS = 2 * 60_000
const RESTORE_TIMEOUT_MS = 15_000
const RESTORE_RETRY_MS = 500
const LOG_LIMIT = 40_000
const ACTIVE_PHASES: readonly TaskPhase[] = ['installing', 'cancelling', 'applying', 'restoring']

export function isActiveTask(task: PlazaTask): boolean {
  return ACTIVE_PHASES.includes(task.phase)
}

function errorText(error: ChangeResult['error']): string | undefined {
  if (error === undefined) return undefined
  return error.diagnostic ? `${error.code}: ${error.diagnostic}` : error.code
}

function isPhase(value: unknown): value is TaskPhase {
  return typeof value === 'string' && (ACTIVE_PHASES as readonly string[]).includes(value)
}

function readStored(raw: string | null): PlazaTask[] {
  if (raw === null) return []
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return []
    const now = Date.now()
    const tasks: PlazaTask[] = []
    for (const item of value) {
      if (typeof item !== 'object' || item === null) continue
      const row = item as Record<string, unknown>
      if (typeof row.id !== 'string' || row.id === '' || (row.kind !== 'install' && row.kind !== 'update')
        || typeof row.name !== 'string' || typeof row.to !== 'string' || !isPhase(row.phase)) continue
      tasks.push({
        id: row.id, kind: row.kind, name: row.name, to: row.to, phase: row.phase,
        title: typeof row.title === 'string' ? row.title : undefined,
        from: typeof row.from === 'string' ? row.from : undefined,
        attempt: undefined, application: undefined, restartRequired: false, message: undefined,
        cancelTooLate: false, cancelRequested: false, connectionLost: false,
        removed: row.removed === true, restored: false, logs: '', logTruncated: false, updatedAt: now,
      })
    }
    return tasks
  } catch {
    return []
  }
}

/**
 * Observes installation and update requests that Plaza handed to the official
 * Plugin Manager. It never writes a package or a profile: labels, logs and
 * outcomes come from the public remote events and read APIs.
 */
export class PlazaTaskCenter {
  private tasks: PlazaTask[] = []
  private snapshot: PlazaTaskSnapshot = { tasks: [] }
  private readonly intents: Intent[] = []
  private readonly listeners = new Set<() => void>()
  private readonly tickets = new Map<string, number>()
  private readonly restoreTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly restoreSince = new Map<string, number>()
  private readonly unsubscribers: (() => void)[] = []
  private disposed = false

  constructor(private readonly ctx: ClientContext, private readonly storage?: TaskStorage) {
    this.tasks = readStored(this.safeRead())
    this.publish(false)
    const remote = ctx.remote
    this.unsubscribers.push(
      remote.$on('plugin-manager/install-state', (progress: PluginInstallProgress) => { this.installState(progress) }),
      remote.$on('plugin-manager/update-state', (progress: PluginUpdateProgress) => { this.updateState(progress) }),
      remote.$on('plugin-manager/install-log', (chunk: PluginInstallLogChunk) => { this.log(chunk) }),
      remote.$on('plugin-manager/changed', () => { this.changed() }),
      ctx.on('connection/reset' as never, () => { this.reconnected() }),
    )
    if (this.tasks.length > 0) queueMicrotask(() => { for (const task of [...this.tasks]) this.reattach(task.id) })
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  readonly getSnapshot = (): PlazaTaskSnapshot => this.snapshot

  expectInstall(entry: { readonly name: string }, version: string, title: string): () => void {
    return this.expect({ kind: 'install', name: entry.name, title, from: undefined, to: version })
  }

  expectUpdate(entry: { readonly name: string }, version: string, title: string, from: string | undefined): () => void {
    return this.expect({ kind: 'update', name: entry.name, title, from, to: version })
  }

  dismiss(id: string): void {
    const task = this.tasks.find(item => item.id === id)
    if (task === undefined || isActiveTask(task)) return
    this.clearRestoreTimer(id)
    this.restoreSince.delete(id)
    this.tasks = this.tasks.filter(item => item.id !== id)
    this.publish()
  }

  async cancel(id: string): Promise<void> {
    const task = this.tasks.find(item => item.id === id)
    if (task === undefined || task.phase !== 'installing' || task.cancelRequested) return
    this.patch(id, { cancelRequested: true })
    try {
      const answer = await this.manager.cancelInstall(id as PluginInstallRequestId)
      if (!answer.ok) { this.patch(id, { cancelRequested: false, connectionLost: true }); return }
      if (answer.value.status === 'too-late') this.patch(id, { cancelTooLate: true, cancelRequested: false })
      if (answer.value.status === 'not-running') { this.patch(id, { cancelRequested: false }); this.reattach(id) }
    } catch {
      this.patch(id, { cancelRequested: false, connectionLost: true })
    }
  }

  retry(id: string): void {
    const task = this.tasks.find(item => item.id === id)
    if (task === undefined) return
    if (task.phase === 'unknown') this.attach(id)
    else this.reattach(id)
  }

  dispose(): void {
    this.disposed = true
    for (const dispose of this.unsubscribers) dispose()
    this.unsubscribers.length = 0
    for (const timer of this.restoreTimers.values()) clearTimeout(timer)
    this.restoreTimers.clear()
    this.restoreSince.clear()
    this.listeners.clear()
  }

  private get manager(): TaskRemote {
    return this.ctx.remote.pluginManager as unknown as TaskRemote
  }

  private safeRead(): string | null {
    if (this.storage === undefined) return null
    try { return this.storage.getItem(STORAGE_KEY) } catch { return null }
  }

  private expect(seed: Omit<Intent, 'since' | 'requestId' | 'removing'>): () => void {
    this.pruneIntents()
    // The official dialog allows one pending install/update at a time. If an
    // earlier request never produced an event, the next request supersedes it.
    for (let index = this.intents.length - 1; index >= 0; index--) {
      const candidate = this.intents[index]!
      if (candidate.kind === seed.kind && candidate.requestId === undefined) this.intents.splice(index, 1)
    }
    const intent: Intent = { ...seed, since: Date.now(), requestId: undefined, removing: false }
    this.intents.push(intent)
    let discarded = false
    return () => {
      if (discarded) return
      discarded = true
      this.removeIntent(intent)
    }
  }

  private pruneIntents(): void {
    const cutoff = Date.now() - INTENT_TTL_MS
    for (let index = this.intents.length - 1; index >= 0; index--) {
      if (this.intents[index]!.since < cutoff) this.intents.splice(index, 1)
    }
  }

  private removeIntent(intent: Intent): void {
    const index = this.intents.indexOf(intent)
    if (index !== -1) this.intents.splice(index, 1)
  }

  private intentFor(kind: TaskKind, requestId?: string): Intent | undefined {
    this.pruneIntents()
    if (requestId !== undefined) {
      const bound = this.intents.find(intent => intent.kind === kind && intent.requestId === requestId)
      if (bound !== undefined) return bound
    }
    return this.intents.find(intent => intent.kind === kind && intent.requestId === undefined)
  }

  private installState(progress: PluginInstallProgress): void {
    const id = progress.requestId as string
    const existing = this.tasks.find(task => task.id === id)
    if (existing !== undefined) {
      if (!isActiveTask(existing)) return
      const patch: PlazaTaskPatch = { updatedAt: Date.now() }
      if (progress.phase === 'installing') patch.phase = 'installing'
      if (progress.phase === 'cancelling') { patch.phase = 'cancelling'; patch.cancelRequested = true }
      if (progress.phase === 'applying') { patch.phase = 'applying'; patch.cancelRequested = false }
      if (progress.attempt !== undefined) patch.attempt = { index: progress.attempt.index, total: progress.attempt.total }
      this.patch(id, patch)
      return
    }
    const intent = this.intentFor('install')
    if (intent === undefined) return
    this.removeIntent(intent)
    const task: PlazaTask = {
      id, kind: 'install', name: intent.name, title: intent.title, from: undefined, to: intent.to,
      phase: progress.phase === 'installing' ? 'installing' : progress.phase,
      attempt: progress.attempt === undefined ? undefined : { index: progress.attempt.index, total: progress.attempt.total },
      application: undefined, restartRequired: false, message: undefined, cancelTooLate: false, cancelRequested: false,
      connectionLost: false, removed: false, restored: false, logs: '', logTruncated: false, updatedAt: Date.now(),
    }
    this.tasks = [task, ...this.tasks]
    this.publish()
    this.attach(task.id)
  }

  private updateState(progress: PluginUpdateProgress): void {
    const id = progress.requestId as string
    const existing = this.tasks.find(task => task.id === id)
    if (existing === undefined) {
      if (progress.step !== 'installing' && progress.step !== 'restoring') {
        const pending = this.intentFor('update', id)
        if (pending !== undefined) {
          pending.requestId = id
          if (progress.step === 'removing') pending.removing = true
        }
        return
      }
      const intent = this.intentFor('update', id)
      if (intent === undefined) return
      this.removeIntent(intent)
      const task: PlazaTask = {
        id, kind: 'update', name: intent.name, title: intent.title, from: intent.from, to: intent.to,
        phase: progress.step === 'restoring' ? 'restoring' : 'installing', attempt: undefined,
        application: undefined, restartRequired: false, message: undefined, cancelTooLate: false, cancelRequested: false,
        connectionLost: false, removed: progress.step === 'restoring' || intent.removing, restored: false,
        logs: '', logTruncated: false, updatedAt: Date.now(),
      }
      this.tasks = [task, ...this.tasks]
      this.publish()
      if (task.phase === 'installing') this.attach(id)
      else this.startRestore(id)
      return
    }
    if (progress.step === 'restoring' && existing.phase !== 'restoring') {
      this.stopWait(id)
      this.patch(id, { phase: 'restoring', removed: true, cancelRequested: false })
      this.startRestore(id)
    }
  }

  private log(chunk: PluginInstallLogChunk): void {
    if (chunk.requestId === undefined) return
    const id = chunk.requestId as string
    const task = this.tasks.find(item => item.id === id)
    if (task === undefined) return
    let logs = task.logs + chunk.text
    let logTruncated = task.logTruncated
    if (logs.length > LOG_LIMIT) { logs = logs.slice(-LOG_LIMIT); logTruncated = true }
    this.patch(id, { logs, logTruncated, updatedAt: Date.now() }, false)
  }

  private changed(): void {
    for (const task of [...this.tasks]) {
      if (task.kind === 'update' && task.phase === 'restoring') {
        this.clearRestoreTimer(task.id)
        void this.checkRestore(task.id)
      }
    }
  }

  private reconnected(): void {
    if (this.disposed) return
    for (const task of [...this.tasks]) {
      if (!isActiveTask(task)) continue
      if (task.connectionLost) this.patch(task.id, { connectionLost: false })
      this.reattach(task.id)
    }
  }

  private reattach(id: string): void {
    const task = this.tasks.find(item => item.id === id)
    if (task === undefined || this.disposed) return
    if (task.kind === 'update' && task.phase === 'restoring') { this.startRestore(id); return }
    if (!isActiveTask(task)) return
    this.attach(id)
  }

  private attach(id: string): void {
    const ticket = (this.tickets.get(id) ?? 0) + 1
    this.tickets.set(id, ticket)
    void this.manager.waitForInstall(id as PluginInstallRequestId).then(answer => {
      if (this.disposed || this.tickets.get(id) !== ticket) return
      if (!answer.ok) {
        this.patch(id, { connectionLost: true })
        return
      }
      const task = this.tasks.find(item => item.id === id)
      if (task === undefined) return
      this.settle(task, answer.value)
    }).catch(() => {
      if (!this.disposed && this.tickets.get(id) === ticket) this.patch(id, { connectionLost: true })
    })
  }

  private settle(task: PlazaTask, result: ChangeResult | null): void {
    const id = task.id
    if (result === null) {
      this.finish(id, { phase: 'unknown', connectionLost: false })
      return
    }
    const application = result.application
    if (application === 'failed' || application === 'cancelled') {
      const message = errorText(result.error)
      if (task.kind === 'update' && task.removed) {
        this.patch(id, {
          phase: 'restoring', application, message, attempt: undefined,
          restartRequired: false, connectionLost: false, cancelRequested: false,
        })
        this.startRestore(id)
        return
      }
      this.finish(id, {
        phase: application === 'cancelled' ? 'cancelled' : 'failed', application, message,
        restartRequired: false, connectionLost: false, cancelRequested: false,
      })
      return
    }
    this.finish(id, {
      phase: 'done', application, message: undefined,
      restartRequired: application === 'restart-required', connectionLost: false, cancelRequested: false,
      restored: task.restored, attempt: undefined,
    })
  }

  private finish(id: string, patch: PlazaTaskPatch): void {
    this.stopWait(id)
    this.clearRestoreTimer(id)
    this.restoreSince.delete(id)
    this.patch(id, { ...patch, updatedAt: Date.now() })
  }

  private stopWait(id: string): void {
    this.tickets.set(id, (this.tickets.get(id) ?? 0) + 1)
  }

  private clearRestoreTimer(id: string): void {
    const timer = this.restoreTimers.get(id)
    if (timer === undefined) return
    clearTimeout(timer)
    this.restoreTimers.delete(id)
  }

  private startRestore(id: string): void {
    if (!this.restoreSince.has(id)) this.restoreSince.set(id, Date.now())
    this.clearRestoreTimer(id)
    void this.checkRestore(id)
  }

  private async checkRestore(id: string): Promise<void> {
    if (this.disposed) return
    const task = this.tasks.find(item => item.id === id)
    if (task === undefined || task.phase !== 'restoring') return
    if (Date.now() - (this.restoreSince.get(id) ?? Date.now()) > RESTORE_TIMEOUT_MS) {
      this.finish(id, { phase: 'unknown', message: 'restore-unconfirmed', connectionLost: false, attempt: undefined })
      return
    }
    try {
      const answer = await this.manager.listBundles({ names: [task.name] })
      if (answer.ok) {
        const bundle = answer.value.find(item => item.name === task.name)
        if (bundle?.installed === true && bundle.version === task.from) {
          this.finish(id, { phase: 'failed', restored: true, connectionLost: false, attempt: undefined })
          return
        }
      }
    } catch {
      // The next retry reads the inventory again.
    }
    const current = this.tasks.find(item => item.id === id)
    if (current === undefined || current.phase !== 'restoring' || this.restoreTimers.has(id)) return
    const handle = setTimeout(() => {
      this.restoreTimers.delete(id)
      void this.checkRestore(id)
    }, RESTORE_RETRY_MS)
    this.restoreTimers.set(id, handle)
  }

  private patch(id: string, patch: PlazaTaskPatch, persist = true): void {
    let changed = false
    this.tasks = this.tasks.map(task => {
      if (task.id !== id) return task
      changed = true
      return { ...task, ...patch }
    })
    if (changed) this.publish(persist)
  }

  private publish(persist = true): void {
    this.snapshot = { tasks: this.tasks }
    if (persist) this.writeStored()
    for (const listener of [...this.listeners]) listener()
  }

  private writeStored(): void {
    if (this.storage === undefined) return
    try {
      const active = this.tasks.filter(isActiveTask).map(task => ({
        id: task.id, kind: task.kind, name: task.name, title: task.title, from: task.from, to: task.to,
        phase: task.phase, removed: task.removed,
      }))
      if (active.length === 0) this.storage.removeItem(STORAGE_KEY)
      else this.storage.setItem(STORAGE_KEY, JSON.stringify(active))
    } catch {
      // Session storage is only a recovery hint; the live Host task remains authoritative.
    }
  }
}
