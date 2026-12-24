import { describe, expect, it, vi } from 'vitest'
import type { BundleInfo, PluginEntryId, PluginInfo, PluginVersionList } from '@deepseek-ai/dsh-api-remotes/client'
import { buildAttention, readAttention } from '../src/client/attention.js'

const baseBundle: BundleInfo = {
  name: 'demo', official: false, availability: 'profile', enabled: true, installed: true, optional: false, removable: true,
  rows: [], overrides: [],
}

const entryId = (value: string) => value as PluginEntryId

const basePlugin: PluginInfo = {
  entryId: entryId('demo:plugin'), moduleName: 'demo-plugin', enabled: true, fiberPhase: 'active', patchId: 'demo',
}

const listed = (versions: string[]): PluginVersionList => ({
  status: 'listed', installed: '1.0.0', registry: null, attempts: [], omitted: 0,
  versions: versions.map(version => ({
    version, tags: [], prerelease: false, bundle: true,
    ...(version.endsWith('-incompatible') ? {
      incompatible: { name: 'demo', version, runtimeVersion: '0.0.1', requirements: {} },
    } : {}),
  })),
})

describe('buildAttention', () => {
  it('groups failures, updates, disabled bundles and restricted state without duplicates from rows', () => {
    const bundle: BundleInfo = {
      ...baseBundle, enabled: false, update: 'registry', overrides: ['some-override'], readOnlyReason: 'management-required',
      error: { code: 'operation-error', diagnostic: 'boom' },
      rows: [{ rowId: 'row-1', moduleName: 'demo-plugin', entryId: entryId('demo:plugin') }],
    }
    const plugin: PluginInfo = { ...basePlugin, diagnostic: 'row failed', fiberPhase: 'failed' }
    const report = buildAttention([bundle], [plugin], new Map([['demo', '2.0.0']]))

    expect(report.counts).toEqual({ failure: 1, update: 1, disabled: 1, restricted: 1 })
    expect(report.partial).toBe(false)
    expect(report.items.find(item => item.kind === 'failure')).toMatchObject({
      name: 'demo', openable: true, message: 'operation-error: boom · row failed',
    })
    expect(report.items.find(item => item.kind === 'update')).toMatchObject({ version: '2.0.0' })
    expect(report.items.find(item => item.kind === 'restricted')).toMatchObject({
      readOnlyReason: 'management-required', overrides: 1,
    })
  })

  it('marks missing bundles and reports failures of entries that openPackage cannot address', () => {
    const missing: BundleInfo = { ...baseBundle, name: 'missing', availability: 'missing' }
    const orphan: PluginInfo = {
      entryId: entryId('builtin:row'), moduleName: 'builtin-module', enabled: false, fiberPhase: 'failed',
      diagnostic: 'built-in failed', readOnlyReason: 'unaddressable',
    }
    const report = buildAttention([missing], [orphan])
    expect(report.items.map(item => `${item.kind}:${item.name}:${item.openable}`)).toEqual([
      'failure:builtin-module:false', 'failure:missing:true', 'restricted:builtin-module:false',
    ])
    expect(report.items.find(item => item.name === 'missing')).toMatchObject({ missing: true })
    expect(report.counts).toEqual({ failure: 2, update: 0, disabled: 0, restricted: 1 })
  })
})

describe('readAttention', () => {
  it('selects the newest compatible bundle version and only checks registry-updatable installed bundles', async () => {
    const bundles = [
      { ...baseBundle, name: 'updatable', update: 'registry' },
      { ...baseBundle, name: 'git-update', update: 'git' },
      { ...baseBundle, name: 'not-installed', installed: false, update: 'registry' },
    ]
    const manager = {
      listBundles: vi.fn().mockResolvedValue({ ok: true, value: bundles }),
      listPlugins: vi.fn().mockResolvedValue({ ok: true, value: [] }),
      listVersions: vi.fn().mockResolvedValue({
        ok: true, value: listed(['2.0.0-incompatible', '2.0.0']),
      }),
    }
    const report = await readAttention(manager as never)
    expect(manager.listVersions).toHaveBeenCalledTimes(1)
    expect(manager.listVersions).toHaveBeenCalledWith('updatable')
    expect(report?.partial).toBe(false)
    expect(report?.items).toEqual([expect.objectContaining({ kind: 'update', name: 'updatable', version: '2.0.0' })])
  })

  it('matches the official update candidate rules by skipping prerelease and deprecated versions', async () => {
    const versionList: PluginVersionList = {
      status: 'listed', installed: '1.0.0', registry: null, attempts: [], omitted: 0,
      versions: [
        { version: '2.0.0-rc.1', tags: ['next'], prerelease: true, bundle: true },
        { version: '1.9.0', tags: [], prerelease: false, bundle: true, deprecated: 'broken' },
        { version: '1.8.0', tags: ['latest'], prerelease: false, bundle: true },
      ],
    }
    const manager = {
      listBundles: vi.fn().mockResolvedValue({
        ok: true, value: [{ ...baseBundle, name: 'updatable', update: 'registry' }],
      }),
      listPlugins: vi.fn().mockResolvedValue({ ok: true, value: [] }),
      listVersions: vi.fn().mockResolvedValue({ ok: true, value: versionList }),
    }

    const report = await readAttention(manager as never)
    expect(report?.items).toEqual([
      expect.objectContaining({ kind: 'update', name: 'updatable', version: '1.8.0' }),
    ])
  })

  it('keeps other findings when part of the version checks fail or return no usable version', async () => {
    const manager = {
      listBundles: vi.fn().mockResolvedValue({
        ok: true, value: [
          { ...baseBundle, name: 'refused', update: 'registry' },
          { ...baseBundle, name: 'broken', availability: 'missing', update: 'registry' },
        ],
      }),
      listPlugins: vi.fn().mockResolvedValue({ ok: true, value: [] }),
      listVersions: vi.fn().mockImplementation(async (name: string) => name === 'refused'
        ? { ok: true, value: { status: 'refused', problem: 'network', reason: 'offline', attempts: [] } }
        : { ok: true, value: listed(['2.0.0']) }),
    }
    const report = await readAttention(manager as never)
    expect(report?.partial).toBe(true)
    expect(report?.items).toEqual([
      expect.objectContaining({ kind: 'failure', name: 'broken', missing: true }),
      expect.objectContaining({ kind: 'update', name: 'broken', version: '2.0.0' }),
    ])
  })

  it('returns null when the Host inventory is unavailable', async () => {
    const manager = {
      listBundles: vi.fn().mockResolvedValue({ ok: false, error: 'offline' }),
      listPlugins: vi.fn().mockResolvedValue({ ok: true, value: [] }),
      listVersions: vi.fn(),
    }
    await expect(readAttention(manager as never)).resolves.toBeNull()
  })
})
