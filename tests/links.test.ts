import { describe, expect, it } from 'vitest'
import { readmeLinkResolver } from '../src/client/links.js'
import type { MarketVersion } from '../src/client/install.js'
import type { MarketEntry } from '../src/client/contracts.js'

function entry(repository: MarketEntry['repository']): MarketEntry {
  return { repository } as unknown as MarketEntry
}

function gitVersion(source: { url: string; commit: string; path?: string }): MarketVersion {
  return { source: { type: 'git', ...source } } as unknown as MarketVersion
}

const npmVersion = { source: { type: 'npm' } } as unknown as MarketVersion

describe('README link resolver', () => {
  it('resolves git package links against the pinned commit and source directory', () => {
    const target = entry({ url: 'https://github.com/acme/plaza', directory: 'packages/other' })
    const version = gitVersion({
      url: 'git+https://github.com/acme/plaza.git',
      commit: 'abc123',
      path: 'packages/plugin',
    })
    const resolve = readmeLinkResolver(target, version, 'readme')

    expect(resolve).toBeTypeOf('function')
    expect(resolve?.('docs/guide.md')).toBe('https://github.com/acme/plaza/blob/abc123/packages/plugin/docs/guide.md')
    expect(resolve?.('/docs/root.md')).toBe('https://github.com/acme/plaza/blob/abc123/docs/root.md')
    expect(resolve?.('docs/guide.md?plain=1#usage')).toBe('https://github.com/acme/plaza/blob/abc123/packages/plugin/docs/guide.md?plain=1#usage')
    expect(resolve?.('../../README.md')).toBe('https://github.com/acme/plaza/blob/abc123/README.md')
    expect(resolve?.('../../../outside.md')).toBeUndefined()
  })

  it('uses repository HEAD and directory for repository READMEs and npm packages', () => {
    const target = entry({ url: 'https://github.com/acme/plaza.git', directory: 'docs/readme' })
    const version = gitVersion({
      url: 'https://github.com/acme/plaza.git',
      commit: 'abc123',
      path: 'packages/plugin',
    })
    const repositoryResolve = readmeLinkResolver(target, version, 'repository')
    expect(repositoryResolve?.('guide.md')).toBe('https://github.com/acme/plaza/blob/HEAD/docs/readme/guide.md')
    expect(repositoryResolve?.('/guide.md')).toBe('https://github.com/acme/plaza/blob/HEAD/guide.md')

    const npmResolve = readmeLinkResolver(target, npmVersion, 'readme')
    expect(npmResolve?.('guide.md')).toBe('https://github.com/acme/plaza/blob/HEAD/docs/readme/guide.md')
  })

  it('builds encoded GitLab blob URLs for nested groups', () => {
    const target = entry({ url: 'https://gitlab.com/group/sub/plaza/-/tree/main', directory: 'docs' })
    const resolve = readmeLinkResolver(target, npmVersion, 'readme')

    expect(resolve?.('My Guide.md')).toBe('https://gitlab.com/group/sub/plaza/-/blob/HEAD/docs/My%20Guide.md')
  })

  it('returns no resolver for unsupported repositories or unsafe directories', () => {
    const version = npmVersion
    expect(readmeLinkResolver(entry(undefined), version, 'readme')).toBeUndefined()
    expect(readmeLinkResolver(entry({ url: 'https://example.test/acme/plaza' }), version, 'readme')).toBeUndefined()
    expect(readmeLinkResolver(entry({ url: 'https://github.com/acme/plaza', directory: '../escape' }), version, 'readme')).toBeUndefined()
  })

  it('keeps resolved links inside the same repository blob', () => {
    const target = entry({ url: 'https://github.com/acme/plaza' })
    const resolve = readmeLinkResolver(target, npmVersion, 'readme')

    expect(resolve?.('https://example.test/guide.md')).toBeUndefined()
    expect(resolve?.('//example.test/guide.md')).toBeUndefined()
  })
})
