import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

describe('version marker', () => {
  it('embeds the package version in the client artifact', async () => {
    const manifest = JSON.parse(await readFile('package.json', 'utf8')) as { version: string }
    const artifact = await readFile('client/client.js', 'utf8')
    const version = manifest.version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    expect(artifact).toMatch(new RegExp(`children:\\s*\\[\\s*[\\x60'"]Beta\\s+[\\x60'"]\\s*,\\s*[\\x60'"]${version}[\\x60'"]\\s*\\]`))
  })
})
