import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { LocalizedText } from '@deepseek-ai/dsh-package-manifest'
import { ATTENTION_KINDS, readAttention, type AttentionKind, type AttentionRemote, type AttentionReport } from './attention.js'
import type { ClientContext } from './contracts.js'
import type { LocaleKey } from './locales.js'

type Status = 'loading' | 'ready' | 'error'
type Translate = (key: LocaleKey, params?: Record<string, string | number>) => string

interface AttentionPanelProps {
  readonly ctx: ClientContext
  readonly t: Translate
  readonly onOpen: (name: string) => void
}

const KIND_LABELS: Record<AttentionKind, LocaleKey> = {
  failure: 'attentionFailure',
  update: 'attentionUpdate',
  disabled: 'attentionDisabled',
  restricted: 'attentionRestricted',
}

function reasonLabel(reason: string, t: Translate): string {
  if (reason === 'management-required') return t('attentionManagementRequired')
  if (reason === 'unaddressable') return t('attentionUnaddressable')
  return reason
}

function attentionName(ctx: ClientContext, item: AttentionReport['items'][number], t: Translate): string {
  if (item.title === undefined) return item.name
  const resolved = ctx.locale.resolveText(item.title as LocalizedText)
  return resolved || item.name
}

export function AttentionPanel({ ctx, t, onOpen }: AttentionPanelProps) {
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<AttentionKind | null>(null)
  const [report, setReport] = useState<AttentionReport | null>(null)
  const [status, setStatus] = useState<Status>('loading')
  const request = useRef(0)

  const check = useCallback(async () => {
    const current = ++request.current
    setStatus('loading')
    const next = await readAttention(ctx.remote.pluginManager as unknown as AttentionRemote)
    if (current !== request.current) return
    if (next === null) { setStatus('error'); return }
    setReport(next)
    setStatus('ready')
    // Cordis returns a new traced proxy on each property read; only ctx is stable.
  }, [ctx])

  useEffect(() => {
    void check()
    const disposers = [
      ctx.remote.$on('plugin-manager/changed', () => { void check() }),
      ctx.on('connection/reset' as never, () => { void check() }),
    ]
    return () => {
      request.current++
      for (const dispose of disposers) dispose()
    }
    // Re-subscribe if the remote or its context is replaced, not on every render.
  }, [check, ctx])

  const total = report?.items.length ?? 0
  const label = report !== null
    ? total === 0 ? t('attentionClear') : t('attentionCount', { count: total })
    : t('attention')
  const shown = report === null ? [] : kind === null ? report.items : report.items.filter(item => item.kind === kind)

  return <section className="plaza-attention">
    <button type="button" className="plaza-attention-toggle" aria-expanded={open} aria-controls="plaza-attention-panel" onClick={() => setOpen(value => !value)}>
      {label}
    </button>
    {open && <div id="plaza-attention-panel" className="plaza-attention-panel" aria-busy={status === 'loading'}>
      <div className="plaza-attention-copy">
        <p className="plaza-attention-note">{t('attentionNote')}</p>
        {status === 'error' && <p className="plaza-attention-error" role="alert">{t('attentionError')} <button type="button" onClick={() => void check()}>{t('retry')}</button></p>}
        {report?.partial === true && <p className="plaza-attention-warning">{t('attentionPartial')}</p>}
      </div>
      {report !== null && <div className="plaza-attention-filters" role="group" aria-label={t('attentionKinds')}>
        <button type="button" aria-pressed={kind === null} onClick={() => setKind(null)}>{t('attentionAllKinds', { count: total })}</button>
        {ATTENTION_KINDS.map(item => report.counts[item] === 0 ? null : <button type="button" key={item} aria-pressed={kind === item} onClick={() => setKind(item)}>{t(KIND_LABELS[item])} {report.counts[item]}</button>)}
      </div>}
      {status === 'loading' && report === null && <p className="plaza-attention-loading">{t('attentionChecking')}</p>}
      {status === 'ready' && report !== null && shown.length === 0 && <p className="plaza-attention-empty">{t('attentionClear')}</p>}
      {shown.length > 0 && <ul className="plaza-attention-list">{shown.map(item => <li key={item.id}>
        <div>
          <div className="plaza-attention-title"><strong>{attentionName(ctx, item, t)}</strong><span className="plaza-badge">{t(KIND_LABELS[item.kind])}</span></div>
          <span className="plaza-package">{item.name}</span>
          {item.missing === true && <small>{t('attentionMissing')}</small>}
          {item.message !== undefined && <small>{item.message}</small>}
          {item.version !== undefined && <small>{t('attentionAvailable', { version: item.version })}</small>}
          {item.readOnlyReason !== undefined && <small>{t('attentionReadOnly', { reason: reasonLabel(item.readOnlyReason, t) })}</small>}
          {item.overrides !== undefined && <small>{t('attentionOverrides', { count: item.overrides })}</small>}
        </div>
        {item.openable && <button type="button" className="plaza-action" onClick={() => onOpen(item.name)}>{t('attentionOpen')}</button>}
      </li>)}</ul>}
    </div>}
  </section>
}
