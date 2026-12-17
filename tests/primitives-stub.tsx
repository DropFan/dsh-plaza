import React from 'react'

interface MarkdownCodeLabels {
  readonly copyLabel: string
  readonly copiedLabel: string
}

interface FenceCodeBlockProps {
  readonly lang?: string | undefined
  readonly code: string
  readonly streaming: boolean
  readonly labels: MarkdownCodeLabels
}

// Vitest runs without DSH's browser module loader; keep a minimal DOM stand-in.
export function FenceCodeBlock({ lang, code, labels }: FenceCodeBlockProps): React.ReactElement {
  return (
    <div className="md-code-block" data-testid="code-block" data-copy-label={labels.copyLabel}>
      <pre><code className={lang === undefined ? undefined : `language-${lang}`}>{code}</code></pre>
    </div>
  )
}
