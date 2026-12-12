import { html } from '@codemirror/lang-html'
import { java } from '@codemirror/lang-java'
import { xml } from '@codemirror/lang-xml'
import { Copy, FileDown, FolderOpen, History, Paintbrush, Trash2, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { localDataApi } from '../../platform/api/localDataApi'
import { userFilesApi } from '../../platform/api/userFilesApi'
import { CodeEditor } from '../../shared/CodeEditor'
import { richCodeDocumentLimit } from '../../shared/codeEditorBehavior'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { PaneLayoutButton } from '../../shared/components/PaneLayoutButton'
import { errorMessage } from '../../shared/errors'
import { contentFingerprint } from '../../shared/fingerprint'
import { FuncHistoryDialog } from '../history/FuncHistoryDialog'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import { useOperationHistory } from '../history/useOperationHistory'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { formatCode, reformatSamples, reformatTypes, type ReformatType } from './reformatTools'
import { reformatMessages } from './reformatMessages'
import './reformatWorkspace.css'

const tabs = ['text', 'file'] as const
type ReformatTab = (typeof tabs)[number]

const editorLanguages = { nginx: undefined, java: java(), xml: xml(), html: html() }
const indentSizes = [2, 3, 4, 5, 6]

function typeLabel(type: ReformatType): string {
  return type === 'nginx' ? 'Nginx' : type.toUpperCase()
}

export function ReformatSurface({ active = true }: { active?: boolean }) {
  const { t } = useLocalizedMessages(reformatMessages)
  const id = useId()
  const recordOperation = useOperationHistory('reformat')
  const [tab, setTab] = useState<ReformatTab>('text')
  const [type, setType] = useState<ReformatType>('nginx')
  const [indent, setIndent] = useState(4)
  const [stacked, setStacked] = useState(false)
  const [text, setText] = useState(reformatSamples.nginx)
  const [fileSession, setFileSession] = useState(0)
  const [fileName, setFileName] = useState('')
  const [fileSource, setFileSource] = useState('')
  const [fileResult, setFileResult] = useState('')
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState(false)
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>()
  const [historyOpen, setHistoryOpen] = useState(false)
  const revision = useRef({ text: 0, file: 0 })
  const formatPending = useRef(false)
  const pickPending = useRef(false)
  const source = tab === 'text' ? text : fileSource
  const output = tab === 'text' ? text : fileResult
  const session = useMemo(() => ({
    digest: JSON.stringify({ tab, type, indent, length: source.length, hash: contentFingerprint(source), fileName }),
    summary: t('session.summary', { type: typeLabel(type), length: source.length, indent })
  }), [fileName, indent, source, t, tab, type])
  const { reportError } = useToolSessionReport('reformat', session.digest, session.summary)

  useEffect(() => {
    if (!notice || notice.error) return
    const timer = window.setTimeout(() => setNotice(undefined), 2600)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => () => {
    revision.current.text += 1
    revision.current.file += 1
  }, [])

  function updateSource(mode: ReformatTab, value: string): void {
    if (value === (mode === 'text' ? text : fileSource)) return
    revision.current[mode] += 1
    if (mode === 'text') setText(value)
    else setFileSource(value)
    setNotice(undefined)
  }

  function updateOptions(nextType: ReformatType, nextIndent: number): void {
    if (type === nextType && indent === nextIndent) return
    revision.current.text += 1
    revision.current.file += 1
    setType(nextType)
    setIndent(nextIndent)
    setNotice(undefined)
  }

  function restoreRecord(input: string, output: string, metadata: Record<string, unknown>): void {
    const restoredType = reformatTypes.find((item) => item === metadata.type) ?? type
    const restoredIndent = typeof metadata.indent === 'number' || typeof metadata.indent === 'string' ? Number(metadata.indent) : 4
    updateOptions(restoredType, indentSizes.includes(restoredIndent) ? restoredIndent : 4)
    if (metadata.mode === 'file') {
      revision.current.file += 1
      setTab('file')
      setFileSession((session) => session + 1)
      setFileName(typeof metadata.fileName === 'string' ? metadata.fileName : '')
      setFileSource(input)
      setFileResult(output)
    } else {
      revision.current.text += 1
      setTab('text')
      setText(output || input)
    }
    setNotice(undefined)
  }

  useOperationRestore('reformat', (entry) => restoreRecord(entry.inputText, entry.outputText, parseOperationMetadata(entry)))

  async function format(): Promise<void> {
    if (formatPending.current || !source.trim()) return
    const currentRevision = revision.current[tab]
    const name = tab === 'file' ? fileName : ''
    const request = { type, indent, fileName: name, mode: tab }
    formatPending.current = true
    setBusy(true)
    setNotice(undefined)
    try {
      const formatted = await formatCode(source, type, indent)
      if (revision.current[tab] !== currentRevision) return
      if (tab === 'text') setText(formatted)
      else setFileResult(formatted)
      setNotice({ message: t('notice.formatted') })
      recordOperation(t('action.format'), `${typeLabel(type)} · ${formatted.length}`, 'success', {
        inputText: source, outputText: formatted, metadata: request
      })
      void localDataApi.saveFuncHistory({
        funcType: 'reformat', summary: t('history.summary', { type: type.toUpperCase() }),
        inputText: source, outputText: formatted,
        extraData: tab === 'file' ? `${type}|file|${indent}|${name}` : `${type}|text|${indent}`
      }).catch(() => undefined)
    } catch (cause) {
      if (revision.current[tab] !== currentRevision) return
      const message = errorMessage(cause, 'reformat.format')
      setNotice({ message, error: true })
      recordOperation(t('action.format'), `${typeLabel(type)} · ${message}`, 'error', { inputText: source, metadata: request })
    } finally {
      formatPending.current = false
      setBusy(false)
    }
  }

  async function chooseFile(): Promise<void> {
    if (pickPending.current) return
    const currentRevision = revision.current.file
    pickPending.current = true
    setPicking(true)
    try {
      const file = await userFilesApi.pickText('source')
      if (!file || revision.current.file !== currentRevision) return
      revision.current.file += 1
      setFileSession((session) => session + 1)
      setFileName(file.name)
      setFileSource(file.content)
      setFileResult('')
      setNotice(undefined)
    } catch (cause) {
      if (revision.current.file === currentRevision) setNotice({ message: errorMessage(cause, 'reformat.openFile'), error: true })
    } finally {
      pickPending.current = false
      setPicking(false)
    }
  }

  async function copy(): Promise<void> {
    if (!output) return
    try {
      await clipboardApi.writeText(output)
      setNotice({ message: t('action.copied') })
    } catch {
      setNotice({ message: t('notice.copyFailed'), error: true })
    }
  }

  async function exportResult(): Promise<void> {
    if (!output) return
    const extension = type === 'nginx' ? 'conf' : type
    const name = tab === 'file' ? fileName.replace(/\.[^.]+$/, '') : ''
    const base = name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 120 - extension.length - 1) || 'formatted'
    try {
      const path = await userFilesApi.exportText(`${base}.${extension}`, output, 'source')
      if (path) setNotice({ message: t('notice.exported', { path }) })
    } catch (cause) {
      setNotice({ message: errorMessage(cause, 'reformat.export'), error: true })
    }
  }

  function clear(): void {
    revision.current[tab] += 1
    if (tab === 'text') setText('')
    else {
      setFileName('')
      setFileSource('')
      setFileResult('')
    }
    setNotice(undefined)
  }

  function navigateTabs(event: KeyboardEvent<HTMLDivElement>): void {
    if (!['Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    const next = event.key === 'Home' ? 'text' : event.key === 'End' ? 'file' : tab === 'text' ? 'file' : 'text'
    setTab(next)
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus()
  }

  function editorLanguage(value: string) {
    return value.length <= richCodeDocumentLimit ? editorLanguages[type] : undefined
  }

  function editorClass(value: string): string {
    return editorLanguage(value) ? 'reformat-editor' : 'reformat-editor reformat-editor--plain'
  }

  return (
    <main className="reformat-workspace" data-tab={tab}>
      <h1 className="visually-hidden">{t('title')}</h1>
      <header className="reformat-tabbar">
        <div className="reformat-tablist" role="tablist" aria-label={t('title')} onKeyDown={navigateTabs}>
          {tabs.map((item) => <button key={item} type="button" role="tab" id={`${id}-${item}`} data-tab={item}
            aria-selected={tab === item} aria-controls={`${id}-panel`} tabIndex={tab === item ? 0 : -1} onClick={() => setTab(item)}>
            {t(`tab.${item}`)}
          </button>)}
        </div>
        <span className="reformat-drag-zone" data-tauri-drag-region aria-hidden="true" />
        <div className="reformat-tab-actions">
          {tab === 'file' && <PaneLayoutButton stacked={stacked} onChange={setStacked} />}
          <button className="toolbar-button" type="button" onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true })
            setHistoryOpen(true)
          }}><History size={14} />{t('action.history')}</button>
        </div>
      </header>

      <div className="reformat-toolbar" role="group" aria-label={t('toolbar.label')}>
        <label><span>{t('type.label')}</span><select value={type} onChange={(event) => {
          const nextType = event.target.value as ReformatType
          updateOptions(nextType, indent)
          if (tab === 'text' && (!text.trim() || Object.values(reformatSamples).includes(text))) setText(reformatSamples[nextType])
        }}>{reformatTypes.map((item) => <option value={item} key={item}>{typeLabel(item)}</option>)}</select></label>
        <label><span>{t('indent.label')}</span><select value={indent} onChange={(event) => updateOptions(type, Number(event.target.value))}>
          {indentSizes.map((value) => <option value={value} key={value}>{value}</option>)}
        </select></label>
        <button className="reformat-format-button" type="button" disabled={busy || !source.trim()} onClick={() => void format()}>
          <Paintbrush size={14} />{t(busy ? 'action.formatting' : 'action.format')}
        </button>
        <span className="reformat-toolbar-spacer" />
        <button className="reformat-icon-button" type="button" aria-label={t('action.copy')} title={t('action.copy')} disabled={!output} onClick={() => void copy()}><Copy size={14} /></button>
        <button className="reformat-icon-button" type="button" aria-label={t('action.export')} title={t('action.export')} disabled={!output} onClick={() => void exportResult()}><FileDown size={14} /></button>
        <button className="reformat-icon-button" type="button" aria-label={t('action.clear')} title={t('action.clear')} onClick={clear}><Trash2 size={14} /></button>
      </div>

      <section id={`${id}-panel`} aria-labelledby={`${id}-${tab}`} role="tabpanel" className="reformat-panel">
        {tab === 'text' ? (
          <div className="reformat-text" onKeyDown={(event) => {
            if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.key.toLowerCase() !== 'f') return
            event.preventDefault()
            void format()
          }}>
            <CodeEditor ariaLabel={t('editor.input')} value={text} onChange={(value) => updateSource('text', value)}
              className={editorClass(text)} language={editorLanguage(text)} />
          </div>
        ) : (
          <div className="reformat-file">
            <div className="reformat-file-picker">
              <button className="tool-dialog-command" type="button" disabled={picking} onClick={() => void chooseFile()}><FolderOpen size={14} />{t('action.chooseFile')}</button>
              <span title={fileName}>{fileName || t('editor.noFile')}</span>
            </div>
            <ResizableColumns id="reformat-file" stacked={stacked} legacyId="reformat-result" className="reformat-editor-grid"
              initialPrimary={1} defaultSizes={[1, 1]} minPrimary={260} minSecondary={260} overlayDivider>
              <div className="reformat-pane">
                <span>{t('editor.original')}</span>
                <CodeEditor key={fileSession} ariaLabel={t('editor.original')} value={fileSource} onChange={(value) => updateSource('file', value)}
                  className={editorClass(fileSource)} language={editorLanguage(fileSource)} />
              </div>
              <div className="reformat-pane">
                <span>{t('editor.result')}</span>
                <CodeEditor ariaLabel={t('editor.result')} value={fileResult} readOnly className={editorClass(fileResult)} language={editorLanguage(fileResult)} />
              </div>
            </ResizableColumns>
          </div>
        )}
      </section>

      {active && notice && <div className="reformat-notice" data-error={notice.error || undefined}>
        <span role={notice.error ? 'alert' : 'status'}>{notice.message}</span>
        <button type="button" className="tool-dialog-icon" aria-label={t('action.dismiss')} onClick={() => setNotice(undefined)}><X size={14} /></button>
      </div>}
      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
      {active && historyOpen && <FuncHistoryDialog funcType="reformat" onClose={() => setHistoryOpen(false)} onApply={(record) => {
        const [type, mode, indent, ...name] = (record.extraData ?? '').split('|')
        restoreRecord(record.inputText, record.outputText, { type, mode, indent, fileName: name.join('|') })
      }} />}
    </main>
  )
}
