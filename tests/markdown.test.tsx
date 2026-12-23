import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Markdown } from '../src/client/Markdown.js'
import { clearMermaidCache } from '../src/client/MermaidBlock.js'

function renderMarkdown(
  source: string,
  resolveImage: (path: string) => string | undefined = () => undefined,
  resolveLink?: (path: string) => string | undefined,
) {
  return render(<Markdown source={source} resolveImage={resolveImage} resolveLink={resolveLink} />)
}

describe('Markdown', () => {
  afterEach(() => {
    cleanup()
    delete (globalThis as typeof globalThis & { mermaid?: unknown }).mermaid
    vi.unstubAllGlobals()
    clearMermaidCache()
  })

  it('renders core Markdown structures', () => {
    const { container } = renderMarkdown('# Title\n\n> Quote\n\n1. one\n2. two\n\n**strong** and *emphasis* and `code`\n\n```ts\nconst n = 1\n```')
    expect(screen.getByRole('heading', { name: 'Title' })).toBeInTheDocument()
    expect(container.querySelector('blockquote')).toHaveTextContent('Quote')
    expect(container.querySelector('ol')).toHaveTextContent('one two')
    expect(container.querySelector('strong')).toHaveTextContent('strong')
    expect(container.querySelector('em')).toHaveTextContent('emphasis')
    expect(container.querySelector('code.language-ts')).toHaveTextContent('const n = 1')
  })

  it('renders GitHub Flavored Markdown tables, task lists, strikethrough, and autolinks', () => {
    const { container } = renderMarkdown('| Name | State |\n| --- | --- |\n| Plaza | Ready |\n\n- [x] shipped\n- [ ] pending\n\n~~old~~ and ~single~\n\nhttps://example.com')
    const table = screen.getByRole('table')
    expect(within(table).getByText('Plaza')).toBeInTheDocument()
    const checkboxes = container.querySelectorAll('input[type="checkbox"]')
    expect(checkboxes).toHaveLength(2)
    expect(checkboxes[0]).toBeChecked()
    expect(checkboxes[1]).not.toBeChecked()
    expect(container.querySelectorAll('li.task-list-item')).toHaveLength(2)
    expect(container.querySelectorAll('del')).toHaveLength(2)
    expect(container.querySelectorAll('del')[0]).toHaveTextContent('old')
    expect(container.querySelectorAll('del')[1]).toHaveTextContent('single')
    expect(screen.getByRole('link', { name: /https:\/\/example\.com/ })).toHaveTextContent('↗')
  })

  it('renders GitHub emoji shortcodes in prose but not in code or link destinations', () => {
    const { container } = renderMarkdown('Hello :wave: and :rocket:! :+1: :unknown_emoji: :tada:\n\n` :wave: `\n\n```\n:rocket:\n```\n\n[Docs](https://example.com/:rocket:)\n\n[:tada:](https://example.com)')
    expect(container).toHaveTextContent('Hello 👋 and 🚀! 👍 :unknown_emoji: 🎉')
    expect(container.querySelectorAll('code')).toHaveLength(2)
    expect(container.querySelector('code')!.textContent).toContain(':wave:')
    expect(container.querySelector('pre code')!.textContent).toContain(':rocket:')
    expect(container.querySelector('a[href="https://example.com/:rocket:"]')).not.toBeNull()
    expect(container.querySelector('a[href="https://example.com/"]')).toHaveTextContent('🎉')
  })

  it('renders GitHub alerts with icons and titles, and leaves non-alert quotes untouched', () => {
    const { container } = renderMarkdown([
      '> [!NOTE]',
      '> Useful **info**.',
      '',
      '> [!TIP]',
      '> Helpful advice.',
      '',
      '> [!IMPORTANT]',
      '> Important details.',
      '',
      '> [!WARNING]',
      '> Be <script>alert(1)</script>careful.',
      '',
      '> [!CAUTION]',
      '> Stop.',
      '',
      '> [!note]',
      '> Lowercase markers also work.',
      '',
      '>   [!TIP]',
      '> Indented markers also work.',
      '',
      '> Not an alert.',
      '> [!NOTE]',
      '> Inline marker after text.',
      '',
      '> [!NOTE] Inline title',
      '> Not converted.',
      '',
      '> Outer',
      '> > [!TIP]',
      '> > Not converted inside a quote.',
    ].join('\n'))

    const alerts = [...container.querySelectorAll('.markdown-alert')]
    expect(alerts.map(alert => alert.className)).toEqual([
      'markdown-alert markdown-alert-note',
      'markdown-alert markdown-alert-tip',
      'markdown-alert markdown-alert-important',
      'markdown-alert markdown-alert-warning',
      'markdown-alert markdown-alert-caution',
      'markdown-alert markdown-alert-note',
      'markdown-alert markdown-alert-tip',
    ])
    expect(alerts.map(alert => alert.querySelector('.markdown-alert-title')?.textContent)).toEqual([
      'Note', 'Tip', 'Important', 'Warning', 'Caution', 'Note', 'Tip',
    ])
    expect(alerts[0]!).toHaveTextContent('Useful info.')
    expect(alerts[0]!.querySelector('strong')).toHaveTextContent('info')
    expect(alerts[0]!.querySelector('svg.octicon-info')).not.toBeNull()
    expect(alerts[1]!.querySelector('svg.octicon-light-bulb')).not.toBeNull()
    expect(alerts[2]!.querySelector('svg.octicon-report')).not.toBeNull()
    expect(alerts[3]!.querySelector('svg.octicon-alert')).not.toBeNull()
    expect(alerts[4]!.querySelector('svg.octicon-stop')).not.toBeNull()
    expect(alerts[3]!.querySelector('script')).toBeNull()
    expect(alerts[3]!).toHaveTextContent('Be careful.')

    expect([...container.querySelectorAll('.plaza-markdown > blockquote')]).toHaveLength(3)
    expect(container.querySelector('blockquote blockquote')).toHaveTextContent('[!TIP]')
    expect(container).toHaveTextContent('[!NOTE] Inline title')
  })

  it('renders safe GitHub README HTML elements', () => {
    const { container } = renderMarkdown('<details open><summary>More</summary><p>Use <kbd>Cmd</kbd><sup>2</sup><sub>n</sub><br>now. <mark>Highlighted</mark></p></details>\n\n<figure><img src="https://example.com/diagram.png" alt="Diagram"><figcaption>Caption</figcaption></figure>')
    expect(container.querySelector('details')).toHaveAttribute('open')
    expect(container.querySelector('summary')).toHaveTextContent('More')
    expect(container.querySelector('kbd')).toHaveTextContent('Cmd')
    expect(container.querySelector('sup')).toHaveTextContent('2')
    expect(container.querySelector('sub')).toHaveTextContent('n')
    expect(container.querySelector('br')).not.toBeNull()
    expect(container.querySelector('figure')).not.toBeNull()
    expect(container.querySelector('figcaption')).toHaveTextContent('Caption')
    expect(container.querySelector('mark')).toHaveTextContent('Highlighted')
    expect(screen.getByRole('img', { name: 'Diagram' })).toHaveAttribute('src', 'https://example.com/diagram.png')
  })

  it('sanitizes executable HTML, event handlers, styles, and dangerous URLs', () => {
    const { container } = renderMarkdown('<script>alert(1)</script><p onclick="alert(1)" style="color:red">safe</p><a href="javascript:alert(1)">bad</a><iframe src="https://example.com"></iframe>')
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('iframe')).toBeNull()
    expect(screen.getByText('safe')).not.toHaveAttribute('onclick')
    expect(screen.getByText('safe')).not.toHaveAttribute('style')
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull()
    expect(container).toHaveTextContent('bad')
  })

  it('marks safe external links and leaves unresolved relative links as text', () => {
    const { container } = renderMarkdown('[Site](https://example.com) [Mail](mailto:hi@example.com) [Relative](docs/readme.md) [Bad](javascript:alert(1))')
    expect(screen.getByRole('link', { name: /Site/ })).toHaveAttribute('target', '_blank')
    expect(screen.getByRole('link', { name: /Mail/ })).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.queryByRole('link', { name: /Relative/ })).toBeNull()
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull()
    expect(container).toHaveTextContent('Relative')
    expect(container).toHaveTextContent('Bad')
  })

  it('resolves relative links through the resolver and rejects unsafe resolver results', () => {
    const resolveLink = vi.fn((path: string) => path === 'docs/evil.md'
      ? 'javascript:alert(1)'
      : path === 'docs/raw.md' || path === 'docs/readme.md'
        ? `https://github.com/acme/plaza/blob/HEAD/${path}`
        : undefined)
    const { container } = renderMarkdown(
      '[Guide](docs/readme.md) [Raw](docs/raw.md) [Missing](docs/missing.md) [Evil](docs/evil.md) [Site](https://example.com)\n\n<a href="docs/raw.md">Raw HTML</a>',
      () => undefined,
      resolveLink,
    )
    expect(screen.getByRole('link', { name: /Guide/ })).toHaveAttribute('href', 'https://github.com/acme/plaza/blob/HEAD/docs/readme.md')
    expect(screen.getByRole('link', { name: /Guide/ })).toHaveAttribute('target', '_blank')
    expect(screen.getByRole('link', { name: /Guide/ })).toHaveTextContent('↗')
    expect(screen.getByRole('link', { name: 'Raw' })).toHaveAttribute('href', 'https://github.com/acme/plaza/blob/HEAD/docs/raw.md')
    expect(screen.getByRole('link', { name: 'Raw HTML' })).toHaveAttribute('href', 'https://github.com/acme/plaza/blob/HEAD/docs/raw.md')
    expect(screen.queryByRole('link', { name: /Missing/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /Evil/ })).toBeNull()
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull()
    expect(container).toHaveTextContent('Missing')
    expect(container).toHaveTextContent('Evil')
    expect(resolveLink).toHaveBeenCalledWith('docs/readme.md')
    expect(resolveLink).toHaveBeenCalledWith('docs/missing.md')
    expect(resolveLink).not.toHaveBeenCalledWith('https://example.com')
    expect(screen.getByRole('link', { name: /Site/ })).toHaveAttribute('target', '_blank')
  })

  it('routes Markdown and HTML relative images through the resolver', () => {
    const resolveImage = vi.fn((path: string) => `/detail/${path}`)
    renderMarkdown('![Markdown](images/markdown.png)\n\n<img src="images/html.png" alt="HTML" width="320">\n\n![Root](/assets/root.png)\n\n![Remote](https://example.com/logo.png)', resolveImage)
    expect(screen.getByRole('img', { name: 'Markdown' })).toHaveAttribute('src', '/detail/images/markdown.png')
    expect(screen.getByRole('img', { name: 'HTML' })).toHaveAttribute('src', '/detail/images/html.png')
    expect(screen.getByRole('img', { name: 'HTML' })).toHaveAttribute('width', '320')
    expect(screen.getByRole('img', { name: 'Root' })).toHaveAttribute('src', '/detail//assets/root.png')
    const remote = screen.getByRole('img', { name: 'Remote' })
    expect(remote).toHaveAttribute('src', 'https://example.com/logo.png')
    expect(remote).toHaveAttribute('loading', 'lazy')
    expect(remote).toHaveAttribute('decoding', 'async')
    expect(remote).toHaveAttribute('referrerpolicy', 'no-referrer')
    expect(resolveImage).toHaveBeenCalledWith('images/markdown.png')
    expect(resolveImage).toHaveBeenCalledWith('images/html.png')
    expect(resolveImage).toHaveBeenCalledWith('/assets/root.png')
    expect(resolveImage).not.toHaveBeenCalledWith('https://example.com/logo.png')
  })

  it('resolves picture sources and drops unsafe image URLs', () => {
    const resolveImage = vi.fn((path: string) => `/detail/${path}`)
    const { container } = renderMarkdown(
      '<picture><source media="(prefers-color-scheme: dark)" srcset="images/dark.png"><img src="images/light.png" alt="Logo"></picture>\n\n<img src="javascript:alert(1)" alt="Bad">',
      resolveImage,
    )
    expect(container.querySelector('source')).toHaveAttribute('srcset', '/detail/images/dark.png')
    expect(screen.getByRole('img', { name: 'Logo' })).toHaveAttribute('src', '/detail/images/light.png')
    expect(screen.queryByRole('img', { name: 'Bad' })).toBeNull()
  })

  it('keeps responsive image attributes and source types', () => {
    const resolveImage = vi.fn((path: string) => `/detail/${path}`)
    const { container } = renderMarkdown(
      '<img src="images/light.png" srcset="images/light.png 1x, images/light@2x.png 2x" sizes="(max-width: 600px) 100vw, 50vw" alt="Responsive">\n\n<picture><source media="(prefers-color-scheme: dark)" srcset="images/dark.png" type="image/png"><img src="images/light.png" alt="Picture"></picture>',
      resolveImage,
    )
    const responsive = screen.getByRole('img', { name: 'Responsive' })
    expect(responsive).toHaveAttribute('srcset', '/detail/images/light.png 1x, /detail/images/light@2x.png 2x')
    expect(responsive).toHaveAttribute('sizes', '(max-width: 600px) 100vw, 50vw')
    const source = container.querySelector('source')
    expect(source).toHaveAttribute('type', 'image/png')
    expect(source).toHaveAttribute('srcset', '/detail/images/dark.png')
  })

  it('renders GFM footnotes with their reference and hidden heading', () => {
    const { container } = renderMarkdown('See the note.[^1]\n\n[^1]: A footnote.')
    const reference = container.querySelector('a[data-footnote-ref]')
    expect(reference).not.toBeNull()
    expect(reference).toHaveAttribute('href', '#user-content-user-content-fn-1')
    expect(container.querySelector('section.footnotes')).not.toBeNull()
    expect(container.querySelector('h2.sr-only')).toHaveTextContent('Footnotes')
    expect(container.querySelector('#user-content-user-content-fn-1')).toHaveTextContent('A footnote.')
  })

  it('adds GitHub-style heading ids and resolves in-page anchors', () => {
    const scrollIntoView = vi.fn()
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    try {
      const { container } = renderMarkdown(
        '# Hello, World!\n\n## Hello World\n\n[First](#hello-world) [Second](#hello-world-1) [Raw](#raw-anchor) [Explicit](#custom)\n\n<a id="raw-anchor"></a><a id="custom"></a>',
      )
      expect(screen.getByRole('heading', { name: 'Hello, World!' })).toHaveAttribute('id', 'plaza-md-hello-world')
      expect(container.querySelector('#plaza-md-hello-world-1')).toHaveTextContent('Hello World')
      const first = screen.getByRole('link', { name: 'First' })
      expect(first).toHaveAttribute('href', '#plaza-md-hello-world')
      expect(screen.getByRole('link', { name: 'Second' })).toHaveAttribute('href', '#plaza-md-hello-world-1')
      expect(first).not.toHaveAttribute('target')
      expect(first.querySelector('.plaza-external-mark')).toBeNull()
      expect(screen.getByRole('link', { name: 'Raw' })).toHaveAttribute('href', '#user-content-raw-anchor')
      expect(screen.getByRole('link', { name: 'Explicit' })).toHaveAttribute('href', '#user-content-custom')
      expect(container.querySelector('#user-content-raw-anchor')).not.toBeNull()
      expect(container.querySelector('#user-content-custom')).not.toBeNull()
      fireEvent.click(first)
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView
    }
  })

  it('keeps explicit README anchor ids ahead of generated heading slugs', () => {
    const { container } = renderMarkdown('<a id="intro"></a>\n\n## Intro\n\n[Intro](#intro)')
    expect(screen.getByRole('heading', { name: 'Intro' })).toHaveAttribute('id', 'plaza-md-intro')
    expect(screen.getByRole('link', { name: 'Intro' })).toHaveAttribute('href', '#user-content-intro')
    expect(container.querySelector('#user-content-intro')).not.toBeNull()
  })

  it('adds GitHub-style hover anchors to headings', () => {
    const { container } = renderMarkdown('## Hello World\n\n### 中文标题')
    const heading = container.querySelector('#plaza-md-hello-world')
    const anchor = heading?.querySelector('a.plaza-heading-anchor')
    expect(anchor).toHaveAttribute('href', '#plaza-md-hello-world')
    expect(anchor).toHaveAttribute('aria-hidden', 'true')
    expect(anchor).toHaveAttribute('tabindex', '-1')
    expect(anchor?.querySelector('svg.octicon-link')).not.toBeNull()
    expect(heading).toHaveTextContent('Hello World')
    const anchors = container.querySelectorAll('a.plaza-heading-anchor')
    expect(anchors).toHaveLength(2)
    expect(anchors[1]).toHaveAttribute('href', '#plaza-md-中文标题')
  })

  it('renders inline and block math through KaTeX', () => {
    const { container } = renderMarkdown('Inline $E = mc^2$ math.\n\n$$\n\\int_0^1 x^2 dx\n$$')
    expect(container.querySelector('.katex')).not.toBeNull()
    expect(container.querySelector('.katex-display')).not.toBeNull()
    expect(container.querySelector('.katex-mathml annotation')).toHaveTextContent('E = mc^2')
    expect(container.querySelector('code.language-math')).toBeNull()
  })

  it('runs syntax-highlighted fenced code through the DSH code block and keeps labels', () => {
    const { container } = render(
      <Markdown
        source={'```ts\nconst n = 1\n```\n\n`inline`'}
        resolveImage={() => undefined}
        codeLabels={{ copyLabel: '复制代码', copiedLabel: '已复制' }}
      />,
    )
    expect(container.querySelector('.md-code-block')).toHaveAttribute('data-copy-label', '复制代码')
    expect(container.querySelector('code.language-ts')).toHaveTextContent('const n = 1')
    expect(container.querySelectorAll('code')).toHaveLength(2)
  })

  it('renders Mermaid fences as SVG and shows a fallback on render errors', async () => {
    const initialize = vi.fn()
    const render = vi.fn(async (_id: string, code: string) => ({
      svg: `<svg data-diagram="mermaid"><text>${code === 'graph TD\nA-->B' ? 'A to B' : 'broken'}</text></svg>`,
    }))
    Object.assign(globalThis, { mermaid: { initialize, render } })
    const { container } = renderMarkdown('```mermaid\ngraph TD\nA-->B\n```')
    await waitFor(() => expect(container.querySelector('.plaza-mermaid svg')).not.toBeNull())
    expect(container.querySelector('.plaza-mermaid')).toHaveTextContent('A to B')
    expect(initialize).toHaveBeenCalledWith(expect.objectContaining({
      startOnLoad: false,
      securityLevel: 'strict',
    }))
    expect(render).toHaveBeenCalledWith(expect.stringContaining('plaza-mermaid-'), 'graph TD\nA-->B')

    cleanup()
    render.mockRejectedValueOnce(new Error('bad diagram'))
    const failed = renderMarkdown('```mermaid\ngraph TD\nC-->D\n```')
    await waitFor(() => expect(failed.container.querySelector('.plaza-mermaid-error')).not.toBeNull())
    expect(screen.getByRole('alert')).toHaveTextContent('Could not render the Mermaid diagram')
    expect(failed.container.querySelector('.md-code-block code')).toHaveTextContent('graph TD')
  })

  it('defers Mermaid rendering until the diagram nears the viewport', async () => {
    const callbacks: IntersectionObserverCallback[] = []
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: IntersectionObserverCallback) { callbacks.push(callback) }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    })
    const initialize = vi.fn()
    const render = vi.fn(async () => ({ svg: '<svg data-diagram="lazy"><text>lazy</text></svg>' }))
    Object.assign(globalThis, { mermaid: { initialize, render } })
    const { container } = renderMarkdown('```mermaid\ngraph LR\nLAZY-->VIEW\n```')
    await act(async () => {})
    expect(render).not.toHaveBeenCalled()
    expect(container.querySelector('.plaza-mermaid-loading')).not.toBeNull()

    await act(async () => {
      callbacks[0]?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
    })
    await waitFor(() => expect(container.querySelector('.plaza-mermaid svg')).not.toBeNull())
    expect(render).toHaveBeenCalledTimes(1)
  })

  it('coalesces concurrent Mermaid renders and reuses the cached SVG', async () => {
    const initialize = vi.fn()
    const render = vi.fn(async () => ({ svg: '<svg data-diagram="cached"><text>cached</text></svg>' }))
    Object.assign(globalThis, { mermaid: { initialize, render } })
    const source = '```mermaid\ngraph TD\nCACHED-->ONCE\n```'
    const first = renderMarkdown(source)
    const second = renderMarkdown(source)
    await waitFor(() => expect(first.container.querySelector('.plaza-mermaid svg')).not.toBeNull())
    await waitFor(() => expect(second.container.querySelector('.plaza-mermaid svg')).not.toBeNull())
    expect(render).toHaveBeenCalledTimes(1)

    cleanup()
    const third = renderMarkdown(source)
    await waitFor(() => expect(third.container.querySelector('.plaza-mermaid svg')).not.toBeNull())
    expect(render).toHaveBeenCalledTimes(1)
  })
})
