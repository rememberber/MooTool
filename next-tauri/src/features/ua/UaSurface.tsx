import { ClipboardPaste, History, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocalizedMessages, type LocalizedMessageKey } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { useWorkspaceData } from '../settings/useWorkspaceData'
import { CodeEditor } from '../../shared/CodeEditor'
import { useToast } from '../../shared/ToastProvider'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { errorMessage } from '../../shared/errors'
import { contentFingerprint } from '../../shared/fingerprint'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { FuncHistoryDialog } from '../history/FuncHistoryDialog'
import { useOperationHistory } from '../history/useOperationHistory'
import { useOperationRestore } from '../history/operationRestore'
import { parseUserAgent, restoreUserAgent, uaPresets, UaToolError, type UaResult } from './uaTools'
import { uaMessages } from './uaMessages'
import './uaSurface.css'

type UaMessageKey = LocalizedMessageKey<typeof uaMessages>
type UaError = { key: UaMessageKey } | { raw: string }

const defaultUa = uaPresets[0][1]

export function UaSurface({ active = true }: { active?: boolean }) {
  const localDataApi = useWorkspaceData()
  const { t } = useLocalizedMessages(uaMessages)
  const [source, setSource] = useState<string>(defaultUa)
  const [preset, setPreset] = useState('')
  const [result, setResult] = useState<UaResult | null>(() => parseUserAgent(defaultUa))
  const [error, setError] = useState<UaError>()
  const [historyOpen, setHistoryOpen] = useState(false)
  const sourceRevision = useRef(0)
  const session = useMemo(() => ({
    digest: JSON.stringify({
      length: source.length,
      hash: contentFingerprint(source),
      browser: result?.browser ?? '',
      os: result?.os ?? '',
      deviceType: result?.deviceType ?? '',
      valid: !error
    }),
    summary: t('session.summary', {
      browser: result?.browser || t('value.unknown'),
      os: result?.os || t('value.unknown'),
      device: result?.deviceType || t('value.unknown')
    })
  }), [error, result, source, t])
  const { reportError } = useToolSessionReport('ua', session.digest, session.summary)
  const recordOperation = useOperationHistory('ua')
  const toast = useToast()
  const message = error && ('raw' in error ? error.raw : t(error.key))

  useEffect(() => {
    if (active && error && message) return toast({ tone: 'error', message })
  }, [active, error, message, toast])

  // A paste request from a previous visit must not replace the current editor.
  useEffect(() => () => { sourceRevision.current += 1 }, [active])

  function replaceSource(value: string, chosenPreset = ''): void {
    sourceRevision.current += 1
    setSource(value)
    setPreset(chosenPreset)
    setError(undefined)
  }

  function applyRecord(input: string, output: string): void {
    replaceSource(input)
    setResult(restoreUserAgent(input, output))
  }

  useOperationRestore('ua', (entry) => applyRecord(entry.inputText, entry.outputText))

  function analyze(): void {
    sourceRevision.current += 1
    try {
      const next = parseUserAgent(source)
      const output = JSON.stringify(next)
      setResult(next)
      setError(undefined)
      recordOperation(t('action.parse'), `${next.browser} · ${next.os} · ${next.deviceType}`, 'success', {
        inputText: source, outputText: output
      })
      void localDataApi.saveFuncHistory({
        funcType: 'uaParse',
        summary: t('title'),
        inputText: source,
        outputText: output,
        extraData: 'UaParse'
      }).catch(() => undefined)
    } catch (cause) {
      const reason = cause instanceof UaToolError ? t('error.empty') : errorMessage(cause)
      setError(cause instanceof UaToolError ? { key: 'error.empty' } : { raw: reason })
      recordOperation(t('action.parse'), reason, 'error', { inputText: source })
    }
  }

  async function paste(): Promise<void> {
    const revision = ++sourceRevision.current
    try {
      const text = await clipboardApi.readText()
      if (sourceRevision.current === revision) replaceSource(text)
    } catch {
      if (sourceRevision.current === revision) setError({ key: 'error.pasteFailed' })
    }
  }

  const rows = result ? [
    [t('fact.browser'), result.browser],
    [t('fact.browserVersion'), result.browserVersion],
    [t('fact.engine'), result.engine],
    [t('fact.engineVersion'), result.engineVersion],
    [t('fact.os'), result.os],
    [t('fact.osVersion'), result.osVersion],
    [t('fact.deviceType'), result.deviceType],
    [t('fact.deviceBrand'), result.deviceBrand],
    [t('fact.deviceModel'), result.deviceModel],
    [t('fact.mobile'), t(result.mobile ? 'value.yes' : 'value.no')],
    [t('fact.bot'), t(result.bot ? 'value.yes' : 'value.no')]
  ] : []

  return (
    <main className="conversion-workbench ua-workbench">
      <h1 className="visually-hidden">{t('title')}</h1>

      <ResizableColumns id="ua-parser" className="ua-workspace" defaultSizes={[0.9, 1.1]} minPaneWidths={[300, 300]}>
        <section className="ua-input-panel">
          <header className="ua-heading">
            <span>{t('input.label')}</span>
            <span className="ua-heading-space" data-tauri-drag-region aria-hidden="true" />
            <button className="ua-history-button" type="button" onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true })
              sourceRevision.current += 1
              setHistoryOpen(true)
            }}><History size={14} />{t('action.history')}</button>
          </header>
          <CodeEditor
            ariaLabel={t('input.label')}
            value={source}
            onChange={(value) => { if (value !== source) replaceSource(value) }}
            className="text-code-editor conversion-editor ua-editor"
          />
          <div className="ua-actions">
            <select aria-label={t('preset')} value={preset} onChange={(event) => {
              const value = event.currentTarget.value
              if (value) replaceSource(value, value)
              else setPreset('')
            }}>
              <option value="">{t('preset')}</option>
              {uaPresets.map(([label, value]) => <option key={label} value={value}>{label}</option>)}
            </select>
            <button className="tool-dialog-command" type="button" onClick={() => void paste()}><ClipboardPaste size={14} />{t('action.paste')}</button>
            <button className="tool-dialog-command" type="button" onClick={() => { replaceSource(''); setResult(null) }}><Trash2 size={14} />{t('action.clear')}</button>
            <button className="tool-dialog-command tool-dialog-command--primary" type="button" onClick={analyze}>{t('action.parse')}</button>
          </div>
        </section>
        <section className="ua-result-panel" aria-label={t('result.title')}>
          {rows.map(([label, value]) => (
            <div className="ua-result-row" key={label}><span>{label}</span><strong>{value || t('value.unknown')}</strong></div>
          ))}
        </section>
      </ResizableColumns>

      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
      <FuncHistoryDialog open={active && historyOpen} funcType="uaParse" onClose={() => setHistoryOpen(false)}
        onApply={(record) => applyRecord(record.inputText, record.outputText)} />
    </main>
  )
}
