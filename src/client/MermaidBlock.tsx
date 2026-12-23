import React, { useEffect, useRef, useState } from 'react'
import { FenceCodeBlock, type MarkdownCodeLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'

export interface MermaidLabels {
  readonly loading: string
  readonly error: string
}

interface MermaidRenderResult {
  readonly svg: string
  readonly bindFunctions?: ((element: Element) => void) | undefined
}

interface MermaidApi {
  initialize(config?: Record<string, unknown>): void
  render(id: string, text: string): Promise<MermaidRenderResult>
}

const MERMAID_SCRIPT_PATH = 'api/plaza/mermaid.js'

let mermaidPromise: Promise<MermaidApi> | undefined
let renderQueue: Promise<void> = Promise.resolve()
let renderSequence = 0

const MERMAID_CACHE_LIMIT = 24
const mermaidCache = new Map<string, MermaidRenderResult>()
const mermaidRequests = new Map<string, Promise<MermaidRenderResult>>()

function mermaidKey(theme: 'dark' | 'default', code: string): string {
  return `${theme}\u0000${code}`
}

function rememberMermaid(key: string, rendered: MermaidRenderResult): void {
  mermaidCache.delete(key)
  mermaidCache.set(key, rendered)
  for (const oldest of mermaidCache.keys()) {
    if (mermaidCache.size <= MERMAID_CACHE_LIMIT) break
    mermaidCache.delete(oldest)
  }
}

export function clearMermaidCache(): void {
  mermaidCache.clear()
  mermaidRequests.clear()
}

function mermaidGlobal(): MermaidApi | undefined {
  return (globalThis as typeof globalThis & { readonly mermaid?: MermaidApi }).mermaid
}

function loadMermaid(): Promise<MermaidApi> {
  const existing = mermaidGlobal()
  if (existing !== undefined) return Promise.resolve(existing)
  if (mermaidPromise !== undefined) return mermaidPromise
  if (typeof document === 'undefined') return Promise.reject(new Error('Mermaid is only available in a browser'))
  const pending = new Promise<MermaidApi>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = new URL(MERMAID_SCRIPT_PATH, document.baseURI).href
    script.async = true
    script.dataset.plazaMermaid = 'true'
    script.addEventListener('load', () => {
      const api = mermaidGlobal()
      if (api === undefined) {
        script.remove()
        reject(new Error('Mermaid did not register its browser API'))
        return
      }
      resolve(api)
    })
    script.addEventListener('error', () => {
      script.remove()
      reject(new Error('Mermaid could not be loaded'))
    })
    document.head.append(script)
  }).catch(error => {
    mermaidPromise = undefined
    throw error
  })
  mermaidPromise = pending
  return pending
}

function prefersDarkTheme(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-color-scheme: dark)').matches
}

function renderMermaid(api: MermaidApi, code: string, theme: 'dark' | 'default'): Promise<MermaidRenderResult> {
  const task = renderQueue.then(async () => {
    api.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme,
    })
    return api.render(`plaza-mermaid-${++renderSequence}`, code)
  })
  renderQueue = task.then(() => undefined, () => undefined)
  return task
}

function cachedMermaid(api: MermaidApi, code: string, theme: 'dark' | 'default'): Promise<MermaidRenderResult> {
  const key = mermaidKey(theme, code)
  const cached = mermaidCache.get(key)
  if (cached !== undefined) {
    mermaidCache.delete(key)
    mermaidCache.set(key, cached)
    return Promise.resolve(cached)
  }
  const request = mermaidRequests.get(key)
  if (request !== undefined) return request
  const pending = renderMermaid(api, code, theme).then(rendered => {
    rememberMermaid(key, rendered)
    return rendered
  }).finally(() => { mermaidRequests.delete(key) })
  mermaidRequests.set(key, pending)
  return pending
}

export function MermaidBlock({ code, labels, codeLabels }: {
  readonly code: string
  readonly labels: MermaidLabels
  readonly codeLabels: MarkdownCodeLabels
}): React.ReactElement {
  const container = useRef<HTMLDivElement>(null)
  const bindFunctions = useRef<MermaidRenderResult['bindFunctions']>(undefined)
  const theme = prefersDarkTheme() ? 'dark' : 'default'
  const [activated, setActivated] = useState(() => typeof IntersectionObserver === 'undefined')
  const [result, setResult] = useState<
    { readonly status: 'loading' } | { readonly status: 'error' } | { readonly status: 'ready'; readonly svg: string }
  >({ status: 'loading' })

  useEffect(() => {
    if (activated) return
    const node = container.current
    if (node === null) return
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      observer.disconnect()
      setActivated(true)
    }, { rootMargin: '200px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [activated])

  useEffect(() => {
    if (!activated) return
    const cached = mermaidCache.get(mermaidKey(theme, code))
    if (cached !== undefined) {
      bindFunctions.current = cached.bindFunctions
      setResult({ status: 'ready', svg: cached.svg })
      return
    }
    let active = true
    setResult({ status: 'loading' })
    void (async () => {
      try {
        const api = await loadMermaid()
        const rendered = await cachedMermaid(api, code, theme)
        if (!active) return
        bindFunctions.current = rendered.bindFunctions
        setResult({ status: 'ready', svg: rendered.svg })
      } catch {
        if (active) setResult({ status: 'error' })
      }
    })()
    return () => { active = false }
  }, [activated, code, theme])

  useEffect(() => {
    if (result.status === 'ready' && container.current !== null) bindFunctions.current?.(container.current)
  }, [result])

  if (result.status === 'ready') {
    return <div ref={container} className="plaza-mermaid" dangerouslySetInnerHTML={{ __html: result.svg }} />
  }
  const fallback = <FenceCodeBlock lang="mermaid" code={code} streaming={false} labels={codeLabels} />
  if (result.status === 'loading') {
    return <div ref={container} className="plaza-mermaid-loading" aria-busy="true"><span>{labels.loading}</span>{fallback}</div>
  }
  return <div className="plaza-mermaid-error" role="alert"><p>{labels.error}</p>{fallback}</div>
}
