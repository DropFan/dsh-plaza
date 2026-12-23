import { randomUUID } from 'node:crypto'
import { posix } from 'node:path'
import type { MarketListingEntry } from '@deepseek-ai/dsh-plugin-market'
import {
  detectReadmeLanguage,
  explicitReadmeLanguage,
  isBaseReadme,
  parseReadmeRepository,
  type ReadmeLanguage,
  type ReadmeOrigin,
  type ReadmeRepository,
  type ReadmeVariant,
  type ReadmeVariantsResponse,
} from './shared/readme'

/** 与官方详情接口同样的只允许 README 与常见 README 变体。 */
const BASE_README_NAMES = ['README.md', 'readme.md', 'Readme.md', 'README.markdown', 'README']
const COMMON_VARIANT_LANGUAGES = [
  'zh-CN', 'zh-TW', 'zh-Hans', 'zh-Hant', 'en-US', 'en-GB', 'ja', 'ko', 'es', 'fr', 'de', 'it', 'pt',
  'pt-BR', 'ru', 'uk', 'pl', 'nl', 'tr', 'vi', 'id', 'th', 'hi', 'ar', 'he', 'cs', 'da', 'fi', 'no',
  'sv', 'ro', 'bg', 'el', 'sk', 'hr', 'sr', 'ms', 'fa',
]
const VARIANT_README_NAMES = [
  'README.zh-CN.md',
  'README.zh-cn.md',
  'README.zh-CN.markdown',
  'README.zh-Hans.md',
  'README.zh_CN.md',
  'README.zh.md',
  'README_ZH.md',
  'README.zh.markdown',
  'README.zh-Hant.md',
  'README.zh-TW.md',
  'README_CN.md',
  'README.cn.md',
  'README.chinese.md',
  'README.中文.md',
  'README.en-US.md',
  'README.en-us.md',
  'README.en-US.markdown',
  'README.en_GB.md',
  'README.en.md',
  'README_EN.md',
  'README.en.markdown',
  'README_English.md',
  'README.english.md',
  ...COMMON_VARIANT_LANGUAGES.flatMap((tag) => [
    `README.${tag}.md`,
    `README_${tag.replace(/-/gu, '_').toUpperCase()}.md`,
  ]),
]
const VARIANT_README_SET = new Set(VARIANT_README_NAMES)
const PUBLIC_REGISTRIES = new Set(['registry.npmjs.org', 'registry.npmmirror.com'])
const IMAGE_TYPES = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.avif', 'image/avif'],
  ['.svg', 'image/svg+xml'],
])
const MAX_README_BYTES = 1024 * 1024
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const MAX_JSON_BYTES = 4 * 1024 * 1024
const FETCH_TIMEOUT_MS = 6000
const DISCOVERY_TIMEOUT_MS = 10000
const MAX_REDIRECTS = 3
const VARIANTS_TTL_MS = 5 * 60 * 1000
const EMPTY_TTL_MS = 30 * 1000
const DOCUMENT_TTL_MS = 10 * 60 * 1000
const README_HEADERS = { 'User-Agent': 'dsh-plaza' }
const GITHUB_API_HEADERS = { Accept: 'application/vnd.github+json', 'User-Agent': 'dsh-plaza' }

type FetchBytes = (
  url: string,
  maxBytes: number,
  signal: AbortSignal,
  headers?: Record<string, string>,
) => Promise<Uint8Array | undefined>

interface ReadmeProvider {
  readonly dir: string
  list(signal: AbortSignal): Promise<string[] | undefined>
  read(path: string, maxBytes: number, signal: AbortSignal): Promise<Uint8Array | undefined>
}

interface ReadmeLocation {
  origin: ReadmeOrigin
  provider: ReadmeProvider
}

interface FoundReadme {
  language: ReadmeLanguage
  origin: ReadmeOrigin
  path: string
  markdown: string
  provider: ReadmeProvider
}

interface CachedVariants {
  variants: ReadmeVariant[]
  expiresAt: number
}

