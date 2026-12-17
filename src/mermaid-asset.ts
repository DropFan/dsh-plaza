import { readFile } from 'node:fs/promises'
import type { HostFetchRoute, PlazaHostContext } from './readme.js'

export const MERMAID_SCRIPT_PATH = '/api/plaza/mermaid.js'

export function registerMermaidAsset(ctx: Pick<PlazaHostContext, 'connection' | 'effect'>): void {
  let cached: Promise<Uint8Array> | undefined
  const load = (): Promise<Uint8Array> => {
    cached ??= readFile(new URL('../client/mermaid.min.js', import.meta.url)).then(bytes => new Uint8Array(bytes))
    return cached
  }
  const route: HostFetchRoute = {
    path: MERMAID_SCRIPT_PATH,
    methods: ['GET'],
    requestBody: 'buffered',
    fetch: async () => {
      try {
        const bytes = await load()
        const body = new Uint8Array(bytes.byteLength)
        body.set(bytes)
        return new Response(body, {
          status: 200,
          headers: {
            'Content-Type': 'text/javascript; charset=utf-8',
            'Cache-Control': 'public, max-age=31536000, immutable',
            'X-Content-Type-Options': 'nosniff',
          },
        })
      } catch {
        cached = undefined
        return new Response('not found', {
          status: 404,
          headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
        })
      }
    },
  }
  ctx.effect(() => ctx.connection.fetch.register(route), `plaza: ${MERMAID_SCRIPT_PATH}`)
}
