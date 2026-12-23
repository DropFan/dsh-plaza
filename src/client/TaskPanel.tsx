import React, { useState, useSyncExternalStore } from 'react'
import type { LocaleKey } from './locales.js'
import { isActiveTask, type PlazaTask, type PlazaTaskCenter, type TaskPhase } from './tasks.js'

type Translate = (key: LocaleKey, params?: Record<string, string | number>) => string

interface TaskPanelProps {
  readonly center: PlazaTaskCenter
  readonly t: Translate
  readonly onOpen: (name: string) => void
}

const PHASE_LABELS: Record<TaskPhase, LocaleKey> = {
  installing: 'tasksInstalling',
  cancelling: 'tasksCancelling',
  applying: 'tasksApplying',
  restoring: 'tasksRestoring',
  done: 'tasksDone',
  failed: 'tasksFailed',
  cancelled: 'tasksCancelled',
  unknown: 'tasksUnknown',
}

function taskName(task: PlazaTask): string {
  return task.title ?? task.name
}

export function TaskPanel({ center, t, onOpen }: TaskPanelProps) {
  const snapshot = useSyncExternalStore(center.subscribe, center.getSnapshot, center.getSnapshot)
  const [open, setOpen] = useState(false)
  const [logId, setLogId] = useState<string | null>(null)

  if (snapshot.tasks.length === 0) return null

  return <section className="plaza-tasks" aria-label={t('tasks')}>
    <button type="button" className="plaza-tasks-toggle" aria-expanded={open} aria-controls="plaza-tasks-panel" onClick={() => setOpen(value => !value)}>
      {t('tasksCount', { count: snapshot.tasks.length })}
    </button>
    {open && <div id="plaza-tasks-panel" className="plaza-tasks-panel">
      <p className="plaza-tasks-note">{t('tasksNote')}</p>
      <ul className="plaza-tasks-list">{snapshot.tasks.map(task => {
        const name = taskName(task)
        const active = isActiveTask(task)
        const logOpen = logId === task.id
        return <li key={task.id}>
          <div className="plaza-task-heading">
            <strong>{name}</strong>
            <span className="plaza-badge">{t(task.kind === 'update' ? 'tasksUpdate' : 'tasksInstall')}</span>
            <span className="plaza-badge">{t(PHASE_LABELS[task.phase])}</span>
          </div>
          <span className="plaza-package">{task.name}</span>
          <div className="plaza-task-versions">
            {task.kind === 'update' && task.from !== undefined ? `${task.from} → ${task.to}` : task.to}
            {task.attempt !== undefined && <span>{t('tasksAttempt', task.attempt)}</span>}
          </div>
          {task.restartRequired && <small className="plaza-task-warning">{t('tasksRestartRequired')}</small>}
          {task.application === 'overridden' && <small className="plaza-task-warning">{t('tasksOverridden')}</small>}
          {task.restored && <small className="plaza-task-warning">{t('tasksRestored')}</small>}
          {task.cancelRequested && task.phase === 'installing' && <small>{t('tasksCancelRequested')}</small>}
          {task.cancelTooLate && <small className="plaza-task-warning">{t('tasksCancelTooLate')}</small>}
          {task.connectionLost && <small className="plaza-task-warning">{t('tasksConnectionLost')}</small>}
          {task.message !== undefined && <small className="plaza-task-error">{task.message === 'restore-unconfirmed' ? t('tasksRestoreUnconfirmed') : task.message}</small>}
          <div className="plaza-task-actions">
            {task.phase === 'installing' && !task.connectionLost && !task.cancelRequested && <button type="button" className="plaza-action" onClick={() => void center.cancel(task.id)}>{t('tasksCancel')}</button>}
            {(task.connectionLost || task.phase === 'unknown') && <button type="button" className="plaza-action" onClick={() => center.retry(task.id)}>{t('tasksRetry')}</button>}
            {(task.logs.length > 0 || task.logTruncated || active) && <button type="button" className="plaza-action" aria-expanded={logOpen} aria-controls={`plaza-task-log-${task.id}`} onClick={() => setLogId(logOpen ? null : task.id)}>{t(logOpen ? 'tasksHideLog' : 'tasksShowLog')}</button>}
            {(task.phase === 'done' || task.restored) && <button type="button" className="plaza-action" onClick={() => onOpen(task.name)}>{t('tasksOpen')}</button>}
            {!active && <button type="button" className="plaza-action" onClick={() => { if (logOpen) setLogId(null); center.dismiss(task.id) }}>{t('tasksDismiss')}</button>}
          </div>
          {logOpen && <div id={`plaza-task-log-${task.id}`} className="plaza-task-log-wrap">
            {task.logTruncated && <small className="plaza-task-warning">{t('tasksLogTruncated')}</small>}
            {task.logs.length === 0
              ? <p>{t('tasksNoLog')}</p>
              : <pre className="plaza-task-log" tabIndex={0} aria-label={t('tasksLogLabel', { name })}>{task.logs}</pre>}
          </div>}
        </li>
      })}</ul>
    </div>}
  </section>
}