interface DocumentEntry {
  provider: ReadmeProvider
  path: string
  usedAt: number
}

export interface MarketReader {
  entry(index: string, name: string): Promise<MarketListingEntry | undefined>
}

export interface HostFetchRoute {
  path: string
  methods: string[]
  requestBody: 'buffered'
  fetch: (request: Request) => Promise<Response> | Response
}

export interface PlazaHostContext {
  readonly pluginMarket: MarketReader
  readonly connection: { readonly fetch: { register(route: HostFetchRoute): () => void } }
  effect(callback: () => (() => void) | void, label?: string): void
}

export const README_PATH = '/api/plaza/readme'
export const README_FILE_PATH = '/api/plaza/readme-file'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function normalizeDirectory(directory: string | undefined): string | undefined {
  if (directory === undefined) return ''
  if (directory.includes('\0')) return undefined
  const normalized = posix.normalize(directory.replace(/\\/gu, '/')).replace(/\/+$/u, '')
  if (normalized === '.' || normalized === '') return ''
  if (normalized === '..' || normalized.startsWith('../') || posix.isAbsolute(normalized)) return undefined
  return normalized
}

function joinPath(dir: string, name: string): string {
  return dir === '' ? name : `${dir}/${name}`
}

function encodePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/')
}

function normalizeListedPath(value: string): string | undefined {
  if (value.includes('\0')) return undefined
  const path = posix.normalize(value.replace(/\\/gu, '/').replace(/^\/+/u, '').replace(/\/+$/u, ''))
  if (path === '' || path === '.' || path === '..' || path.startsWith('../') || posix.isAbsolute(path)) return undefined
  return path
}

function directChild(path: string, dir: string): boolean {
  if (dir === '') return !path.includes('/')
  return path.startsWith(`${dir}/`) && !path.slice(dir.length + 1).includes('/')
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function baseRank(path: string): number {
  const rank = BASE_README_NAMES.indexOf(baseName(path))
  return rank === -1 ? BASE_README_NAMES.length : rank
}

function variantRank(path: string): number {
  const rank = VARIANT_README_NAMES.indexOf(baseName(path))
  return rank === -1 ? VARIANT_README_SET.size : rank
}

/** 从一份文件列表里按官方优先级选出一个基础 README。 */
export function chooseBaseReadme(files: readonly string[]): string | undefined {
  return files
    .filter((file) => isBaseReadme(file))
    .sort((left, right) => baseRank(left) - baseRank(right) || left.localeCompare(right))[0]
}

function markdownOf(bytes: Uint8Array): string {
  return new TextDecoder()
    .decode(bytes)
    .replace(/^\uFEFF/u, '')
    .replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/u, '')
}

async function discard(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    // The body may already be consumed or cancelled.
  }
}

/** 读取有上限的 GET 响应，只跟随同源重定向；失败与非 2xx 均返回 undefined。 */
export async function fetchLimited(
  url: string,
  maxBytes: number,
  signal: AbortSignal,
  headers: Record<string, string> = {},
): Promise<Uint8Array | undefined> {
  let initial: URL
  try {
    initial = new URL(url)
  } catch {
    return undefined
  }
  let target = initial
  const combined = AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)])
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let response: Response
    try {
      response = await fetch(target, { signal: combined, redirect: 'manual', headers })
    } catch {
      return undefined
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      await discard(response)
      if (location === null) return undefined
      let next: URL
      try {
        next = new URL(location, target)
      } catch {
        return undefined
      }
      if (next.origin !== initial.origin || (next.protocol !== 'https:' && next.protocol !== 'http:')) return undefined
      target = next
      continue
    }
    if (!response.ok) {
      await discard(response)
      return undefined
    }
    const declared = Number(response.headers.get('content-length') ?? '')
    if (Number.isFinite(declared) && declared > maxBytes) {
      await discard(response)
      return undefined
    }
    const reader = response.body?.getReader()
    if (reader === undefined) return new Uint8Array()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      while (true) {
        const part = await reader.read()
        if (part.done) break
        total += part.value.byteLength
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined)
          return undefined
        }
        chunks.push(part.value)
      }
    } catch {
      await reader.cancel().catch(() => undefined)
      return undefined
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    return bytes
  }
  return undefined
}

