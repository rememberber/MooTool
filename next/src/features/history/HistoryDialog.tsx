import '@/shared/styles/privacy.css'
import { Copy, Eye, EyeOff, Search, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Dialog } from '@/shared/components/Dialog'
import type { FuncHistoryRecord } from '@/shared/contracts/history'
import { useSettings } from '@/features/settings/SettingsProvider'
import { shouldPersistToolHistory } from '@/shared/contracts/privacy'
import { useToast } from '@/shared/feedback/ToastProvider'
import { useDesktopDialog } from '@/shared/feedback/DesktopDialogProvider'
import { useI18n } from '@/shared/i18n/I18nProvider'

type HistoryDialogProps = {
  funcType: string
  open: boolean
  onClose: () => void
  onApply: (value: string) => void
  onApplyRecord?: (record: FuncHistoryRecord) => void
}

export function HistoryDialog({ funcType, open, onClose, onApply, onApplyRecord }: HistoryDialogProps) {
  const { language, t } = useI18n()
  const toast = useToast()
  const desktopDialog = useDesktopDialog()
  const [records, setRecords] = useState<FuncHistoryRecord[]>([])
  const [query, setQuery] = useState('')
  const [revealed, setRevealed] = useState<number | null>(null)
  const { settings } = useSettings()
  useEffect(() => { setRevealed(null) }, [open, query, funcType])
  useEffect(() => {
    if (revealed === null) return
    const timer = window.setTimeout(() => setRevealed(null), 30_000)
    const hide = () => setRevealed(null)
    window.addEventListener('blur', hide)
    return () => { window.clearTimeout(timer); window.removeEventListener('blur', hide) }
  }, [revealed])

  const load = useCallback(async () => {
    const nextRecords = await window.mootool.listHistory({ funcType, keyword: query })
    setRecords(nextRecords)
  }, [funcType, query])

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => { void load() }, 120)
    return () => window.clearTimeout(timer)
  }, [load, open])

  async function copy(value: string): Promise<void> {
    await navigator.clipboard.writeText(value)
    toast.success(t('json.notice.copied'))
  }

  async function deleteRecord(id: number): Promise<void> {
    await window.mootool.deleteHistory(id)
    await load()
  }

  async function clearAll(): Promise<void> {
    if (!await desktopDialog.confirm(t('history.confirmClear'), { confirmLabel: t('history.clearAll'), danger: true })) return
    await window.mootool.clearHistory(funcType)
    await load()
  }

  return (
    <Dialog
      title={t('history.title')}
      open={open}
      width={760}
      onClose={onClose}
      footer={(
        <button className="dialog-button dialog-button--danger" type="button" disabled={records.length === 0} onClick={() => { void clearAll() }}>
          <Trash2 size={14} />{t('history.clearAll')}
        </button>
      )}
    >
      {settings.privacy.privateMode && <p className="privacy-hint">{t('privacy.oldHistoryHint')}</p>}
      <div className="history-search">
        <Search size={15} />
        <input value={query} aria-label={t('history.search')} placeholder={t('history.search')} onChange={(event) => setQuery(event.target.value)} />
      </div>
      <div className="history-list">
        {records.length === 0 ? <div className="history-empty">{t('history.empty')}</div> : records.map((record) => {
          const hidden = !shouldPersistToolHistory(record) && revealed !== record.id
          return <article className="history-item" key={record.id}>
            <button className="history-item__main" type="button" disabled={hidden} onClick={() => { onApplyRecord ? onApplyRecord(record) : onApply(record.outputText || record.inputText); onClose() }}>
              <strong>{hidden ? t('privacy.crypto.legacy') : record.summary}</strong>
              <span>{new Date(record.createTime.replace(' ', 'T')).toLocaleString(language)}</span>
              <p>{hidden ? '••••••••' : record.outputText || record.inputText}</p>
            </button>
            <div className="history-item__actions">
              {!shouldPersistToolHistory(record) && <button className="icon-button" type="button" aria-label={t(hidden ? 'privacy.crypto.reveal' : 'privacy.crypto.hide')} onClick={() => setRevealed(hidden ? record.id : null)}>{hidden ? <Eye size={14} /> : <EyeOff size={14} />}</button>}
              <button className="icon-button" type="button" aria-label={t('history.copyInput')} disabled={hidden} onClick={() => { void copy(record.inputText) }}><Copy size={14} /></button>
              <button className="icon-button" type="button" aria-label={t('history.copyOutput')} disabled={hidden} onClick={() => { void copy(record.outputText) }}><Copy size={14} /></button>
              <button className="icon-button" type="button" aria-label={t('history.delete')} onClick={() => { void deleteRecord(record.id) }}><Trash2 size={14} /></button>
            </div>
          </article>
        })}
      </div>
    </Dialog>
  )
}
