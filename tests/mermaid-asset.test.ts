// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { MERMAID_SCRIPT_PATH, registerMermaidAsset } from '../src/mermaid-asset.js'
import type { HostFetchRoute, PlazaHostContext } from '../src/readme.js'

describe('Mermaid asset route', () => {
  it('registers and serves the bundled Mermaid runtime with immutable caching', async () => {
    const routes: HostFetchRoute[] = []
    const ctx = {
      connection: { fetch: { register(route: HostFetchRoute) { routes.push(route); return () => {} } } },
      effect(callback: () => (() => void) | void) { callback() },
    } as unknown as PlazaHostContext

    registerMermaidAsset(ctx)
    expect(routes.map((route) => [route.path, route.methods])).toEqual([[MERMAID_SCRIPT_PATH, ['GET']]])

    const response = await routes[0]!.fetch(new Request(`https://plaza.test${MERMAID_SCRIPT_PATH}`))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(response.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect((await response.text()).length).toBeGreaterThan(1_000_000)
  })
})