async function fetchJson(
  fetchBytes: FetchBytes,
  url: string,
  signal: AbortSignal,
  headers: Record<string, string> = {},
): Promise<unknown> {
  const bytes = await fetchBytes(url, MAX_JSON_BYTES, signal, headers)
  if (bytes === undefined) return undefined
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown
  } catch {
    return undefined
  }
}

function npmListing(data: unknown, field: 'name' | 'path'): string[] | undefined {
  if (!isRecord(data) || !Array.isArray(data.files)) return undefined
  const files: string[] = []
  for (const file of data.files) {
    if (!isRecord(file) || typeof file[field] !== 'string') continue
    files.push(file[field])
  }
  return files
}

function npmProvider(
  fetchBytes: FetchBytes,
  name: string,
  version: string,
  dir: string,
): ReadmeProvider {
  const packageAtVersion = `${name}@${version}`
  const read = async (path: string, maxBytes: number, signal: AbortSignal): Promise<Uint8Array | undefined> => {
    for (const url of [
      `https://cdn.jsdelivr.net/npm/${packageAtVersion}/${encodePath(path)}`,
      `https://unpkg.com/${packageAtVersion}/${encodePath(path)}`,
      `https://registry.npmmirror.com/${name}/${version}/files/${encodePath(path)}`,
    ]) {
      const bytes = await fetchBytes(url, maxBytes, signal, README_HEADERS)
      if (bytes !== undefined) return bytes
    }
    return undefined
  }
  return {
    dir,
    async list(signal) {
      const flat = await fetchJson(
        fetchBytes,
        `https://data.jsdelivr.com/v1/packages/npm/${packageAtVersion}?structure=flat`,
        signal,
      )
      let names = npmListing(flat, 'name')
      if (names === undefined) {
        const meta = await fetchJson(fetchBytes, `https://unpkg.com/${packageAtVersion}/?meta`, signal)
        names = npmListing(meta, 'path')
      }
      if (names === undefined) return undefined
      return [...new Set(names)]
        .map(normalizeListedPath)
        .filter((path): path is string => path !== undefined && directChild(path, dir))
    },
    read,
  }
}

export const parseGitRepository = parseReadmeRepository

function gitProvider(
  fetchBytes: FetchBytes,
  repository: ReadmeRepository,
  ref: string | undefined,
  dir: string,
): ReadmeProvider {
  const { kind, origin, project } = repository
  const list = async (signal: AbortSignal): Promise<string[] | undefined> => {
    if (kind === 'github') {
      const refQuery = ref === undefined ? '' : `?ref=${encodeURIComponent(ref)}`
      const path = dir === '' ? '' : `/${encodePath(dir)}`
      const data = await fetchJson(
        fetchBytes,
        `https://api.github.com/repos/${project}/contents${path}${refQuery}`,
        signal,
        GITHUB_API_HEADERS,
      )
      if (!Array.isArray(data)) return undefined
      const files: string[] = []
      for (const file of data) {
        if (!isRecord(file) || file.type !== 'file' || typeof file.path !== 'string') continue
        files.push(file.path)
      }
      return files
    }
    const query = new URLSearchParams({ per_page: '100' })
    if (dir !== '') query.set('path', dir)
    if (ref !== undefined) query.set('ref', ref)
    const data = await fetchJson(
      fetchBytes,
      `${origin}/api/v4/projects/${encodeURIComponent(project)}/repository/tree?${query.toString()}`,
      signal,
    )
    if (!Array.isArray(data)) return undefined
    const files: string[] = []
    for (const file of data) {
      if (!isRecord(file) || file.type !== 'blob' || typeof file.path !== 'string') continue
      files.push(file.path)
    }
    return files
  }
  const read = async (path: string, maxBytes: number, signal: AbortSignal): Promise<Uint8Array | undefined> => {
    if (kind === 'github') {
      const refName = encodeURIComponent(ref ?? 'HEAD')
      return fetchBytes(
        `https://raw.githubusercontent.com/${project}/${refName}/${encodePath(path)}`,
        maxBytes,
        signal,
        README_HEADERS,
      )
    }
    const refQuery = ref === undefined ? '' : `?ref=${encodeURIComponent(ref)}`
    return fetchBytes(
      `${origin}/api/v4/projects/${encodeURIComponent(project)}/repository/files/${encodeURIComponent(path)}/raw${refQuery}`,
      maxBytes,
      signal,
      README_HEADERS,
    )
  }
  return { dir, list, read }
}

