import React, { type ComponentPropsWithoutRef, type ReactNode, useCallback, useMemo } from 'react'
import ReactMarkdown, { type Components, type Options, type UrlTransform } from 'react-markdown'
import { FenceCodeBlock, type MarkdownCodeLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import rehypeRaw from 'rehype-raw'
import rehypeKatex from 'rehype-katex'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import { EMOJI_SHORTCODES } from './emoji.js'
import { MermaidBlock, type MermaidLabels } from './MermaidBlock.js'

const DEFAULT_CODE_LABELS: MarkdownCodeLabels = { copyLabel: 'Copy code', copiedLabel: 'Copied' }
const DEFAULT_MERMAID_LABELS: MermaidLabels = {
  loading: 'Rendering diagram…',
  error: 'Could not render the Mermaid diagram; showing its source.',
}

export function safeExternal(value: string): string | undefined {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:' ? url.href : undefined
  } catch { return undefined }
}

function safeRemoteImage(value: string): string | undefined {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined
  } catch { return undefined }
}

function relativeDestination(value: string): boolean {
  return value !== '' && !/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/iu.test(value)
}

const schema = {
  ...defaultSchema,
  tagNames: [...new Set([...(defaultSchema.tagNames ?? []), 'details', 'summary', 'figure', 'figcaption', 'kbd', 'mark', 'sub', 'sup'])],
  attributes: {
    ...defaultSchema.attributes,
    a: [...(defaultSchema.attributes?.a ?? []), 'title'],
    img: [...(defaultSchema.attributes?.img ?? []), 'alt', 'height', 'sizes', 'srcSet', 'title', 'width'],
    ol: [...(defaultSchema.attributes?.ol ?? []), 'start'],
    source: [...(defaultSchema.attributes?.source ?? []), 'type'],
    td: [...(defaultSchema.attributes?.td ?? []), 'align'],
    th: [...(defaultSchema.attributes?.th ?? []), 'align'],
  },
} satisfies Parameters<typeof rehypeSanitize>[0]

const HEADING_ID_PREFIX = 'plaza-md-'
const SANITIZE_ID_PREFIX = 'user-content-'
const ALERT_PATTERN = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\r?\n|$)/iu
const EMOJI_PATTERN = /:([a-z0-9_+-]+):/gu
const HEADING_ANCHOR_ICON = 'm7.775 3.275 1.25-1.25a3.5 3.5 0 1 1 4.95 4.95l-2.5 2.5a3.5 3.5 0 0 1-4.95 0 .751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018 1.998 1.998 0 0 0 2.83 0l2.5-2.5a2.002 2.002 0 0 0-2.83-2.83l-1.25 1.25a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042Zm-4.69 9.64a1.998 1.998 0 0 0 2.83 0l1.25-1.25a.751.751 0 0 1 1.042.018.751.751 0 0 1 .018 1.042l-1.25 1.25a3.5 3.5 0 1 1-4.95-4.95l2.5-2.5a3.5 3.5 0 0 1 4.95 0 .751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018 1.998 1.998 0 0 0-2.83 0l-2.5 2.5a1.998 1.998 0 0 0 0 2.83Z'

const ALERT_ICONS = {
  note: {
    name: 'info',
    path: 'M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z',
  },
  tip: {
    name: 'light-bulb',
    path: 'M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z',
  },
  important: {
    name: 'report',
    path: 'M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
  },
  warning: {
    name: 'alert',
    path: 'M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
  },
  caution: {
    name: 'stop',
    path: 'M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z',
  },
} as const

type AlertKind = keyof typeof ALERT_ICONS

const ALERT_TITLES: Record<AlertKind, string> = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution',
}

interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

function visitHast(node: HastNode, visitor: (node: HastNode) => void): void {
  visitor(node)
  node.children?.forEach(child => visitHast(child, visitor))
}

function hastText(node: HastNode): string {
  if (node.type === 'text') return node.value ?? ''
  return node.children?.map(hastText).join('') ?? ''
}

function headingSlug(text: string): string {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replace(/ /g, '-')
}

function decodeFragment(value: string): string {
  try { return decodeURIComponent(value) } catch { return value }
}

