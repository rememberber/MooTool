import { CheckCircle2, Circle, Copy, Eye, EyeOff, RotateCcw, Search, Trash2, TriangleAlert, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { toolCatalog } from '../../app/toolCatalog'
import { useI18n } from '../../app/i18n'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { useHistoryApi } from './useOperationHistory'
import { clipboardApi } from '../../platform/api/clipboardApi'
import type { OperationHistory, OperationStatus } from '../../platform/contracts/history'
import { errorMessage } from '../../shared/errors'
import { useDesktopDialog } from '../../shared/DesktopDialogProvider'
import { historyMessages } from './historyMessages'

export function HistoryPanel({ limit, onClose, onRestore, toolId }: {
  limit: number
  onClose: () => void
  onRestore: (entry: OperationHistory) => void
  toolId?: string
}) {
  const { toolTitle } = useI18n()
  const { locale, t } = useLocalizedMessages(historyMessages)
  const dialog = useDesktopDialog()
  const [items, setItems] = useState<OperationHistory[]>([])
  const [query, setQuery] = useState('')
  const [revealed, setRevealed] = useState<string | null>(null)
  useEffect(() => { setRevealed(null) }, [query, toolId])
  useEffect(() => {
    if (revealed === null) return
    const hide = () => setRevealed(null)
    const timer = window.setTimeout(hide, 30_000)
    window.addEventListener('blur', hide)
    return () => { window.clearTimeout(timer); window.removeEventListener('blur', hide) }
  }, [revealed])
  const [status, setStatus] = useState<OperationStatus | 'all'>('all')
  const [error, setError] = useState('')
  const historyApi = useHistoryApi()
  useEffect(() => {
    let disposed = false
    let revision = 0
    const load = async () => {
      const request = ++revision
      try {
        const records = await historyApi.list(limit)
        if (disposed || revision !== request) return
        setItems(records)
        setError('')
      } catch (cause) {
        if (!disposed && revision === request) setError(errorMessage(cause))
      }
    }
    setItems([])
    const subscription = historyApi.subscribe(() => void load())
    void subscription.catch(cause => {
      if (!disposed) setError(errorMessage(cause))
    }).finally(() => { if (!disposed) void load() })
    return () => {
      disposed = true
      void subscription.then(stop => stop()).catch(() => undefined)
    }
  }, [historyApi, limit])

  const visible = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase()
    return items.filter((item) => (!toolId || item.toolId === toolId) && (status === 'all' || item.status === status) && (!normalized || (item.toolId.toLowerCase() === 'crypto' ? [resolveToolTitle(item.toolId)] : [resolveToolTitle(item.toolId), item.action, item.summary]).some((value) => value.toLocaleLowerCase().includes(normalized))))
  }, [items, query, status, toolId, toolTitle, t])

  function resolveToolTitle(toolId: string): string {
    const tool = toolCatalog.find((candidate) => candidate.id === toolId)
    return tool ? toolTitle(tool) : toolId === 'system-data' ? t('tool.systemData') : toolId
  }

  async function clearHistory(): Promise<void> {
    if (await dialog.confirm(t('confirm.clear'), { dangerous: true })) {
      await historyApi.clear().catch(cause => setError(errorMessage(cause)))
    }
  }

  async function copyPayload(value: string): Promise<void> {
    try {
      await clipboardApi.writeText(value)
      setError('')
    } catch (cause) { setError(errorMessage(cause)) }
  }

  return (
    <div className="history-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <aside className="history-panel" role="dialog" aria-modal="true" aria-label={t('aria.dialog')}>
        <header><div><span className="eyebrow">LOCAL HISTORY</span><h2>{t('title')}</h2><p>{t('description')}</p></div><button type="button" aria-label={t('action.close')} onClick={onClose}><X /></button></header>
        <div className="history-toolbar"><label className="compound-field"><Search /><input autoFocus value={query} placeholder={t('search.placeholder')} onChange={(event) => setQuery(event.target.value)} /></label><select value={status} onChange={(event) => setStatus(event.target.value as OperationStatus | 'all')}><option value="all">{t('status.all')}</option><option value="info">{t('status.info')}</option><option value="success">{t('status.success')}</option><option value="error">{t('status.error')}</option></select><button type="button" disabled={!items.length} onClick={() => void clearHistory()}><Trash2 />{t('action.clear')}</button></div>
        <div className="history-list">{visible.length ? visible.map((item) => {
          const sensitive = item.toolId.toLowerCase() === 'crypto'
          const hidden = sensitive && revealed !== item.id
          const hasPayload = !hidden && Boolean(item.inputText || item.outputText)
          return <article key={item.id}>
            <StatusIcon status={item.status} />
            <div>
              <header><strong>{resolveToolTitle(item.toolId)}</strong><span>{hidden ? t('legacyHidden') : item.action}</span><time>{new Date(item.createdAt).toLocaleString(locale)}</time></header>
              <p>{hidden ? '••••••••' : item.summary || '—'}</p>
              {hasPayload && <div className="history-payload">
                {item.inputText && <section><header><span>{t('payload.input')}</span><button type="button" onClick={() => void copyPayload(item.inputText)}><Copy />{t('action.copy')}</button></header><pre>{item.inputText}</pre></section>}
                {item.outputText && <section><header><span>{t('payload.output')}</span><button type="button" onClick={() => void copyPayload(item.outputText)}><Copy />{t('action.copy')}</button></header><pre>{item.outputText}</pre></section>}
              </div>}
            </div>
            <div className="history-row-actions">
              {sensitive && <button type="button" aria-label={t(hidden ? 'reveal' : 'hide')} onClick={() => setRevealed(hidden ? item.id : null)}>{hidden ? <Eye /> : <EyeOff />}</button>}
              <button type="button" disabled={!hasPayload} aria-label={t('action.restore')} title={hasPayload ? t('action.restore') : t('payload.empty')} onClick={() => onRestore(item)}><RotateCcw /></button>
              <button type="button" aria-label={t('action.delete')} onClick={() => void historyApi.delete(item.id).catch(cause => setError(errorMessage(cause)))}><Trash2 /></button>
            </div>
          </article>
        }) : <div className="history-panel-empty">{t('empty')}</div>}</div>
        <footer><span>{t('footer.limit', { count: limit })}</span><span>{t('footer.count', { count: items.length })}</span>{error && <strong>{error}</strong>}</footer>
      </aside>
    </div>
  )
}

function StatusIcon({ status }: { status: OperationStatus }) {
  if (status === 'success') return <CheckCircle2 className="history-icon history-icon--success" />
  if (status === 'error') return <TriangleAlert className="history-icon history-icon--error" />
  return <Circle className="history-icon" />
}
