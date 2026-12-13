import {
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  FolderOpen,
  History,
  QrCode,
  ScanLine,
  Trash2,
  TriangleAlert
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  useLocalizedMessages,
  type LocalizedMessageKey,
  type MessageValues
} from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { historyApi } from '../../platform/api/historyApi'
import { localDataApi } from '../../platform/api/localDataApi'
import { userFilesApi } from '../../platform/api/userFilesApi'
import type { FuncHistoryRecord, SaveFuncHistoryInput } from '../../platform/contracts/localData'
import { OPERATION_HISTORY_LIMIT } from '../../platform/contracts/history'
import { CodeEditor } from '../../shared/CodeEditor'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { errorMessage } from '../../shared/errors'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { useOperationHistory } from '../history/useOperationHistory'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import { useSettings } from '../settings/SettingsProvider'
import {
  decodeQrImage,
  defaultQrOptions,
  generateQrPngDataUrl,
  normalizeQrSize,
  QrToolError,
  readQrLogo,
  type QrErrorCorrection,
  type QrOptions
} from './qrTools'
import { qrcodeMessages } from './qrcodeMessages'
import { qrcodeSessionDigest } from './qrcodeSession'
import './qrcodeSurface.css'

type QrcodeMessageKey = LocalizedMessageKey<typeof qrcodeMessages>
type Notice = { key: QrcodeMessageKey; values?: MessageValues } | { raw: string }
type QrTab = 'generate' | 'recognize' | 'history'

