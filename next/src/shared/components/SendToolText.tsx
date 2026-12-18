import { Braces, NotebookPen, Send } from 'lucide-react'
import { useState } from 'react'
import { toolTextLimit, type SendToolTextInput, type ToolTextSource } from '@/shared/contracts/commandPalette'
import { useI18n } from '@/shared/i18n/I18nProvider'
import { Dialog } from './Dialog'

export function SendToolText({ source, value, label }: { source: ToolTextSource; value: string; label?: string }) {
  const { t } = useI18n()
  const [snapshot, setSnapshot] = useState<{ content: string; json: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const title = t('toolText.send')
  const tooLarge = value.length > toolTextLimit

  function preview() {
    setFailed(false)
    let json = false
    try { JSON.parse(value); json = true } catch { /* Plain text can still be saved as a note. */ }
    setSnapshot({ content: value, json })
  }

  async function send(kind: SendToolTextInput['kind']) {
    if (!snapshot || busy) return
    setBusy(true)
    setFailed(false)
    try {
      await window.mootool.sendToolText({ source, kind, content: snapshot.content })
      setSnapshot(null)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button type="button" className="icon-button send-tool-text" aria-label={label ? `${title} · ${label}` : title}
        title={tooLarge ? t('toolText.tooLarge') : title} disabled={tooLarge || !value.trim()} onClick={preview}><Send size={13} /></button>
      <Dialog title={title} open={snapshot !== null} width={480} onClose={() => { if (!busy) setSnapshot(null) }}
        footer={<>
          <button className="dialog-button" type="button" disabled={busy || !snapshot?.json} onClick={() => void send('json')}><Braces size={15} />{t('fileOpen.json')}</button>
          <button className="dialog-button" type="button" disabled={busy} onClick={() => void send('quickNote')}><NotebookPen size={15} />{t('fileOpen.quickNote')}</button>
        </>}>
        <p>{t('toolText.detail')}</p>
        <pre className="tool-text-preview">{snapshot?.content.slice(0, 500)}{snapshot && snapshot.content.length > 500 ? '…' : ''}</pre>
        {failed ? <p role="alert" className="result-status--error">{t('app.command.importFailed')}</p>
          : !snapshot?.json && <p>{t('toolText.invalidJson')}</p>}
      </Dialog>
    </>
  )
}
