import { describe, expect, it, vi } from 'vitest'
import {
  README_FILE_PATH, README_PATH, ReadmeService, chooseBaseReadme, detailImagePath, fetchLimited, parseGitRepository,
  registerReadmeRoutes, type HostFetchRoute, type PlazaHostContext,
} from '../src/readme.js'
import {
  detectReadmeLanguage, explicitReadmeLanguage, readmeLanguageLabel, type ReadmeVariantsResponse,
} from '../src/shared/readme.js'

const encoder = new TextEncoder()
const encode = (value: string) => encoder.encode(value)
const INDEX = 'https://example.test/index.json'

function variantsRequest(params: Record<string, string> = {}): Request {
  const query = new URLSearchParams({
    index: INDEX, name: 'plugin', version: '1.0.0', origin: 'readme', ...params,
  })
  return new Request(`https://plaza.test${README_PATH}?${query.toString()}`)
}

describe('README language helpers', () => {
  it('detects the base README language and variant suffixes', () => {
    expect(detectReadmeLanguage('# 中文\n\n这是一个提供双语说明的插件，用于展示中文版本。')).toBe('zh')
    expect(detectReadmeLanguage('# Plugin\n\nThis README explains how to install, configure and use this plugin.')).toBe('en')
    expect(detectReadmeLanguage([
      '# Plugin',
      '',
      'This README explains installation, usage and configuration in English for developers.',
      '',
      '```ts',
      '// 这里有非常多的中文注释与示例内容',
      '```',
      '',
      '[中文](https://example.com/中文文档)',
      '',
    ].join('\n'))).toBe('en')

    expect(explicitReadmeLanguage('docs/README.zh-CN.md')).toBe('zh')
    expect(explicitReadmeLanguage('README.zh-Hans.md')).toBe('zh')
    expect(explicitReadmeLanguage('README_EN.md')).toBe('en')
    expect(explicitReadmeLanguage('README.chinese.md')).toBe('zh')
    expect(explicitReadmeLanguage('README_English.md')).toBe('en')
    expect(explicitReadmeLanguage('README.ja.md')).toBe('ja')
    expect(explicitReadmeLanguage('README_ES.md')).toBe('es')
    expect(explicitReadmeLanguage('README.pt-BR.md')).toBe('pt')
    expect(explicitReadmeLanguage('README_ru_RU.md')).toBe('ru')
    expect(explicitReadmeLanguage('README.日本語.md')).toBe('ja')
    expect(explicitReadmeLanguage('README.german.md')).toBe('de')
    expect(explicitReadmeLanguage('README.md')).toBeUndefined()
    expect(explicitReadmeLanguage('docs/README.md')).toBeUndefined()
    expect(explicitReadmeLanguage('README.template.md')).toBeUndefined()
    expect(explicitReadmeLanguage('README.i18n.yaml')).toBeUndefined()
  })

  it('detects other languages and shows their native names', () => {
    expect(detectReadmeLanguage(
      '# プラグイン\n\nこれはプラグインの使い方を説明する日本語の README です。インストールして設定してください。',
    )).toBe('ja')
    expect(detectReadmeLanguage(
      '# Плагин\n\nЭто описание плагина на русском языке. Установите и настройте его для работы.',
    )).toBe('ru')
    expect(detectReadmeLanguage([
      '# Plugin',
      '',
      'Diese Anleitung beschreibt die Installation und die Verwendung des Plugins. Sie können die Einstellungen',
      'anschließend anpassen und konfigurieren. Die Dokumentation ist für die Nutzung mit dem Plugin gedacht.',
    ].join('\n'))).toBe('de')
    expect(readmeLanguageLabel('zh')).toBe('中文')
    expect(readmeLanguageLabel('en')).toBe('English')
    expect(readmeLanguageLabel('ja')).toBe('日本語')
    expect(readmeLanguageLabel('es')).toBe('Español')
  })

  it('picks the base README by the official name priority', () => {
    expect(chooseBaseReadme(['README.zh-CN.md', 'README.md', 'README.markdown'])).toBe('README.md')
    expect(chooseBaseReadme(['README', 'docs/README.markdown'])).toBe('docs/README.markdown')
    expect(chooseBaseReadme(['README.zh-CN.md', 'README.en.md'])).toBeUndefined()
  })
})

