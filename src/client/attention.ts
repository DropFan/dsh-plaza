import type { LocalizedText } from '@deepseek-ai/dsh-package-manifest'
import type { BundleInfo, PluginInfo, PluginVersionList } from '@deepseek-ai/dsh-api-remotes/client'
import type { RemoteResult } from './contracts.js'

export const ATTENTION_KINDS = ['failure', 'update', 'disabled', 'restricted'] as const
export type AttentionKind = typeof ATTENTION_KINDS[number]

export type AttentionCounts = Readonly<Record<AttentionKind, number>>

export interface AttentionItem {
  readonly id: string
  readonly kind: AttentionKind
  readonly name: string
  readonly title?: LocalizedText | undefined
  /** True when the official Installed page can open this package. */
  readonly openable: boolean
  readonly message?: string
  readonly missing?: boolean
  readonly version?: string
  readonly readOnlyReason?: string
  readonly overrides?: number
}

export interface AttentionReport {
  readonly items: readonly AttentionItem[]
  readonly counts: AttentionCounts
  readonly partial: boolean
}

export interface AttentionRemote {
  readonly listBundles: (options: {}) => Promise<RemoteResult<BundleInfo[]>>
  readonly listPlugins: () => Promise<RemoteResult<PluginInfo[]>>
  readonly listVersions: (name: string) => Promise<RemoteResult<PluginVersionList>>
}

function emptyCounts(): Record<AttentionKind, number> {
  return { failure: 0, update: 0, disabled: 0, restricted: 0 }
}

function errorMessage(error: BundleInfo['error']): string | undefined {
  if (error === undefined) return undefined
  return error.diagnostic ? `${error.code}: ${error.diagnostic}` : error.code
}

function readOnlyReasonFor(bundle: BundleInfo, rows: readonly PluginInfo[]): string | undefined {
  return bundle.readOnlyReason ?? rows.find(row => row.readOnlyReason !== undefined)?.readOnlyReason
}

/**
 * Builds the read-only health list from the official Host inventory. Marketplace
 * metadata does not participate: an installed bundle may have no market entry.
 */
export function buildAttention(
  bundles: readonly BundleInfo[],
  plugins: readonly PluginInfo[],
  updates: ReadonlyMap<string, string> = new Map(),
): AttentionReport {
  const items: AttentionItem[] = []
  const rowsByEntry = new Map(plugins.map(plugin => [plugin.entryId as string, plugin]))
  const mappedEntries = new Set<string>()

  for (const bundle of bundles) {
    const rows: PluginInfo[] = []
    for (const row of bundle.rows) {
      if (row.entryId === undefined) continue
      const plugin = rowsByEntry.get(row.entryId as string)
      if (plugin !== undefined) { rows.push(plugin); mappedEntries.add(plugin.entryId as string) }
    }

    const failedRows = rows.filter(row => row.diagnostic !== undefined || row.fiberPhase === 'failed')
    const messages = [
      errorMessage(bundle.error),
      ...failedRows.map(row => row.diagnostic).filter((message): message is string => message !== undefined),
    ].filter((message): message is string => message !== undefined && message !== '')
    const missing = bundle.availability === 'missing'
    if (bundle.error !== undefined || missing || failedRows.length > 0) {
      items.push({
        id: `bundle:${bundle.name}:failure`, kind: 'failure', name: bundle.name, title: bundle.meta?.title, openable: true,
        ...(missing ? { missing: true } : {}),
        ...(messages.length > 0 ? { message: messages.join(' · ') } : {}),
      })
    }

    const newer = updates.get(bundle.name)
    if (newer !== undefined) {
      items.push({
        id: `bundle:${bundle.name}:update`, kind: 'update', name: bundle.name, title: bundle.meta?.title, openable: true, version: newer,
      })
    }

    if (bundle.installed && !bundle.enabled) {
      items.push({ id: `bundle:${bundle.name}:disabled`, kind: 'disabled', name: bundle.name, title: bundle.meta?.title, openable: true })
    }

    const readOnlyReason = readOnlyReasonFor(bundle, rows)
    const overrides = bundle.overrides.length > 0 ? bundle.overrides.length : undefined
    if (readOnlyReason !== undefined || overrides !== undefined) {
      items.push({
        id: `bundle:${bundle.name}:restricted`, kind: 'restricted', name: bundle.name, title: bundle.meta?.title, openable: true,
        ...(readOnlyReason !== undefined ? { readOnlyReason } : {}),
        ...(overrides !== undefined ? { overrides } : {}),
      })
    }
  }

  // Some Loader entries are not owned by a bundle (for example a built-in
  // plugin row). Surface their failures too, but do not route them to
  // openPackage, which only addresses bundles.
  for (const plugin of plugins) {
    if (mappedEntries.has(plugin.entryId as string)) continue
    if (plugin.diagnostic !== undefined || plugin.fiberPhase === 'failed') {
      items.push({
        id: `plugin:${plugin.entryId}:failure`, kind: 'failure', name: plugin.moduleName, title: plugin.meta?.title, openable: false,
        ...(plugin.diagnostic !== undefined && plugin.diagnostic !== '' ? { message: plugin.diagnostic } : {}),
      })
    }
    if (plugin.readOnlyReason !== undefined) {
      items.push({
        id: `plugin:${plugin.entryId}:restricted`, kind: 'restricted', name: plugin.moduleName, title: plugin.meta?.title, openable: false,
        readOnlyReason: plugin.readOnlyReason,
      })
    }
  }

  const order = new Map(ATTENTION_KINDS.map((kind, index) => [kind, index]))
  items.sort((left, right) => order.get(left.kind)! - order.get(right.kind)! || left.name.localeCompare(right.name))
  const counts = emptyCounts()
  for (const item of items) counts[item.kind]++
  return { items, counts, partial: false }
}

function nextVersion(list: PluginVersionList): string | undefined {
  if (list.status !== 'listed') return undefined
  return list.versions.find(version =>
    version.bundle && version.incompatible === undefined && version.deprecated === undefined && !version.prerelease,
  )?.version
}

export async function readAttention(manager: AttentionRemote): Promise<AttentionReport | null> {
  try {
    const [bundlesAnswer, pluginsAnswer] = await Promise.all([manager.listBundles({}), manager.listPlugins()])
    if (!bundlesAnswer.ok || !pluginsAnswer.ok) return null

    let partial = false
    const versions = await Promise.all(bundlesAnswer.value
      .filter(bundle => bundle.installed && bundle.update === 'registry')
      .map(async bundle => {
        try {
          const answer = await manager.listVersions(bundle.name)
          if (!answer.ok || answer.value.status !== 'listed') { partial = true; return null }
          const version = nextVersion(answer.value)
          return version === undefined ? null : [bundle.name, version] as const
        } catch {
          partial = true
          return null
        }
      }))
    const updates = new Map(versions.filter((entry): entry is readonly [string, string] => entry !== null))

    const report = buildAttention(bundlesAnswer.value, pluginsAnswer.value, updates)
    return { ...report, partial }
  } catch {
    return null
  }
}
