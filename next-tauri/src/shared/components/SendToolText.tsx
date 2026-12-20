import { Braces, NotebookPen, Send } from 'lucide-react'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../../app/i18n'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { productToolCatalog } from '../../app/toolCatalog'
import { commandPaletteMessages } from '../../features/search/commandPaletteMessages'
import { useSettings } from '../../features/settings/SettingsProvider'
import { importWorkspaceText, toolTextLimit, type ImportedFileTool } from '../../platform/api/externalFilesApi'
import { ToolDialog } from '../ToolDialog'

export type ToolTextSource = 'encode' | 'crypto' | 'reformat' | 'http' | 'protobuf' | 'config'

export function SendToolText({ source, value, label }: { source: ToolTextSource; value: string; label?: string }) {
  const { t } = useLocalizedMessages(commandPaletteMessages)
  const { toolTitle } = useI18n()
  const { settings } = useSettings()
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

  async function send(kind: ImportedFileTool) {
    if (!snapshot || busy) return
    setBusy(true)
    setFailed(false)
    try {
      const { content } = snapshot
      const noteTitle = toolTitle(productToolCatalog.find(tool => tool.id === source)!)
      await importWorkspaceText(kind === 'json' ? { kind, content }
        : { kind, title: noteTitle, content, syntax: 'text/plain' }, settings, 'tool')
      setSnapshot(null)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return <>
    <button type="button" className="tool-dialog-icon send-tool-text" aria-label={label ? `${title} · ${label}` : title}
      title={tooLarge ? t('toolText.tooLarge') : title} disabled={tooLarge || !value.trim()} onClick={(event) => {
        event.currentTarget.focus({ preventScroll: true })
        preview()
      }}><Send size={13} /></button>
    {snapshot && createPortal(
      <ToolDialog title={title} closeLabel={t('toolText.close')} width={480} onClose={() => { if (!busy) setSnapshot(null) }}
        footer={<>
          <button className="tool-dialog-command" type="button" disabled={busy || !snapshot.json} onClick={() => void send('json')}><Braces size={15} />{t('fileOpen.json')}</button>
          <button className="tool-dialog-command" type="button" disabled={busy} onClick={() => void send('quick-note')}><NotebookPen size={15} />{t('fileOpen.quickNote')}</button>
        </>}>
        <p className="tool-dialog-message">{t('toolText.detail')}</p>
        <pre className="tool-text-preview">{snapshot.content.slice(0, 500)}{snapshot.content.length > 500 ? '…' : ''}</pre>
        {failed ? <p role="alert" className="tool-dialog-error">{t('importFailed')}</p>
          : !snapshot.json && <p className="tool-dialog-message">{t('toolText.invalidJson')}</p>}
      </ToolDialog>, document.body)}
  </>
}
