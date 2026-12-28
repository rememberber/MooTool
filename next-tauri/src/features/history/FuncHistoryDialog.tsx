import { cryptoHistoryAllowed } from '../../platform/api/privacy'
import { useSettings } from '../settings/SettingsProvider'
import { Copy, Eye, EyeOff, Search, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { useWorkspaceData } from '../settings/useWorkspaceData'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { useProductImportRevision } from '../../platform/api/useProductImportRevision'
import type { FuncHistoryRecord } from '../../platform/contracts/localData'
import { ToolDialog } from '../../shared/ToolDialog'
import { toProductError } from '../../shared/errors'
import { funcHistoryMessages } from './funcHistoryMessages'
import './funcHistoryDialog.css'

type Feedback = { kind: 'copied' } | { kind: 'error'; message: string }

type HistoryProps = {
  funcType: string
  onClose: () => void
  onApply: (record: FuncHistoryRecord) => void
}

// Keep the filter with its tool while releasing records and import listeners on close.
export function FuncHistoryDialog({ open, ...props }: HistoryProps & { open: boolean }) {
  const [query, setQuery] = useState('')
  const { workspace } = useSettings()
  return open && workspace ? <HistoryWindow key={workspace.key} {...props} query={query} setQuery={setQuery} /> : null
}

function HistoryWindow({ funcType, onClose, onApply, query, setQuery }: HistoryProps & {
  query: string
  setQuery: (value: string) => void
}) {
  const localDataApi = useWorkspaceData()
  const { locale, t } = useLocalizedMessages(funcHistoryMessages)
  const [records, setRecords] = useState<FuncHistoryRecord[]>([])
  const [revision, setRevision] = useState(0)
  const importRevision = useProductImportRevision()
  const [loading, setLoading] = useState(true)
  const [mutating, setMutating] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [feedback, setFeedback] = useState<Feedback>()
  const busy = loading || mutating
  const [revealed, setRevealed] = useState<number | null>(null)
  useEffect(() => { setRevealed(null) }, [funcType, query, revision])
  useEffect(() => {
    if (revealed === null) return
    const hide = () => setRevealed(null)
    const timer = window.setTimeout(hide, 30_000)
    window.addEventListener('blur', hide)
    return () => { window.clearTimeout(timer); window.removeEventListener('blur', hide) }
  }, [revealed])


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
  }, [funcType, query, revision, importRevision])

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
    <ToolDialog title={t('title')} closeLabel={t('close')} onClose={onClose} footer={
      <>
        <button className="tool-dialog-command tool-dialog-command--danger tool-dialog-command--leading" type="button" disabled={busy || records.length === 0} onClick={() => setConfirmOpen(true)}>
          <Trash2 size={14} />{t('clearAll')}
        </button>
        <button className="tool-dialog-command" type="button" onClick={onClose}>{t('close')}</button>
      </>
    }>
      <div className="func-history-search">
        <Search size={15} />
        <input data-dialog-initial-focus aria-label={t('search')} value={query} placeholder={t('search')} onChange={(event) => {
          setLoading(true)
          setFeedback(undefined)
          setRevealed(null)
          setQuery(event.currentTarget.value)
        }} />
      </div>
      <div className="func-history-list" aria-busy={busy}>
        {records.length === 0 ? (
          <div className="func-history-empty">{loading ? t('loading') : t('empty')}</div>
        ) : records.map((record) => {
          const sensitive = !cryptoHistoryAllowed(record.funcType, record.extraData)
          const hidden = sensitive && revealed !== record.id
          return <article className="func-history-item" key={record.id}>
            <button className="func-history-item__main" type="button" disabled={busy || hidden} onClick={() => {
              onApply(record)
              onClose()
            }}>
              <strong>{hidden ? t('legacyHidden') : record.summary}</strong>
              <time dateTime={record.createTime.replace(' ', 'T')}>{new Date(record.createTime.replace(' ', 'T')).toLocaleString(locale)}</time>
              <span className="func-history-item__preview">{hidden ? '••••••••' : record.outputText || record.inputText}</span>
            </button>
            <div className="func-history-item__actions">
              {sensitive && <button className="tool-dialog-icon" type="button" aria-label={t(hidden ? 'reveal' : 'hide')} onClick={() => setRevealed(hidden ? record.id : null)}>{hidden ? <Eye size={14} /> : <EyeOff size={14} />}</button>}
              <button className="tool-dialog-icon" type="button" disabled={busy || hidden} aria-label={t('copyInput')} title={t('copyInput')} onClick={() => void copy(record.inputText)}><Copy size={14} /></button>
              <button className="tool-dialog-icon" type="button" disabled={busy || hidden} aria-label={t('copyOutput')} title={t('copyOutput')} onClick={() => void copy(record.outputText)}><Copy size={14} /></button>
              <button className="tool-dialog-icon" type="button" disabled={busy} aria-label={t('delete')} title={t('delete')} onClick={() => void mutate(() => localDataApi.deleteFuncHistory(record.id))}><Trash2 size={14} /></button>
            </div>
          </article>
        })}
      </div>
      {feedback?.kind === 'error' && <p className="func-history-error" role="alert">{feedback.message}</p>}
      {feedback?.kind === 'copied' && <p className="func-history-copy-notice" role="status">{t('copied')}</p>}

      {confirmOpen && (
        <ToolDialog width={420} title={t('confirm')} closeLabel={t('close')} onClose={() => setConfirmOpen(false)} footer={
          <>
            <button className="tool-dialog-command" type="button" data-dialog-initial-focus onClick={() => setConfirmOpen(false)}>
              {t('cancel')}
            </button>
            <button className="tool-dialog-command tool-dialog-command--danger" type="button" onClick={() => {
              setConfirmOpen(false)
              void mutate(() => localDataApi.clearFuncHistory(funcType))
            }}>{t('clearAll')}</button>
          </>
        }>
          <p className="tool-dialog-message">{t('confirmClear')}</p>
        </ToolDialog>
      )}
    </ToolDialog>
  )
}
