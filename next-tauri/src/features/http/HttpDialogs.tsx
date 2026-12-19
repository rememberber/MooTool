import { Import, Save, Search, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../../app/i18n'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { httpApi } from '../../platform/api/httpApi'
import type { HttpRequestHistory } from '../../platform/contracts/http'
import { ToolDialog } from '../../shared/ToolDialog'
import { toProductError } from '../../shared/errors'
import { httpMessages } from './httpMessages'
import { HttpToolError } from './httpTools'

export function SaveRequestDialog({ initialName, onClose, onSave }: {
  initialName: string
  onClose(): void
  onSave(name: string): Promise<void>
}) {
  const { t } = useLocalizedMessages(httpMessages)
  const { t: appText } = useI18n()
  const [name, setName] = useState(initialName)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    if (saving || !name.trim()) return
    setSaving(true)
    setError('')
    try {
      await onSave(name.trim())
      onClose()
    } catch (cause) {
      setError(cause instanceof HttpToolError ? t(`error.${cause.code}`, cause.values) : toProductError(cause).message)
      setSaving(false)
    }
  }

  return <ToolDialog width={420} title={t('prompt.requestName')} closeLabel={t('action.close')}
    onClose={() => { if (!saving) onClose() }} onSubmit={() => void submit()} footer={
      <>
        <button type="button" className="tool-dialog-command" disabled={saving} onClick={onClose}>{appText('dialog.cancel')}</button>
        <button type="submit" className="tool-dialog-command tool-dialog-command--primary" disabled={saving || !name.trim()}>
          <Save size={14} />{t('action.confirmSave')}
        </button>
      </>
    }>
    <label className="http-save-name">
      <span>{t('prompt.requestName')}</span>
      <input data-dialog-initial-focus value={name} disabled={saving}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => { setName(event.target.value); setError('') }} />
    </label>
    {error && <p role="alert" className="http-dialog-error">{error}</p>}
  </ToolDialog>
}

export function CurlImportDialog({ onClose, onImport }: {
  onClose(): void
  onImport(command: string): void
}) {
  const { t } = useLocalizedMessages(httpMessages)
  const { t: appText } = useI18n()
  const [command, setCommand] = useState('')
  const [error, setError] = useState<HttpToolError | string>()

  function submit(): void {
    if (!command.trim()) return
    try {
      onImport(command)
      onClose()
    } catch (cause) {
      setError(cause instanceof HttpToolError ? cause : toProductError(cause).message)
    }
  }

  return <ToolDialog width={720} title={t('action.importCurl')} closeLabel={t('action.close')} onClose={onClose} footer={
    <>
      <button className="tool-dialog-command" type="button" onClick={onClose}>{appText('dialog.cancel')}</button>
      <button className="tool-dialog-command tool-dialog-command--primary" type="button" disabled={!command.trim()} onClick={submit}>
        <Import size={14} />{t('action.import')}
      </button>
    </>
  }>
    <label className="http-curl-command">
      <span>{t('prompt.curl')}</span>
      <textarea data-dialog-initial-focus spellCheck={false} value={command} onChange={(event) => {
        setCommand(event.currentTarget.value)
        setError(undefined)
      }} />
    </label>
    {error && <p className="http-dialog-error" role="alert">{typeof error === 'string' ? error : t(`error.${error.code}`, error.values)}</p>}
  </ToolDialog>
}

