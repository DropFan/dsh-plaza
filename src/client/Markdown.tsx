import React, { type ComponentPropsWithoutRef, type ReactNode } from 'react'
import ReactMarkdown, { type Components, type UrlTransform } from 'react-markdown'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import remarkGfm from 'remark-gfm'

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
  tagNames: [...new Set([...(defaultSchema.tagNames ?? []), 'details', 'summary', 'figure', 'figcaption', 'kbd', 'sub', 'sup'])],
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

export function Markdown({ source, resolveImage, resolveLink }: {
  readonly source: string
  readonly resolveImage: (path: string) => string | undefined
  readonly resolveLink?: ((path: string) => string | undefined) | undefined
}) {
  const transformUrl: UrlTransform = (url, key, node) => {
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
  }
  const components: Components = {
    a: ({ node: _node, ...props }) => markdownLink(props),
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
  }
  return (
    <div className="plaza-markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeRaw, [rehypeSanitize, schema], rehypeReadmeAnchors]}
        components={components}
        urlTransform={transformUrl}
      >
        {source}
      </ReactMarkdown>
    </div>
  )
}
