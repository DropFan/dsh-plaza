import { parseReadmeRepository, type ReadmeOrigin, type ReadmeRepository } from '../shared/readme.js'
import type { MarketEntry } from './contracts.js'
import type { MarketVersion } from './install.js'

export type LinkResolver = (path: string) => string | undefined

interface LinkLocation {
  readonly repository: ReadmeRepository
  readonly ref: string
  readonly directory: string | undefined
}

function normalizeDirectory(directory: string | undefined): string | undefined {
  if (directory === undefined) return ''
  const value = directory.replace(/\\/gu, '/')
  if (value.startsWith('/') || value.includes('\0')) return undefined
  const parts: string[] = []
  for (const part of value.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (parts.length === 0) return undefined
      parts.pop()
    } else {
      parts.push(part)
    }
  }
  return parts.join('/')
}

function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/')
}

function locate(entry: MarketEntry, version: MarketVersion, origin: ReadmeOrigin): LinkLocation | undefined {
  if (origin === 'readme' && version.source.type === 'git') {
    const repository = parseReadmeRepository(version.source.url)
    if (repository !== undefined) {
      return { repository, ref: version.source.commit, directory: version.source.path }
    }
  }
  if (entry.repository === undefined) return undefined
  const repository = parseReadmeRepository(entry.repository.url)
  if (repository === undefined) return undefined
  return { repository, ref: 'HEAD', directory: entry.repository.directory }
}

/** 把 README 内的相对链接解析到其 GitHub/GitLab 仓库页面，无法确定时返回 undefined。 */
export function readmeLinkResolver(
  entry: MarketEntry,
  version: MarketVersion,
  origin: ReadmeOrigin,
): LinkResolver | undefined {
  const location = locate(entry, version, origin)
  if (location === undefined) return undefined
  const directory = normalizeDirectory(location.directory)
  if (directory === undefined) return undefined

  const project = location.repository.project.split('/').map(encodeURIComponent).join('/')
  const ref = encodeURIComponent(location.ref)
  const blobPath = location.repository.kind === 'github'
    ? `/${project}/blob/${ref}/`
    : `/${project}/-/blob/${ref}/`
  const blob = `${location.repository.origin}${blobPath}`
  const base = directory === '' ? blob : `${blob}${encodePath(directory)}/`
  const blobUrl = new URL(blob)
  const baseUrl = new URL(base)
  return (path) => {
    try {
      const target = path.startsWith('/') ? new URL(path.slice(1), blobUrl) : new URL(path, baseUrl)
      return target.pathname.startsWith(blobUrl.pathname) ? target.href : undefined
    } catch {
      return undefined
    }
  }
}