export function HttpHistoryDialog({ importRevision, onClose, onApply }: {
  importRevision: number
  onClose(): void
  onApply(item: HttpRequestHistory, savedId: number | undefined): void
}) {
  const { t } = useLocalizedMessages(httpMessages)
  const { t: appText } = useI18n()
  const [items, setItems] = useState<HttpRequestHistory[]>([])
  const [query, setQuery] = useState('')
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [error, setError] = useState('')
  const inactive = loading || busy
  const applyRevision = useRef(0)

  useEffect(() => () => { applyRevision.current += 1 }, [])

  useEffect(() => {
    let disposed = false
    const timer = window.setTimeout(async () => {
      try {
        const rows = await httpApi.listHistory(query)
        if (!disposed) setItems(rows)
      } catch (cause) {
        if (!disposed) {
          setItems([])
          setError(toProductError(cause).message)
        }
      } finally {
        if (!disposed) setLoading(false)
      }
    }, 100)
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [query, revision, importRevision])

  async function mutate(action: () => Promise<unknown>): Promise<void> {
    setBusy(true)
    setError('')
    try {
      await action()
      setLoading(true)
      setRevision((value) => value + 1)
    } catch (cause) {
      setError(toProductError(cause).message)
    } finally {
      setBusy(false)
    }
  }

  async function apply(item: HttpRequestHistory): Promise<void> {
    const revision = ++applyRevision.current
    setBusy(true)
    setError('')
    try {
      const savedId = item.requestIdValue == null ? undefined
        : (await httpApi.listSaved()).find((saved) => saved.id === item.requestIdValue)?.id
      if (revision !== applyRevision.current) return
      onApply(item, savedId)
      onClose()
    } catch (cause) {
      if (revision === applyRevision.current) setError(toProductError(cause).message)
    } finally {
      if (revision === applyRevision.current) setBusy(false)
    }
  }

  const closeLabel = t('action.close')
  return <ToolDialog width={820} title={t('history.dialog')} closeLabel={closeLabel} onClose={onClose} footer={
    <>
      <button className="tool-dialog-command tool-dialog-command--danger tool-dialog-command--leading" type="button"
        disabled={inactive || !items.length} onClick={(event) => {
          event.currentTarget.focus()
          setConfirmOpen(true)
        }}>
        <Trash2 size={14} />{t('history.clearAll')}
      </button>
      <button className="tool-dialog-command" type="button" onClick={onClose}>{closeLabel}</button>
    </>
  }>
    <label className="http-history-search">
      <Search size={14} />
      <input data-dialog-initial-focus value={query} aria-label={t('history.search')} placeholder={t('history.search')} disabled={busy}
        onChange={(event) => {
          setLoading(true)
          setError('')
          setQuery(event.currentTarget.value)
        }} />
    </label>
    <div className="http-history-list" aria-busy={inactive}>
      {items.length ? items.map((item) => (
        <article key={item.id}>
          <button type="button" className="http-history-record" disabled={inactive} onClick={() => void apply(item)}>
            <strong><em>{item.method}</em>{item.title || item.url}</strong>
            <span>{item.status} · {item.costTime} ms · {item.createTime}</span>
            <small>{item.url}</small>
          </button>
          <button className="tool-dialog-icon" type="button" disabled={inactive} aria-label={t('history.delete')} title={t('history.delete')}
            onClick={() => void mutate(() => httpApi.deleteHistory(item.id))}><Trash2 size={14} /></button>
        </article>
      )) : !error && <p className="http-history-empty">{t(loading ? 'history.loading' : 'history.empty')}</p>}
    </div>
    {error && <p className="http-dialog-error" role="alert">{error}</p>}
    {confirmOpen && <ToolDialog width={420} title={appText('dialog.confirmTitle')} closeLabel={closeLabel}
      onClose={() => setConfirmOpen(false)} footer={
        <>
          <button className="tool-dialog-command" type="button" data-dialog-initial-focus onClick={() => setConfirmOpen(false)}>
            {appText('dialog.cancel')}
          </button>
          <button className="tool-dialog-command tool-dialog-command--danger" type="button" onClick={() => {
            setConfirmOpen(false)
            void mutate(() => httpApi.clearHistory())
          }}>{t('history.clearAll')}</button>
        </>
      }>
      <p className="tool-dialog-message">{t('history.clearConfirm')}</p>
    </ToolDialog>}
  </ToolDialog>
}
