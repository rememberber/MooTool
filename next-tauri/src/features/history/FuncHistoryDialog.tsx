import { Copy, Search, Trash2, X } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { localDataApi } from '../../platform/api/localDataApi'
import { clipboardApi } from '../../platform/api/clipboardApi'
import type { FuncHistoryRecord } from '../../platform/contracts/localData'
import { toProductError } from '../../shared/errors'
import { funcHistoryMessages } from './funcHistoryMessages'
import './funcHistoryDialog.css'

type Feedback = { kind: 'copied' } | { kind: 'error'; message: string }

export function FuncHistoryDialog({ funcType, onClose, onApply }: {
  funcType: string
  onClose: () => void
  onApply: (record: FuncHistoryRecord) => void
}) {
  const { locale, t } = useLocalizedMessages(funcHistoryMessages)
  const [records, setRecords] = useState<FuncHistoryRecord[]>([])
  const [query, setQuery] = useState('')
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [mutating, setMutating] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [feedback, setFeedback] = useState<Feedback>()
  const busy = loading || mutating

  useEffect(() => {
    let disposed = false
    setLoading(true)
    const timer = window.setTimeout(async () => {
      try {
        const next = await localDataApi.listFuncHistory(funcType, query)
        if (!disposed) setRecords(next)
      } catch (cause) {
        if (!disposed) {
          setRecords([])
          setFeedback({ kind: 'error', message: toProductError(cause).message })
        }
      } finally {
        if (!disposed) setLoading(false)
      }
    }, 120)
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [funcType, query, revision])

  useEffect(() => {
    if (feedback?.kind !== 'copied') return
    const timer = window.setTimeout(() => setFeedback(undefined), 3200)
    return () => window.clearTimeout(timer)
  }, [feedback])

  async function copy(value: string): Promise<void> {
    try {
      await clipboardApi.writeText(value)
      setFeedback({ kind: 'copied' })
    } catch (cause) {
      setFeedback({ kind: 'error', message: toProductError(cause).message })
    }
  }

  async function mutate(operation: () => Promise<unknown>): Promise<void> {
    setMutating(true)
    setFeedback(undefined)
    try {
      await operation()
      setLoading(true)
      setRevision((current) => current + 1)
    } catch (cause) {
      setFeedback({ kind: 'error', message: toProductError(cause).message })
    } finally {
      setMutating(false)
    }
  }

  return (
    <HistoryDialogFrame title={t('title')} closeLabel={t('close')} onClose={onClose} footer={
      <>
        <button className="func-history-command func-history-command--danger" type="button" disabled={busy || records.length === 0} onClick={() => setConfirmOpen(true)}>
          <Trash2 size={14} />{t('clearAll')}
        </button>
        <button className="func-history-command" type="button" onClick={onClose}>{t('close')}</button>
      </>
    }>
      <div className="func-history-search">
        <Search size={15} />
        <input data-history-initial-focus aria-label={t('search')} value={query} placeholder={t('search')} onChange={(event) => {
          setLoading(true)
          setFeedback(undefined)
          setQuery(event.currentTarget.value)
        }} />
      </div>
      <div className="func-history-list" aria-busy={busy}>
        {records.length === 0 ? (
          <div className="func-history-empty">{loading ? t('loading') : t('empty')}</div>
        ) : records.map((record) => (
          <article className="func-history-item" key={record.id}>
            <button className="func-history-item__main" type="button" disabled={busy} onClick={() => {
              onApply(record)
              onClose()
            }}>
              <strong>{record.summary}</strong>
              <time dateTime={record.createTime.replace(' ', 'T')}>{new Date(record.createTime.replace(' ', 'T')).toLocaleString(locale)}</time>
              <span className="func-history-item__preview">{record.outputText || record.inputText}</span>
            </button>
            <div className="func-history-item__actions">
              <button className="func-history-icon" type="button" disabled={busy} aria-label={t('copyInput')} title={t('copyInput')} onClick={() => void copy(record.inputText)}><Copy size={14} /></button>
              <button className="func-history-icon" type="button" disabled={busy} aria-label={t('copyOutput')} title={t('copyOutput')} onClick={() => void copy(record.outputText)}><Copy size={14} /></button>
              <button className="func-history-icon" type="button" disabled={busy} aria-label={t('delete')} title={t('delete')} onClick={() => void mutate(() => localDataApi.deleteFuncHistory(record.id))}><Trash2 size={14} /></button>
            </div>
          </article>
        ))}
      </div>
      {feedback?.kind === 'error' && <p className="func-history-error" role="alert">{feedback.message}</p>}
      {feedback?.kind === 'copied' && <p className="func-history-copy-notice" role="status">{t('copied')}</p>}

      {confirmOpen && (
        <HistoryDialogFrame compact title={t('confirm')} closeLabel={t('close')} onClose={() => setConfirmOpen(false)} footer={
          <>
            <button className="func-history-command" type="button" data-history-initial-focus onClick={() => setConfirmOpen(false)}>
              {t('cancel')}
            </button>
            <button className="func-history-command func-history-command--danger" type="button" onClick={() => {
              setConfirmOpen(false)
              void mutate(() => localDataApi.clearFuncHistory(funcType))
            }}>{t('clearAll')}</button>
          </>
        }>
          <p className="func-history-confirm-text">{t('confirmClear')}</p>
        </HistoryDialogFrame>
      )}
    </HistoryDialogFrame>
  )
}

function HistoryDialogFrame({ title, closeLabel, onClose, footer, children, compact = false }: {
  title: string
  closeLabel: string
  onClose: () => void
  footer: ReactNode
  children: ReactNode
  compact?: boolean
}) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-history-initial-focus]')?.focus({ preventScroll: true })
    return () => {
      dialog.close()
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])

  return (
    <dialog ref={dialogRef} className={compact ? 'func-history-dialog func-history-dialog--compact' : 'func-history-dialog'}
      role="dialog" aria-modal="true" aria-labelledby={titleId}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key !== 'Tab' || event.defaultPrevented) return
        const dialog = event.currentTarget
        const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)'))
          .filter((element) => element.closest('dialog') === dialog && element.getClientRects().length > 0)
        const first = controls[0]
        const last = controls.at(-1)
        if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
          event.preventDefault()
          const next = event.shiftKey ? last : first
          next?.focus()
        }
      }}
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}>
      <header className="func-history-dialog__header">
        <h2 id={titleId}>{title}</h2>
        <button className="func-history-icon func-history-dialog__close" type="button" aria-label={`${closeLabel} ${title}`} onClick={onClose}><X size={16} /></button>
      </header>
      <div className="func-history-dialog__body">{children}</div>
      <footer className="func-history-dialog__footer">{footer}</footer>
    </dialog>
  )
}