function rehypeReadmeAnchors() {
  return (input: unknown) => {
    const tree = input as HastNode
    const usedIds = new Set<string>()
    const authoredAnchors = new Map<string, string>()
    const generated = new Map<string, string>()
    const claimedSlugs = new Set<string>()

    visitHast(tree, node => {
      if (node.type !== 'element') return
      for (const key of ['id', 'name']) {
        const value = node.properties?.[key]
        if (typeof value !== 'string' || value === '') continue
        usedIds.add(value)
        const authored = value.startsWith(SANITIZE_ID_PREFIX) ? value.slice(SANITIZE_ID_PREFIX.length) : value
        if (!authoredAnchors.has(authored)) authoredAnchors.set(authored, value)
      }
    })

    visitHast(tree, node => {
      if (node.type !== 'element' || !node.tagName || !/^h[1-6]$/u.test(node.tagName)) return
      const properties = node.properties ?? (node.properties = {})
      if (typeof properties.id === 'string' && properties.id !== '') return
      const base = headingSlug(hastText(node)) || 'section'
      let slug = base
      for (let n = 1; claimedSlugs.has(slug); n += 1) slug = `${base}-${n}`
      claimedSlugs.add(slug)
      let id = HEADING_ID_PREFIX + slug
      for (let n = 1; usedIds.has(id); n += 1) id = `${HEADING_ID_PREFIX + slug}-${n}`
      properties.id = id
      usedIds.add(id)
      generated.set(slug, id)
    })

    visitHast(tree, node => {
      if (node.type !== 'element' || node.tagName !== 'a') return
      const href = node.properties?.href
      if (typeof href !== 'string' || !href.startsWith('#') || href.length === 1) return
      const fragment = decodeFragment(href.slice(1))
      const target = authoredAnchors.get(fragment) ?? generated.get(fragment)
      if (target !== undefined) node.properties = { ...node.properties, href: `#${target}` }
    })

    visitHast(tree, node => {
      if (node.type !== 'element' || !node.tagName || !/^h[1-6]$/u.test(node.tagName)) return
      const id = node.properties?.id
      if (typeof id !== 'string' || id === '') return
      const className = node.properties?.className
      if (Array.isArray(className) && className.includes('sr-only')) return
      node.children = [
        {
          type: 'element',
          tagName: 'a',
          properties: {
            href: `#${id}`,
            className: ['plaza-heading-anchor'],
            ariaHidden: 'true',
            tabIndex: -1,
          },
          children: [
            {
              type: 'element',
              tagName: 'svg',
              properties: {
                className: ['octicon', 'octicon-link'],
                viewBox: '0 0 16 16',
                width: '16',
                height: '16',
                ariaHidden: 'true',
              },
              children: [{ type: 'element', tagName: 'path', properties: { d: HEADING_ANCHOR_ICON }, children: [] }],
            },
          ],
        },
        ...(node.children ?? []),
      ]
    })
  }
}

function rehypeGithubAlerts() {
  return (input: unknown) => {
    const tree = input as HastNode
    const topLevel = tree.children
    if (topLevel === undefined) return

    for (const node of topLevel) {
      if (node.type !== 'element' || node.tagName !== 'blockquote') continue
      const body = node.children
      if (body === undefined) continue
      let index = 0
      while (index < body.length) {
        const child = body[index]!
        if (child.type === 'text' && (child.value ?? '').trim() === '') index += 1
        else break
      }
      const first = body[index]
      if (first?.type !== 'element' || first.tagName !== 'p') continue
      const lead = first.children?.[0]
      if (lead?.type !== 'text') continue
      const match = ALERT_PATTERN.exec(lead.value ?? '')
      if (match === null) continue

      const kind = match[1]!.toLowerCase() as AlertKind
      const rest = (lead.value ?? '').slice(match[0].length)
      if (rest === '') first.children!.shift()
      else lead.value = rest
      const content = first.children!.length === 0 ? body.slice(index + 1) : body.slice(index)
      const icon = ALERT_ICONS[kind]
      const title: HastNode = {
        type: 'element',
        tagName: 'p',
        properties: { className: ['markdown-alert-title'] },
        children: [
          {
            type: 'element',
            tagName: 'svg',
            properties: {
              className: ['octicon', `octicon-${icon.name}`, 'mr-2'],
              viewBox: '0 0 16 16',
              version: '1.1',
              width: '16',
              height: '16',
              ariaHidden: 'true',
            },
            children: [{ type: 'element', tagName: 'path', properties: { d: icon.path }, children: [] }],
          },
          { type: 'text', value: ALERT_TITLES[kind] },
        ],
      }
      node.tagName = 'div'
      node.properties = { className: ['markdown-alert', `markdown-alert-${kind}`] }
      node.children = [title, ...content]
    }
  }
}

function emojiText(value: string): HastNode[] | undefined {
  EMOJI_PATTERN.lastIndex = 0
  const nodes: HastNode[] = []
  let last = 0
  let replaced = false
  for (let match = EMOJI_PATTERN.exec(value); match !== null; match = EMOJI_PATTERN.exec(value)) {
    const emoji = EMOJI_SHORTCODES.get(match[1]!)
    if (emoji === undefined) continue
    if (match.index > last) nodes.push({ type: 'text', value: value.slice(last, match.index) })
    nodes.push({ type: 'text', value: emoji })
    last = match.index + match[0].length
    replaced = true
  }
  if (!replaced) return undefined
  if (last < value.length) nodes.push({ type: 'text', value: value.slice(last) })
  return nodes
}

function remarkGithubEmoji() {
  return (input: unknown) => {
    const tree = input as HastNode
    const replace = (node: HastNode): void => {
      if (node.children === undefined) return
      const children: HastNode[] = []
      for (const child of node.children) {
        if (child.type === 'text') {
          const replaced = emojiText(child.value ?? '')
          if (replaced === undefined) children.push(child)
          else children.push(...replaced)
          continue
        }
        if (child.type !== 'code' && child.type !== 'inlineCode' && child.type !== 'html') replace(child)
        children.push(child)
      }
      node.children = children
    }
    replace(tree)
  }
}

