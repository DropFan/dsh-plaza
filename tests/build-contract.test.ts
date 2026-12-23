import { readFile, stat } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('client artifact contract', () => {
  it('registers a DSH module-loader factory and keeps React external', async () => {
    const artifact = await readFile(resolve('client/client.js'), 'utf8')
    const factory = /window\.__ModuleLoader__\.load\(\{\s*id:\s*[`'"]dsh-plaza[`'"],\s*factory:\s*([A-Za-z_$][\w$]*)\s*=>/.exec(artifact)?.[1]
    expect(factory).toBeTruthy()
    const dependency = (name: string) => new RegExp(factory + "\\([`'\"]" + name + "[`'\"]\\)")
    expect(artifact).toMatch(dependency('react'))
    expect(artifact).toMatch(dependency('react/jsx-runtime'))
    expect(artifact).not.toContain('react.production.min')
    expect(artifact).not.toMatch(dependency('node:'))
  })

  it('embeds the compiled plugin stylesheet', async () => {
    const artifact = await readFile(resolve('client/client.js'), 'utf8')
    expect(artifact).toContain('.plaza-grid')
    expect(artifact).toContain('--dsw-alias-label-primary')
  })

  it('keeps the full Markdown client bundle within its reviewed budget', async () => {
    const path = resolve('client/client.js')
    const bytes = await readFile(path)
    // KaTeX is bundled for local math rendering; Mermaid is loaded lazily as a separate asset.
    expect((await stat(path)).size).toBeLessThan(900_000)
    expect(gzipSync(bytes).byteLength).toBeLessThan(300_000)
  })

  it('ships the Mermaid runtime as a separate lazy-loaded asset', async () => {
    const artifact = await readFile(resolve('client/client.js'), 'utf8')
    expect(artifact).toContain('api/plaza/mermaid.js')
    expect((await stat(resolve('client/mermaid.min.js'))).size).toBeGreaterThan(1_000_000)
  })
})
