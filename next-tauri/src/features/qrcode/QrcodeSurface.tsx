import { useProductImportRevision } from '../../platform/api/useProductImportRevision'
import {
  ClipboardPaste,
  Copy,
  Download,
  FolderOpen,
  History,
  QrCode,
  ScanLine,
  Trash2
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  useLocalizedMessages,
  type LocalizedMessageKey,
  type MessageValues
} from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { useWorkspaceData } from '../settings/useWorkspaceData'
import { userFilesApi } from '../../platform/api/userFilesApi'
import type { FuncHistoryRecord, SaveFuncHistoryInput } from '../../platform/contracts/localData'
import { OPERATION_HISTORY_LIMIT } from '../../platform/contracts/history'
import { CodeEditor } from '../../shared/CodeEditor'
import { ConversionToolbar } from '../../shared/components/ConversionToolbar'
import { useToast } from '../../shared/ToastProvider'
import '../../shared/toolDialog.css'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { errorMessage } from '../../shared/errors'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { useHistoryApi, useOperationHistory } from '../history/useOperationHistory'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import { useSettings } from '../settings/SettingsProvider'
import {
  defaultQrOptions,
  generateQrPngDataUrl,
  normalizeQrSize,
  QrToolError,
  qrImageAccept,
  readQrImage,
  recognizeQrDataUrl,
  type QrErrorCorrection,
  type QrOptions
} from './qrTools'
import { qrcodeMessages } from './qrcodeMessages'
import { qrcodeSessionDigest } from './qrcodeSession'
import './qrcodeSurface.css'

type QrcodeMessageKey = LocalizedMessageKey<typeof qrcodeMessages>
type QrTab = 'generate' | 'recognize' | 'history'

export function QrcodeSurface() {
  const localDataApi = useWorkspaceData()
  const historyApi = useHistoryApi()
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
  const [recognitionName, setRecognitionName] = useState('')
  const [recognitionUrl, setRecognitionUrl] = useState('')
  const [history, setHistory] = useState<FuncHistoryRecord[]>([])
  const importRevision = useProductImportRevision()
  const [historyRevision, setHistoryRevision] = useState(0)
  const hydrated = useRef(false)
  const [decoded, setDecoded] = useState('')
  const toast = useToast()
  const session = useMemo(() => ({
    digest: qrcodeSessionDigest(source, decoded, options),
    summary: t('session.summary', {
      generate: t(png ? 'session.done' : 'session.waitGenerate'),
      decode: t(decoded ? 'session.done' : 'session.waitDecode')
    })
  }), [decoded, options, png, source, t])
  const { reportError } = useToolSessionReport('qrcode', session.digest, session.summary)
  const recordOperation = useOperationHistory('qrcode')
  useOperationRestore('qrcode', (entry) => {
    restoreRecord(entry.inputText, entry.outputText, parseOperationMetadata(entry))
  })

  useEffect(() => {
    if (!ready || hydrated.current) return
    hydrated.current = true
    setOptions((current) => ({ ...current, size: settings.tools.qrCodeSize, errorCorrection: settings.tools.qrErrorCorrection }))
  }, [ready, settings.tools.qrCodeSize, settings.tools.qrErrorCorrection])

  useEffect(() => {
    if (tab !== 'history') return
    setHistory([])
    let active = true
    void localDataApi.listFuncHistory('qrCode').then((items) => {
      if (active) setHistory(items)
    }).catch((cause: unknown) => {
      if (active) toast({ tone: 'error', message: errorMessage(cause) })
    })
    return () => { active = false }
  }, [localDataApi, tab, historyRevision, importRevision, toast])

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
      return
    }
    setRecognitionUrl('')
    setRecognitionName(input)
    setDecoded(output)
    setTab('recognize')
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
    const url = await readQrImage(file)
    setRecognitionName(name)
    setRecognitionUrl(url)
    setDecoded('')
    await scan(url, name)
  }

  async function scan(url: string, name: string): Promise<void> {
    const value = await recognizeQrDataUrl(url)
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
      setLogoDataUrl(await readQrImage(file))
      setLogoName(file.name)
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
      if (!file) { toast({ tone: 'error', message: t('error.clipboardEmpty') }); return }
      await recognize(file, t('scan.clipboard'))
    })
  }

  async function copyDecoded(): Promise<void> {
    try {
      await clipboardApi.writeText(decoded)
      succeed('notice.copied')
    } catch {
      toast({ tone: 'error', message: t('error.copy') })
    }
  }

  function patchOptions(patch: Partial<QrOptions>): void {
    setOptions((current) => ({ ...current, ...patch }))
  }

  function succeed(key: QrcodeMessageKey, values?: MessageValues): void {
    toast({ tone: 'success', message: t(key, values) })
  }

  function fail(cause: unknown): void {
    const message = cause instanceof QrToolError ? t(`error.${cause.code}`, cause.values) : errorMessage(cause)
    toast({ tone: 'error', message })
  }

  return (
    <main className="conversion-workbench qrcode-workbench">
      <h1 className="visually-hidden">{t('title')}</h1>
      <ConversionToolbar<QrTab> label={t('title')} active={tab} onChange={setTab}
        labels={{ generate: t('tab.generate'), recognize: t('tab.recognize'), history: t('tab.history') }} />
      <input ref={logoPicker} type="file" accept={qrImageAccept} hidden aria-label={t('action.chooseLogo')} onChange={(event) => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void chooseLogo(file)
      }} />
      <input ref={imagePicker} type="file" accept={qrImageAccept} hidden aria-label={t('action.chooseImage')} onChange={(event) => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void run(() => recognize(file))
      }} />
      {tab === 'generate' && (
        <ResizableColumns id="qrcode-generate" className="qrcode-generate-layout" defaultSizes={[1, 1]} minPaneWidths={[300, 280]}>
          <section className="qrcode-input-panel">
            <div className="qrcode-content-editor">
              <span>{t('compose.content')}</span>
              <CodeEditor ariaLabel={t('compose.content')} value={source} onChange={setSource} className="text-code-editor conversion-editor" />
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
        <ResizableColumns id="qrcode-recognize" className="qrcode-recognize-layout" defaultSizes={[1, 1]} minPaneWidths={[300, 280]}>
          <section className="qrcode-recognize-source">
            <div className="qrcode-recognize-actions">
              <button className="tool-dialog-command" type="button" disabled={busy} onClick={() => imagePicker.current?.click()}><FolderOpen size={14} />{t('action.chooseImage')}</button>
              <button className="tool-dialog-command" type="button" disabled={busy} onClick={() => void decodeClipboard()}><ClipboardPaste size={14} />{t('action.fromClipboard')}</button>
              <button className="tool-dialog-command tool-dialog-command--primary" type="button" disabled={!recognitionUrl || busy}
                onClick={() => void run(() => scan(recognitionUrl, recognitionName))}><ScanLine size={14} />{t('scan.title')}</button>
            </div>
            {recognitionUrl ? <img src={recognitionUrl} alt={recognitionName || t('scan.sourceImage')} /> : <div className="qrcode-placeholder"><ScanLine size={42} /><span>{t('action.chooseImage')}</span></div>}
            <span>{recognitionName}</span>
          </section>
          <section className="qrcode-result">
            <span>{t('scan.result')}</span>
            <CodeEditor ariaLabel={t('scan.result')} value={decoded} readOnly className="text-code-editor conversion-editor" />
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

      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
    </main>
  )
}