function resolveSrcSet(value: unknown, resolveImage: (path: string) => string | undefined): string | undefined {
  const source = Array.isArray(value) ? value.join(', ') : typeof value === 'string' ? value : undefined
  if (source === undefined) return undefined
  const resolved = source.split(',').flatMap(candidate => {
    const match = /^\s*(\S+)(\s+.+?)?\s*$/u.exec(candidate)
    if (match === null) return []
    const [, url, descriptor = ''] = match
    if (url === undefined) return []
    if (!relativeDestination(url)) {
      const remote = safeRemoteImage(url)
      return remote === undefined ? [] : [`${remote}${descriptor}`]
    }
    const image = resolveImage(url)
    return image === undefined ? [] : [`${image}${descriptor}`]
  })
  return resolved.length === 0 ? undefined : resolved.join(', ')
}

function markdownLink(props: ComponentPropsWithoutRef<'a'> & { readonly children?: ReactNode }) {
  const { children, href, ...rest } = props
  if (typeof href === 'string' && href.startsWith('#')) {
    return (
      <a
        {...rest}
        href={href}
        onClick={event => {
          event.preventDefault()
          const id = decodeFragment(href.slice(1))
          const container = event.currentTarget.closest('.plaza-markdown')
          const target = container === null
            ? undefined
            : [...container.querySelectorAll('[id], [name]')].find(element => element.id === id || element.getAttribute('name') === id)
          target?.scrollIntoView({ block: 'start', behavior: 'smooth' })
        }}
      >
        {children}
      </a>
    )
  }
  const safe = typeof href === 'string' ? safeExternal(href) : undefined
  if (safe === undefined) return <a {...rest}>{children}</a>
  return (
    <a {...rest} href={safe} target="_blank" rel="noopener noreferrer">
      {children} <span className="plaza-external-mark" aria-hidden="true">↗</span>
    </a>
  )
}

const REMARK_PLUGINS: NonNullable<Options['remarkPlugins']> = [remarkGfm, remarkMath, remarkGithubEmoji]
const REHYPE_PLUGINS: NonNullable<Options['rehypePlugins']> = [rehypeRaw, [rehypeSanitize, schema], rehypeKatex, rehypeGithubAlerts, rehypeReadmeAnchors]

export const Markdown = React.memo(function Markdown({ source, resolveImage, resolveLink, codeLabels = DEFAULT_CODE_LABELS, mermaidLabels = DEFAULT_MERMAID_LABELS }: {
  readonly source: string
  readonly resolveImage: (path: string) => string | undefined
  readonly resolveLink?: ((path: string) => string | undefined) | undefined
  readonly codeLabels?: MarkdownCodeLabels | undefined
  readonly mermaidLabels?: MermaidLabels | undefined
}) {
  const transformUrl = useCallback<UrlTransform>((url, key, node) => {
    if (node.tagName === 'img' && key === 'src') {
      if (relativeDestination(url)) return resolveImage(url) ?? ''
      return safeRemoteImage(url) ?? ''
    }
    if ((node.tagName === 'img' || node.tagName === 'source') && key.toLowerCase() === 'srcset') return url
    if (node.tagName === 'a' && key === 'href') {
      if (url.startsWith('#')) return url
      const external = safeExternal(url)
      if (external !== undefined) return external
      if (!relativeDestination(url)) return ''
      const resolved = resolveLink?.(url)
      return resolved === undefined ? '' : safeExternal(resolved) ?? ''
    }
    return ''
  }, [resolveImage, resolveLink])
  const components = useMemo<Components>(() => ({
    a: ({ node: _node, ...props }) => markdownLink(props),
    pre: ({ node, children }) => {
      const first = node?.children[0]
      return first?.type === 'element' && first.tagName === 'code' ? <>{children}</> : <pre>{children}</pre>
    },
    code: ({ node: _node, className, children, ...props }) => {
      const language = /(?:^|\s)language-([^\s]+)/u.exec(className ?? '')?.[1]?.toLowerCase()
      const text = String(children)
      if (language === undefined && !text.endsWith('\n')) return <code className={className} {...props}>{children}</code>
      const code = text.endsWith('\n') ? text.slice(0, -1) : text
      return language === 'mermaid'
        ? <MermaidBlock code={code} labels={mermaidLabels} codeLabels={codeLabels} />
        : <FenceCodeBlock lang={language} code={code} streaming={false} labels={codeLabels} />
    },
    img: ({ node: _node, ...props }) => props.src
      ? (
          <img
            {...props}
            alt={props.alt ?? ''}
            srcSet={resolveSrcSet(props.srcSet, resolveImage)}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
          />
        )
      : null,
    source: ({ node: _node, ...props }) => {
      const srcSet = resolveSrcSet(props.srcSet, resolveImage)
      return srcSet === undefined ? null : <source {...props} srcSet={srcSet} />
    },
  }), [resolveImage, resolveLink, codeLabels, mermaidLabels])
  return (
    <div className="plaza-markdown">
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={components}
        urlTransform={transformUrl}
      >
        {source}
      </ReactMarkdown>
    </div>
  )
})