describe('README host helpers', () => {
  it('parses only GitHub and GitLab repositories', () => {
    expect(parseGitRepository('https://github.com/acme/plaza.git')).toEqual({
      kind: 'github', origin: 'https://github.com', project: 'acme/plaza',
    })
    expect(parseGitRepository('git@github.com:acme/plaza.git')).toEqual({
      kind: 'github', origin: 'https://github.com', project: 'acme/plaza',
    })
    expect(parseGitRepository('https://gitlab.com/group/sub/plaza/-/tree/main')).toEqual({
      kind: 'gitlab', origin: 'https://gitlab.com', project: 'group/sub/plaza',
    })
    expect(parseGitRepository('https://example.test/acme/plaza')).toBeUndefined()
    expect(parseGitRepository('http://127.0.0.1/acme/plaza')).toBeUndefined()
  })

  it('resolves image paths inside the documented file', () => {
    expect(detailImagePath('docs/README.zh-CN.md', 'images/demo.png?v=1')).toEqual({
      path: 'docs/images/demo.png', mediaType: 'image/png',
    })
    expect(detailImagePath('README.md', '/assets/logo.svg#dark')).toEqual({
      path: 'assets/logo.svg', mediaType: 'image/svg+xml',
    })
    expect(detailImagePath('README.md', '../secret.png')).toBeUndefined()
    expect(detailImagePath('README.md', 'docs%2F..%2F..%2Fsecret.png')).toBeUndefined()
    expect(detailImagePath('README.md', '\\evil.png')).toBeUndefined()
    expect(detailImagePath('README.md', 'image.txt')).toBeUndefined()
    expect(detailImagePath('README.md', '%E0%A4%A.png')).toBeUndefined()
  })

  it('follows only same-origin redirects and enforces the size limit', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    try {
      fetchMock
        .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: '/final' } }))
        .mockResolvedValueOnce(new Response('hello', { status: 200 }))
      const text = await fetchLimited('https://example.test/start', 10, new AbortController().signal)
      expect(new TextDecoder().decode(text)).toBe('hello')
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(String(fetchMock.mock.calls[1]![0])).toBe('https://example.test/final')

      fetchMock.mockReset()
      fetchMock.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://other.test/x' } }))
      expect(await fetchLimited('https://example.test/start', 10, new AbortController().signal)).toBeUndefined()
      expect(fetchMock).toHaveBeenCalledTimes(1)

      fetchMock.mockReset()
      fetchMock.mockResolvedValueOnce(new Response('hello', { status: 200 }))
      expect(await fetchLimited('https://example.test/start', 4, new AbortController().signal)).toBeUndefined()

      fetchMock.mockReset()
      fetchMock.mockResolvedValueOnce(new Response('missing', { status: 404 }))
      expect(await fetchLimited('https://example.test/start', 10, new AbortController().signal)).toBeUndefined()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('ReadmeService', () => {
  function npmEntry() {
    return {
      name: 'plugin',
      versions: [{ version: '1.0.0', source: { type: 'npm' } }],
    }
  }

  it('returns both README languages from a published package and serves its images', async () => {
    const files: Record<string, string> = {
      'README.md': '# Plugin\n\nThis README explains how to install, configure and use this plugin.',
      'README.zh-CN.md': '# 插件\n\n这是中文说明，介绍安装和使用方式。\n\n![示意图](images/zh.png)',
      'images/zh.png': 'PNGDATA',
    }
    const prefix = 'https://cdn.jsdelivr.net/npm/plugin@1.0.0/'
    const fetchBytes = vi.fn(async (url: string) => {
      if (url.startsWith(prefix)) {
        const path = decodeURIComponent(url.slice(prefix.length))
        return files[path] === undefined ? undefined : encode(files[path])
      }
      return undefined
    })
    const market = { entry: vi.fn().mockResolvedValue(npmEntry()) }
    const service = new ReadmeService(market, { fetchBytes })

    const response = await service.handleVariants(variantsRequest())
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = await response.json() as ReadmeVariantsResponse
    expect(body.variants.map((variant) => [variant.language, variant.path, variant.origin])).toEqual([
      ['en', 'README.md', 'readme'],
      ['zh', 'README.zh-CN.md', 'readme'],
    ])
    const zh = body.variants.find((variant) => variant.language === 'zh')!
    const en = body.variants.find((variant) => variant.language === 'en')!
    expect(zh.markdown).toContain('# 插件')
    expect(zh.document).not.toBe(en.document)

    const calls = fetchBytes.mock.calls.length
    const again = await service.handleVariants(variantsRequest())
    expect(((await again.json()) as ReadmeVariantsResponse).variants).toEqual(body.variants)
    expect(market.entry).toHaveBeenCalledTimes(1)
    expect(fetchBytes).toHaveBeenCalledTimes(calls)

    const imageUrl = `https://plaza.test${README_FILE_PATH}?document=${encodeURIComponent(zh.document)}&path=${encodeURIComponent('images/zh.png')}`
    const image = await service.handleImage(new Request(imageUrl))
    expect(image.status).toBe(200)
    expect(image.headers.get('content-type')).toBe('image/png')
    expect(image.headers.get('x-content-type-options')).toBe('nosniff')
    expect(new TextDecoder().decode(await image.arrayBuffer())).toBe('PNGDATA')

    const traversal = await service.handleImage(new Request(
      `https://plaza.test${README_FILE_PATH}?document=${encodeURIComponent(zh.document)}&path=${encodeURIComponent('../secret.png')}`,
    ))
    expect(traversal.status).toBe(404)
    expect(traversal.headers.get('cache-control')).toBe('no-store')

    const unknown = await service.handleImage(new Request(
      `https://plaza.test${README_FILE_PATH}?document=missing&path=image.png`,
    ))
    expect(unknown.status).toBe(404)
  })

  it('reads GitHub variants at the source commit and skips a duplicate repository location', async () => {
    const files: Record<string, string> = {
      'https://api.github.com/repos/acme/plugin/contents/packages/plugin?ref=abc123': JSON.stringify([
        { type: 'file', path: 'packages/plugin/README.md' },
        { type: 'file', path: 'packages/plugin/README.zh-CN.md' },
      ]),
      'https://raw.githubusercontent.com/acme/plugin/abc123/packages/plugin/README.md':
        '# Plugin\n\nThis README explains how to install, configure and use this plugin.',
      'https://raw.githubusercontent.com/acme/plugin/abc123/packages/plugin/README.zh-CN.md':
        '# 插件\n\n这是中文说明，介绍安装和使用方式。',
    }
    const fetchBytes = vi.fn(async (url: string) => files[url] === undefined ? undefined : encode(files[url]!))
    const entry = {
      name: 'plugin',
      repository: { url: 'https://github.com/acme/plugin.git', directory: 'packages/plugin' },
      versions: [{
        version: '1.0.0',
        source: { type: 'git', url: 'git@github.com:acme/plugin.git', commit: 'abc123', path: 'packages/plugin' },
      }],
    }
    const market = { entry: vi.fn().mockResolvedValue(entry) }
    const service = new ReadmeService(market, { fetchBytes })

    const body = await (await service.handleVariants(variantsRequest())).json() as ReadmeVariantsResponse
    expect(body.variants.map((variant) => [variant.language, variant.path, variant.origin])).toEqual([
      ['en', 'packages/plugin/README.md', 'readme'],
      ['zh', 'packages/plugin/README.zh-CN.md', 'readme'],
    ])
    expect(fetchBytes.mock.calls.filter(([url]) => String(url).includes('api.github.com/repos/acme/plugin/contents'))).toHaveLength(1)
  })

  it('returns more than two languages discovered from a repository listing', async () => {
    const contents = [
      { type: 'file', path: 'README.md' },
      { type: 'file', path: 'README.ja.md' },
      { type: 'file', path: 'README_ES.md' },
      { type: 'file', path: 'README_ru.md' },
      { type: 'file', path: 'README.zh-CN.md' },
    ]
    const files: Record<string, string> = {
      'https://api.github.com/repos/acme/plugin/contents?ref=abc123': JSON.stringify(contents),
      'https://raw.githubusercontent.com/acme/plugin/abc123/README.md': '# Plugin\n\nThis README explains how to install, configure and use this plugin.',
      'https://raw.githubusercontent.com/acme/plugin/abc123/README.ja.md': '# プラグイン\n\nこれはプラグインの説明です。',
      'https://raw.githubusercontent.com/acme/plugin/abc123/README_ES.md': '# Plugin\n\nEsta es la documentación del plugin.',
      'https://raw.githubusercontent.com/acme/plugin/abc123/README_ru.md': '# Плагин\n\nЭто описание плагина.',
      'https://raw.githubusercontent.com/acme/plugin/abc123/README.zh-CN.md': '# 插件\n\n这是中文说明。',
    }
    const fetchBytes = vi.fn(async (url: string) => files[url] === undefined ? undefined : encode(files[url]!))
    const entry = {
      name: 'plugin',
      versions: [{
        version: '1.0.0',
        source: { type: 'git', url: 'https://github.com/acme/plugin.git', commit: 'abc123' },
      }],
    }
    const service = new ReadmeService({ entry: vi.fn().mockResolvedValue(entry) }, { fetchBytes })

    const body = await (await service.handleVariants(variantsRequest())).json() as ReadmeVariantsResponse
    expect(Object.fromEntries(body.variants.map((variant) => [variant.language, variant.path]))).toEqual({
      en: 'README.md',
      zh: 'README.zh-CN.md',
      ja: 'README.ja.md',
      es: 'README_ES.md',
      ru: 'README_ru.md',
    })
    expect(new Set(body.variants.map((variant) => variant.document)).size).toBe(5)
  })

  it('returns a pair even when neither README is Chinese or English', async () => {
    const contents = [
      { type: 'file', path: 'README.ja.md' },
      { type: 'file', path: 'README_ES.md' },
    ]
    const files: Record<string, string> = {
      'https://api.github.com/repos/acme/plugin/contents?ref=abc123': JSON.stringify(contents),
      'https://raw.githubusercontent.com/acme/plugin/abc123/README.ja.md': '# プラグイン\n\nこれはプラグインの説明です。',
      'https://raw.githubusercontent.com/acme/plugin/abc123/README_ES.md': '# Plugin\n\nEsta es la documentación del plugin.',
    }
    const fetchBytes = vi.fn(async (url: string) => files[url] === undefined ? undefined : encode(files[url]!))
    const entry = {
      name: 'plugin',
      versions: [{
        version: '1.0.0',
        source: { type: 'git', url: 'https://github.com/acme/plugin.git', commit: 'abc123' },
      }],
    }
    const service = new ReadmeService({ entry: vi.fn().mockResolvedValue(entry) }, { fetchBytes })

    const body = await (await service.handleVariants(variantsRequest())).json() as ReadmeVariantsResponse
    expect(Object.fromEntries(body.variants.map((variant) => [variant.language, variant.path]))).toEqual({
      ja: 'README.ja.md',
      es: 'README_ES.md',
    })
  })

  it('reads only the repository README for repository-origin documents', async () => {
    const files: Record<string, string> = {
      'https://api.github.com/repos/acme/plugin/contents/': JSON.stringify([
        { type: 'file', path: 'README.md' },
        { type: 'file', path: 'README.en.md' },
      ]),
      'https://raw.githubusercontent.com/acme/plugin/HEAD/README.md':
        '# 插件\n\n这是中文说明，介绍安装和使用方式。',
      'https://raw.githubusercontent.com/acme/plugin/HEAD/README.en.md':
        '# Plugin\n\nThis README explains how to install, configure and use this plugin.',
    }
    const fetchBytes = vi.fn(async (url: string) => files[url] === undefined ? undefined : encode(files[url]!))
    const entry = {
      name: 'plugin',
      repository: { url: 'https://github.com/acme/plugin' },
      versions: [{ version: '1.0.0', source: { type: 'npm' } }],
    }
    const market = { entry: vi.fn().mockResolvedValue(entry) }
    const service = new ReadmeService(market, { fetchBytes })

    const body = await (await service.handleVariants(variantsRequest({ origin: 'repository' }))).json() as ReadmeVariantsResponse
    expect(body.variants.map((variant) => [variant.language, variant.path, variant.origin])).toEqual([
      ['zh', 'README.md', 'repository'],
      ['en', 'README.en.md', 'repository'],
    ])
    expect(fetchBytes.mock.calls.some(([url]) => String(url).includes('jsdelivr'))).toBe(false)
  })

  it('discovers package README variants for locale-origin details', async () => {
    const prefix = 'https://cdn.jsdelivr.net/npm/plugin@1.0.0/'
    const fetchBytes = vi.fn(async (url: string) => {
      if (!url.startsWith(prefix)) return undefined
      const path = decodeURIComponent(url.slice(prefix.length))
      if (path === 'README.md') return encode('# Plugin\n\nThis README explains how to install, configure and use this plugin.')
      if (path === 'README.zh-CN.md') return encode('# 插件\n\n这是中文说明，介绍安装和使用方式。')
      return undefined
    })
    const market = { entry: vi.fn().mockResolvedValue(npmEntry()) }
    const service = new ReadmeService(market, { fetchBytes })

    const body = await (await service.handleVariants(variantsRequest({ origin: 'locale' }))).json() as ReadmeVariantsResponse
    expect(body.variants.map((variant) => [variant.language, variant.path, variant.origin])).toEqual([
      ['en', 'README.md', 'readme'],
      ['zh', 'README.zh-CN.md', 'readme'],
    ])
    const calls = fetchBytes.mock.calls.length
    expect(await (await service.handleVariants(variantsRequest())).json()).toEqual(body)
    expect(fetchBytes).toHaveBeenCalledTimes(calls)
    expect(market.entry).toHaveBeenCalledTimes(1)
  })

  it('returns no variants when only one language exists or the request is invalid', async () => {
    const fetchBytes = vi.fn(async (url: string) => url ===
      'https://cdn.jsdelivr.net/npm/plugin@1.0.0/README.md' ? encode('# Plugin\n\nEnglish only documentation for this plugin.') : undefined)
    const market = { entry: vi.fn().mockResolvedValue(npmEntry()) }
    const service = new ReadmeService(market, { fetchBytes })

    expect(await (await service.handleVariants(variantsRequest())).json()).toEqual({ variants: [] })
    const before = market.entry.mock.calls.length
    expect(await (await service.handleVariants(variantsRequest({ origin: 'other' }))).json()).toEqual({ variants: [] })
    expect(market.entry).toHaveBeenCalledTimes(before)
  })

  it('registers the two read-only GET routes', async () => {
    const routes: HostFetchRoute[] = []
    const ctx = {
      pluginMarket: { entry: vi.fn() },
      connection: { fetch: { register(route: HostFetchRoute) { routes.push(route); return () => {} } } },
      effect(callback: () => (() => void) | void) { callback() },
    } as unknown as PlazaHostContext
    registerReadmeRoutes(ctx)
    expect(routes.map((route) => [route.path, route.methods])).toEqual([
      [README_PATH, ['GET']],
      [README_FILE_PATH, ['GET']],
    ])
    const response = await routes[0]!.fetch(new Request(`https://plaza.test${README_PATH}`))
    expect(await response.json()).toEqual({ variants: [] })
  })
})
