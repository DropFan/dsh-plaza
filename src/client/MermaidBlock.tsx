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

function renderMermaid(api: MermaidApi, code: string): Promise<MermaidRenderResult> {
  const task = renderQueue.then(async () => {
    api.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      theme: prefersDarkTheme() ? 'dark' : 'default',
    })
    return api.render(`plaza-mermaid-${++renderSequence}`, code)
  })
  renderQueue = task.then(() => undefined, () => undefined)
  return task
}

export function MermaidBlock({ code, labels, codeLabels }: {
  readonly code: string
  readonly labels: MermaidLabels
  readonly codeLabels: MarkdownCodeLabels
}): React.ReactElement {
  const container = useRef<HTMLDivElement>(null)
  const bindFunctions = useRef<MermaidRenderResult['bindFunctions']>(undefined)
  const [result, setResult] = useState<
    { readonly status: 'loading' } | { readonly status: 'error' } | { readonly status: 'ready'; readonly svg: string }
  >({ status: 'loading' })

  useEffect(() => {
    let active = true
    setResult({ status: 'loading' })
    void (async () => {
      try {
        const api = await loadMermaid()
        const rendered = await renderMermaid(api, code)
        if (!active) return
        bindFunctions.current = rendered.bindFunctions
        setResult({ status: 'ready', svg: rendered.svg })
      } catch {
        if (active) setResult({ status: 'error' })
      }
    })()
    return () => { active = false }
  }, [code])

  useEffect(() => {
    if (result.status === 'ready' && container.current !== null) bindFunctions.current?.(container.current)
  }, [result])

  if (result.status === 'ready') {
    return <div ref={container} className="plaza-mermaid" dangerouslySetInnerHTML={{ __html: result.svg }} />
  }
  const fallback = <FenceCodeBlock lang="mermaid" code={code} streaming={false} labels={codeLabels} />
  if (result.status === 'loading') {
    return <div className="plaza-mermaid-loading" aria-busy="true"><span>{labels.loading}</span>{fallback}</div>
  }
  return <div className="plaza-mermaid-error" role="alert"><p>{labels.error}</p>{fallback}</div>
}