export function QrcodeSurface() {
  const { t } = useLocalizedMessages(qrcodeMessages)
  const { settings, ready, save } = useSettings()
  const [source, setSource] = useState('https://github.com/rememberber/MooTool')
  const [options, setOptions] = useState<QrOptions>(() => ({ ...defaultQrOptions, size: settings.tools.qrCodeSize, errorCorrection: settings.tools.qrErrorCorrection }))
  const [tab, setTab] = useState<QrTab>('generate')
  const [png, setPng] = useState('')
  const [busy, setBusy] = useState(false)
  const [logoName, setLogoName] = useState('')
  const [logoDataUrl, setLogoDataUrl] = useState('')
  const running = useRef(false)
  const logoPicker = useRef<HTMLInputElement>(null)
  const imagePicker = useRef<HTMLInputElement>(null)
  const [recognitionFile, setRecognitionFile] = useState<File>()
  const [recognitionName, setRecognitionName] = useState('')
  const [recognitionUrl, setRecognitionUrl] = useState('')
  const [history, setHistory] = useState<FuncHistoryRecord[]>([])
  const [historyRevision, setHistoryRevision] = useState(0)
  const hydrated = useRef(false)
  const [decoded, setDecoded] = useState('')
  const [notice, setNotice] = useState<Notice>({ key: 'notice.ready' })
  const [failed, setFailed] = useState(false)
  const noticeText = 'raw' in notice ? notice.raw : t(notice.key, notice.values)
  const session = useMemo(() => ({
    digest: qrcodeSessionDigest(source, decoded, options),
    summary: t('session.summary', {
      generate: t(png ? 'session.done' : 'session.waitGenerate'),
      decode: t(decoded ? 'session.done' : 'session.waitDecode')
    })
  }), [decoded, options, png, source, t])
  const { sessionId, reportError } = useToolSessionReport('qrcode', session.digest, session.summary)
  const recordOperation = useOperationHistory('qrcode')
  useOperationRestore('qrcode', (entry) => {
    restoreRecord(entry.inputText, entry.outputText, parseOperationMetadata(entry))
  })

  useEffect(() => {
    if (!ready || hydrated.current) return
    hydrated.current = true
    setOptions((current) => ({ ...current, size: settings.tools.qrCodeSize, errorCorrection: settings.tools.qrErrorCorrection }))
  }, [ready, settings.tools.qrCodeSize, settings.tools.qrErrorCorrection])

  useEffect(() => () => {
    if (recognitionUrl) URL.revokeObjectURL(recognitionUrl)
  }, [recognitionUrl])

  useEffect(() => {
    if (tab !== 'history') return
    let active = true
    void localDataApi.listFuncHistory('qrCode').then((items) => {
      if (active) setHistory(items)
    }).catch((cause: unknown) => {
      if (active) {
        setNotice({ raw: errorMessage(cause) })
        setFailed(true)
      }
    })
    return () => { active = false }
  }, [tab, historyRevision])

  async function run(action: () => Promise<void>): Promise<void> {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      await action()
    } catch (cause) {
      fail(cause)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  function restoreRecord(input: string, output: string, metadata: Record<string, unknown>): void {
    if (running.current) return
    const image = /^data:image\/(?:png|svg\+xml)(?:;[^,]*)?,/i.test(output)
    if (metadata.operation === 'generate' || (!metadata.operation && image)) {
      const saved = metadata.options && typeof metadata.options === 'object'
        ? metadata.options as Record<string, unknown> : metadata
      const correction = saved.errorCorrection ?? saved.correction
      hydrated.current = true
      setOptions({
        ...defaultQrOptions,
        size: typeof saved.size === 'number' && Number.isFinite(saved.size) ? normalizeQrSize(saved.size) : settings.tools.qrCodeSize,
        errorCorrection: correction === 'L' || correction === 'M' || correction === 'Q' || correction === 'H'
          ? correction : settings.tools.qrErrorCorrection
      })
      setSource(input)
      setPng(image ? output : '')
      setLogoDataUrl('')
      setLogoName('')
      setTab('generate')
      succeed(image ? 'notice.generated' : 'notice.ready')
      return
    }
    setRecognitionFile(undefined)
    setRecognitionUrl('')
    setRecognitionName(input)
    setDecoded(output)
    setTab('recognize')
    succeed('notice.decoded')
  }

  async function saveHistory(record: Omit<SaveFuncHistoryInput, 'funcType' | 'extraData'>,
    action: string, summary: string, metadata: Record<string, unknown>, operationMetadata = metadata
  ): Promise<void> {
    const [saved] = await Promise.allSettled([
      localDataApi.saveFuncHistory({ ...record, funcType: 'qrCode', extraData: JSON.stringify(metadata) }),
      historyApi.record({
        id: crypto.randomUUID(), toolId: 'qrcode', action, summary, status: 'success',
        inputText: record.inputText, outputText: record.outputText,
        metadataJson: JSON.stringify(operationMetadata), createdAt: Date.now()
      }, OPERATION_HISTORY_LIMIT)
    ])
    if (saved.status === 'rejected') throw saved.reason
    setHistoryRevision((value) => value + 1)
  }

  function generate(): Promise<void> {
    return run(async () => {
      const nextOptions = { ...options, size: normalizeQrSize(options.size) }
      const output = await generateQrPngDataUrl(source, nextOptions, logoDataUrl)
      setPng(output)
      setOptions(nextOptions)
      const results = await Promise.allSettled([
        save((current) => ({ ...current, tools: { ...current.tools, qrCodeSize: nextOptions.size, qrErrorCorrection: nextOptions.errorCorrection } })),
        saveHistory(
          { summary: t('history.generate'), inputText: source, outputText: output },
          t('action.generate'), `${source.length} · ${nextOptions.size}px`,
          { operation: 'generate', size: nextOptions.size, correction: nextOptions.errorCorrection },
          { operation: 'generate', options: nextOptions }
        )
      ])
      const rejected = results.find((result) => result.status === 'rejected')
      if (rejected) throw rejected.reason
      succeed('notice.generated')
    })
  }

  async function recognize(file: File, name = file.name): Promise<void> {
    setRecognitionFile(file)
    setRecognitionName(name)
    setRecognitionUrl(URL.createObjectURL(file))
    setDecoded('')
    const value = await decodeQrImage(file)
    setDecoded(value)
    await saveHistory(
      { summary: t('history.recognize'), inputText: name, outputText: value },
      t('scan.title'), name, { operation: 'recognize' }, { operation: 'decode', fileName: name }
    )
    succeed('notice.decoded')
  }

  async function deleteHistory(id: number): Promise<void> {
    await run(async () => {
      await localDataApi.deleteFuncHistory(id)
      setHistory((current) => current.filter((item) => item.id !== id))
      setHistoryRevision((value) => value + 1)
    })
  }

  async function download(): Promise<void> {
    if (!png) return
    try {
      const path = await userFilesApi.exportDataUrl('mootool-qrcode.png', png)
      if (path) { succeed('notice.exported', { path }); recordOperation(t('action.save'), path, 'success') }
    } catch (cause) { fail(cause) }
  }

  function chooseLogo(file: File): Promise<void> {
    return run(async () => {
      setLogoDataUrl(await readQrLogo(file))
      setLogoName(file.name)
      succeed('notice.logoLoaded', { name: file.name })
    })
  }

  async function copyQrImage(): Promise<void> {
    if (!png) return
    try {
      await clipboardApi.writeImageDataUrl(png)
      succeed('notice.imageCopied')
    } catch (cause) { fail(cause) }
  }

  function decodeClipboard(): Promise<void> {
    return run(async () => {
      const file = await clipboardApi.readImageFile()
      if (!file) { failMessage('error.clipboardEmpty'); return }
      await recognize(file, t('scan.clipboard'))
    })
  }

  async function copyDecoded(): Promise<void> {
    try {
      await clipboardApi.writeText(decoded)
      succeed('notice.copied')
    } catch {
      failMessage('error.copy')
    }
  }

  function patchOptions(patch: Partial<QrOptions>): void {
    setOptions((current) => ({ ...current, ...patch }))
  }

  function succeed(key: QrcodeMessageKey, values?: MessageValues): void {
    setNotice({ key, values })
    setFailed(false)
  }

  function failMessage(key: QrcodeMessageKey, values?: MessageValues): void {
    setNotice({ key, values })
    setFailed(true)
  }

  function fail(cause: unknown): void {
    if (cause instanceof QrToolError) setNotice({ key: `error.${cause.code}`, values: cause.values })
    else setNotice({ raw: errorMessage(cause) })
    setFailed(true)
  }

  return (
    <main className="utility-workbench qrcode-workbench">
      <header className="utility-header">
        <h1 className="visually-hidden">{t('title')}</h1>
        <span className="utility-session">{t('session.label')} <code>{sessionId}</code></span>
      </header>

      <div className="qrcode-tabs" role="tablist" data-tauri-drag-region>
        {(['generate', 'recognize', 'history'] as const).map((id) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{t(`tab.${id}`)}</button>
        ))}
      </div>
      <input ref={logoPicker} type="file" accept="image/*" hidden aria-label={t('action.chooseLogo')} onChange={(event) => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void chooseLogo(file)
      }} />
      <input ref={imagePicker} type="file" accept="image/*" hidden aria-label={t('action.chooseImage')} onChange={(event) => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void run(() => recognize(file))
      }} />
      {tab === 'generate' && (
        <ResizableColumns id="qrcode-generate" className="qrcode-generate-layout" initialPrimary={1} defaultSizes={[1, 1]} minPrimary={300} minSecondary={280} overlayDivider>
          <section className="qrcode-input-panel">
            <div className="qrcode-content-editor">
              <span>{t('compose.content')}</span>
              <CodeEditor ariaLabel={t('compose.content')} value={source} onChange={setSource} className="qrcode-editor" />
            </div>
            <div className="qrcode-options">
              <label>
                <span>{t('option.size')}</span>
                <span className="qrcode-pixel-field"><input aria-label={t('option.size')} type="number" min={120} max={2000}
                  value={options.size} disabled={busy} onChange={(event) => patchOptions({ size: Number(event.target.value) })} /><em>px</em></span>
              </label>
              <label>
                <span>{t('option.correction')}</span>
                <select value={options.errorCorrection} disabled={busy} onChange={(event) => patchOptions({ errorCorrection: event.target.value as QrErrorCorrection })}>
                  {([['L', 7], ['M', 15], ['Q', 25], ['H', 30]] as const).map(([level, percent]) => (
                    <option key={level} value={level}>{level} · {t('option.approx', { percent })}</option>
                  ))}
                </select>
              </label>
              <div className="qrcode-logo-option">
                <span>{t('option.logo')}</span>
                <button className="tool-dialog-command" type="button" title={logoName || undefined} disabled={busy} onClick={() => logoPicker.current?.click()}>
                  <FolderOpen size={14} /><span>{logoName || t('action.chooseLogo')}</span>
                </button>
                {logoDataUrl && <button className="qrcode-quiet-button" type="button" disabled={busy} onClick={() => { setLogoDataUrl(''); setLogoName('') }}>{t('action.removeLogo')}</button>}
              </div>
            </div>
            <button className="tool-dialog-command tool-dialog-command--primary qrcode-generate-button" type="button" disabled={busy || !source.trim()} onClick={() => void generate()}>
              <QrCode size={15} />{t(busy ? 'action.processing' : 'action.generate')}
            </button>
          </section>
          <section className="qrcode-preview-panel">
            {png ? <img src={png} alt={t('preview.alt')} /> : <div className="qrcode-placeholder"><QrCode size={42} /><span>{t('preview.label')}</span></div>}
            <div className="qrcode-preview-actions">
              <button className="tool-dialog-command" type="button" disabled={!png || busy} onClick={() => void download()}><Download size={14} />{t('action.save')}</button>
              <button className="tool-dialog-command" type="button" disabled={!png || busy} aria-label={t('action.copyImage')} onClick={() => void copyQrImage()}><Copy size={14} />{t('action.copy')}</button>
            </div>
          </section>
        </ResizableColumns>
      )}
      {tab === 'recognize' && (
        <ResizableColumns id="qrcode-recognize" className="qrcode-recognize-layout" initialPrimary={1} defaultSizes={[1, 1]} minPrimary={300} minSecondary={280} overlayDivider>
          <section className="qrcode-recognize-source">
            <div className="qrcode-recognize-actions">
              <button className="tool-dialog-command" type="button" disabled={busy} onClick={() => imagePicker.current?.click()}><FolderOpen size={14} />{t('action.chooseImage')}</button>
              <button className="tool-dialog-command" type="button" disabled={busy} onClick={() => void decodeClipboard()}><ClipboardPaste size={14} />{t('action.fromClipboard')}</button>
              <button className="tool-dialog-command tool-dialog-command--primary" type="button" disabled={!recognitionFile || busy}
                onClick={() => { if (recognitionFile) void run(() => recognize(recognitionFile, recognitionName)) }}><ScanLine size={14} />{t('scan.title')}</button>
            </div>
            {recognitionUrl ? <img src={recognitionUrl} alt={recognitionName} /> : <div className="qrcode-placeholder"><ScanLine size={42} /><span>{t('action.chooseImage')}</span></div>}
            <span>{recognitionName}</span>
          </section>
          <section className="qrcode-result">
            <span>{t('scan.result')}</span>
            <CodeEditor ariaLabel={t('scan.result')} value={decoded} readOnly className="qrcode-editor" />
            <button className="qrcode-quiet-button" type="button" disabled={!decoded || busy} onClick={() => void copyDecoded()}><Copy size={14} />{t('action.copy')}</button>
          </section>
        </ResizableColumns>
      )}
      {tab === 'history' && (
        <section className="qrcode-history" aria-busy={busy}>
          {history.length === 0 ? <p role="status" className="qrcode-history-empty">{t('history.empty')}</p> : history.map((record) => (
            <article key={record.id}>
              <button type="button" disabled={busy} onClick={() => restoreRecord(
                record.inputText, record.outputText, parseOperationMetadata({ metadataJson: record.extraData ?? '{}' })
              )}>
                <History size={14} /><span><strong>{record.summary}</strong><small>{new Date(record.createTime.replace(' ', 'T')).toLocaleString(settings.general.language)}</small><p>{record.inputText}</p></span>
              </button>
              <button className="icon-button" type="button" disabled={busy} aria-label={t('history.delete')} onClick={() => void deleteHistory(record.id)}><Trash2 size={14} /></button>
            </article>
          ))}
        </section>
      )}

      <footer className={failed ? 'utility-status utility-status--error' : 'utility-status'}>
        <span role="status">{failed ? <TriangleAlert /> : <CheckCircle2 />}{noticeText}</span>
        <span>{t('footer.capabilities')}</span>
        <code>{session.summary}</code>
      </footer>
      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
    </main>
  )
}