/**
 * 解决 README 图片相对路径：相对于文档所在目录；以 `/` 开头时相对于包或仓库根目录。
 * 与官方 `detailImage` 的规则一致。
 */
export function detailImagePath(
  document: string,
  authored: string,
): { path: string; mediaType: string } | undefined {
  let decoded: string
  try {
    decoded = decodeURIComponent(authored.replace(/[?#].*$/su, ''))
  } catch {
    return undefined
  }
  if (decoded.includes('\\') || decoded.includes('\0')) return undefined
  const path = posix.normalize(
    decoded.startsWith('/') ? decoded.slice(1) : posix.join(posix.dirname(document), decoded),
  )
  if (path === '.' || path === '..' || path.startsWith('../') || posix.isAbsolute(path)) return undefined
  const mediaType = IMAGE_TYPES.get(posix.extname(path).toLowerCase())
  return mediaType === undefined ? undefined : { path, mediaType }
}

function imageHeaders(mediaType: string, cacheControl: string): HeadersInit {
  return {
    'Content-Type': mediaType,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
  }
}

function notFoundResponse(): Response {
  return new Response('not found', { status: 404, headers: imageHeaders('text/plain; charset=utf-8', 'no-store') })
}

function jsonResponse(value: ReadmeVariantsResponse): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

function publicRegistry(registry: string | undefined): boolean {
  if (registry === undefined) return true
  try {
    return PUBLIC_REGISTRIES.has(new URL(registry).hostname)
  } catch {
    return false
  }
}

/** 负责验证详情请求、发现多语言 README 并保存图片文档的短期映射。 */
export class ReadmeService {
  private readonly fetchBytes: FetchBytes
  private readonly now: () => number
  private readonly cache = new Map<string, CachedVariants>()
  private readonly pending = new Map<string, Promise<ReadmeVariant[]>>()
  private readonly documents = new Map<string, DocumentEntry>()

  constructor(
    private readonly market: MarketReader,
    options: { fetchBytes?: FetchBytes; now?: () => number } = {},
  ) {
    this.fetchBytes = options.fetchBytes ?? fetchLimited
    this.now = options.now ?? (() => Date.now())
  }

  /** GET /api/plaza/readme：只有找到至少两种语言才返回变体。 */
  async handleVariants(request: Request): Promise<Response> {
    const params = new URL(request.url).searchParams
    const index = params.get('index') ?? ''
    const name = params.get('name') ?? ''
    const version = params.get('version') ?? ''
    const origin = params.get('origin')
    let variants: ReadmeVariant[] = []
    if (
      index !== '' &&
      name !== '' &&
      version !== '' &&
      (origin === 'readme' || origin === 'repository' || origin === 'locale')
    ) {
      try {
        variants = await this.variantsFor(index, name, version, origin, request.signal)
      } catch {
        variants = []
      }
    }
    return jsonResponse({ variants })
  }

  /** GET /api/plaza/readme-file?document=&path=：返回 README 中引用的一张图片。 */
  async handleImage(request: Request): Promise<Response> {
    const params = new URL(request.url).searchParams
    const id = params.get('document')
    const authored = params.get('path')
    if (id === null || authored === null) return notFoundResponse()
    const entry = this.useDocument(id)
    if (entry === undefined) return notFoundResponse()
    const image = detailImagePath(entry.path, authored)
    if (image === undefined) return notFoundResponse()
    try {
      const bytes = await entry.provider.read(image.path, MAX_IMAGE_BYTES, request.signal)
      if (bytes === undefined) return notFoundResponse()
      return new Response(new Uint8Array(bytes), {
        status: 200,
        headers: imageHeaders(image.mediaType, 'private, max-age=300'),
      })
    } catch {
      return notFoundResponse()
    }
  }

  private async variantsFor(
    index: string,
    name: string,
    version: string,
    origin: ReadmeOrigin | 'locale',
    signal: AbortSignal,
  ): Promise<ReadmeVariant[]> {
    // locale 详情来自发布包内的 meta.detail 文档，README 探测与 readme 来源走同一组位置。
    const packageOrigin: ReadmeOrigin = origin === 'locale' ? 'readme' : origin
    const key = `${index}\0${name}\0${version}\0${packageOrigin}`
    const now = this.now()
    const cached = this.cache.get(key)
    if (cached !== undefined && cached.expiresAt > now) {
      this.touchDocuments(cached.variants)
      return cached.variants
    }
    const existing = this.pending.get(key)
    if (existing !== undefined) return existing
    const work = this.discover(index, name, version, packageOrigin, signal)
      .then((variants) => {
        this.cache.set(key, {
          variants,
          expiresAt: this.now() + (variants.length >= 2 ? VARIANTS_TTL_MS : EMPTY_TTL_MS),
        })
        this.pruneCache()
        return variants
      })
      .catch(() => [])
      .finally(() => {
        this.pending.delete(key)
      })
    this.pending.set(key, work)
    return work
  }

  private async discover(
    index: string,
    name: string,
    version: string,
    origin: ReadmeOrigin,
    signal: AbortSignal,
  ): Promise<ReadmeVariant[]> {
    const entry = await this.market.entry(index, name)
    if (entry === undefined) return []
    const listed = entry.versions.find((candidate) => candidate.version === version)
    if (listed === undefined) return []
    const locations = this.locationsFor(entry, listed, origin)
    if (locations.length === 0) return []
    const found = new Map<ReadmeLanguage, FoundReadme>()
    const discovery = AbortSignal.any([signal, AbortSignal.timeout(DISCOVERY_TIMEOUT_MS)])
    for (const location of locations) {
      if (discovery.aborted) break
      await this.readLocation(location, found, discovery)
    }
    if (found.size < 2) return []
    const variants: ReadmeVariant[] = []
    for (const readme of found.values()) {
      variants.push({
        language: readme.language,
        origin: readme.origin,
        path: readme.path,
        markdown: readme.markdown,
        document: this.addDocument(readme.provider, readme.path),
      })
    }
    return variants
  }

  private locationsFor(
    entry: MarketListingEntry,
    listed: MarketListingEntry['versions'][number],
    origin: ReadmeOrigin,
  ): ReadmeLocation[] {
    const locations: ReadmeLocation[] = []
    let packageRepository: string | undefined
    if (origin === 'readme') {
      const source = listed.source
      if (source.type === 'npm') {
        if (publicRegistry(source.registry)) {
          const dir = ''
          locations.push({
            origin: 'readme',
            provider: npmProvider(this.fetchBytes, entry.name, listed.version, dir),
          })
        }
      } else if (source.type === 'git') {
        const repository = parseGitRepository(source.url)
        const dir = normalizeDirectory(source.path)
        if (repository !== undefined && dir !== undefined) {
          locations.push({
            origin: 'readme',
            provider: gitProvider(this.fetchBytes, repository, source.commit, dir),
          })
          packageRepository = `${repository.origin}\0${repository.project}\0${dir}`
        }
      }
    }
    const repositoryUrl = entry.repository?.url
    if (repositoryUrl !== undefined) {
      const repository = parseGitRepository(repositoryUrl)
      const dir = normalizeDirectory(entry.repository?.directory)
      if (repository !== undefined && dir !== undefined) {
        const key = `${repository.origin}\0${repository.project}\0${dir}`
        if (key !== packageRepository) {
          locations.push({
            origin: 'repository',
            provider: gitProvider(this.fetchBytes, repository, undefined, dir),
          })
        }
      }
    }
    return locations
  }

  private async readLocation(
    location: ReadmeLocation,
    found: Map<ReadmeLanguage, FoundReadme>,
    signal: AbortSignal,
  ): Promise<void> {
    const { origin, provider } = location
    const listed = await provider.list(signal)
    if (signal.aborted) return
    const paths: string[] =
      listed === undefined
        ? [...BASE_README_NAMES, ...VARIANT_README_NAMES].map((name) => joinPath(provider.dir, name))
        : listed
    const base = chooseBaseReadme(paths)
    if (base !== undefined) {
      const bytes = await provider.read(base, MAX_README_BYTES, signal)
      if (signal.aborted) return
      if (bytes !== undefined) {
        const markdown = markdownOf(bytes)
        const language = detectReadmeLanguage(markdown)
        if (!found.has(language)) {
          found.set(language, { language, origin, path: base, markdown, provider })
        }
      }
    }
    if (signal.aborted) return
    const variants = paths
      .filter((path) => !isBaseReadme(path) && explicitReadmeLanguage(path) !== undefined)
      .sort((left, right) => variantRank(left) - variantRank(right) || left.localeCompare(right))
    const candidates = new Map<ReadmeLanguage, string[]>()
    for (const path of variants) {
      const language = explicitReadmeLanguage(path)
      if (language === undefined || found.has(language)) continue
      const pathsForLanguage = candidates.get(language) ?? []
      if (!pathsForLanguage.includes(path)) pathsForLanguage.push(path)
      candidates.set(language, pathsForLanguage)
    }
    const reads = await Promise.all([...candidates].map(async ([language, pathsForLanguage]) => {
      for (const path of pathsForLanguage) {
        const bytes = await provider.read(path, MAX_README_BYTES, signal).catch(() => undefined)
        if (signal.aborted) return undefined
        if (bytes !== undefined) {
          return { language, origin, path, markdown: markdownOf(bytes), provider }
        }
      }
      return undefined
    }))
    if (signal.aborted) return
    for (const read of reads) if (read !== undefined) found.set(read.language, read)
  }

  private addDocument(provider: ReadmeProvider, path: string): string {
    this.pruneDocuments()
    const id = randomUUID()
    this.documents.set(id, { provider, path, usedAt: this.now() })
    return id
  }

  private useDocument(id: string): DocumentEntry | undefined {
    const entry = this.documents.get(id)
    if (entry === undefined) return undefined
    const now = this.now()
    if (now - entry.usedAt > DOCUMENT_TTL_MS) {
      this.documents.delete(id)
      return undefined
    }
    entry.usedAt = now
    return entry
  }

  private touchDocuments(variants: readonly ReadmeVariant[]): void {
    for (const variant of variants) {
      const entry = this.documents.get(variant.document)
      if (entry !== undefined) entry.usedAt = this.now()
    }
  }

  private pruneCache(): void {
    const now = this.now()
    for (const [key, entry] of this.cache) {
      if (entry.expiresAt <= now) this.cache.delete(key)
    }
  }

  private pruneDocuments(): void {
    const now = this.now()
    for (const [id, entry] of this.documents) {
      if (now - entry.usedAt > DOCUMENT_TTL_MS) this.documents.delete(id)
    }
  }
}

/** 注册 Plaza 的只读 README 路由。 */
export function registerReadmeRoutes(ctx: PlazaHostContext): void {
  const service = new ReadmeService(ctx.pluginMarket)
  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: README_PATH,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: (request) => service.handleVariants(request),
      }),
    `plaza: ${README_PATH}`,
  )
  ctx.effect(
    () =>
      ctx.connection.fetch.register({
        path: README_FILE_PATH,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: (request) => service.handleImage(request),
      }),
    `plaza: ${README_FILE_PATH}`,
  )
}
