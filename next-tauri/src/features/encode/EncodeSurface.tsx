import { PaneLayoutButton } from '../../shared/components/PaneLayoutButton'
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clipboard,
  Copy,
  Trash2,
  History,
  TriangleAlert
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useLocalizedMessages, type LocalizedMessageKey, type MessageValues } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { localDataApi } from '../../platform/api/localDataApi'
import { CodeEditor } from '../../shared/CodeEditor'
import { ResizableThreeColumns } from '../../shared/ResizableThreeColumns'
import { contentFingerprint } from '../../shared/fingerprint'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { FuncHistoryDialog } from '../history/FuncHistoryDialog'
import { useOperationHistory } from '../history/useOperationHistory'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import {
  convertEncoding,
  encodeTabs,
  EncodeToolError,
  type AsciiFormat,
  type ConversionDirection,
  type EncodeTab,
  type UrlCharset
} from './encodeTools'
import { encodeMessages } from './encodeMessages'

interface Pair {
  left: string
  right: string
}
type EncodeMessageKey = LocalizedMessageKey<typeof encodeMessages>
type EncodeNotice = { key: EncodeMessageKey; values?: MessageValues } | { raw: string }

const initialPairs: Record<EncodeTab, Pair> = {
  unicode: { left: encodeMessages['zh-CN']['sample.unicode'], right: '' },
  url: { left: encodeMessages['zh-CN']['sample.url'], right: '' },
  hex: { left: 'MooTool', right: '' },
  ascii: { left: 'MooTool', right: '' }
}

const javaEncodingOperations = new Map<string, readonly [EncodeTab, ConversionDirection]>([
  ['NativeToUnicode', ['unicode', 'forward']], ['UnicodeToNative', ['unicode', 'reverse']],
  ['UrlEncode', ['url', 'forward']], ['UrlDecode', ['url', 'reverse']],
  ['NativeToHex', ['hex', 'forward']], ['HexToNative', ['hex', 'reverse']],
  ['NativeToAscii', ['ascii', 'forward']], ['AsciiToNative', ['ascii', 'reverse']]
])
const javaAsciiFormats = new Map<string, AsciiFormat>(Object.values(encodeMessages).flatMap((messages) => [
  [messages['option.decimal'], 'decimal'],
  [messages['option.hexadecimal'], 'hex']
]))

function readJavaEncodingHistory(extraData: string | null, summary: string) {
  const operation = javaEncodingOperations.get(extraData?.split('|')[1] ?? '')
  if (!operation) return undefined
  const [tab, direction] = operation
  const option = summary.match(/\(([^()]*)\)\s*$/)?.[1] ?? ''
  return { tab, direction, charset: tab === 'url' ? option.toLowerCase() : undefined, asciiFormat: javaAsciiFormats.get(option) }
}

export function EncodeSurface() {
  const { t } = useLocalizedMessages(encodeMessages)
  const [tab, setTab] = useState<EncodeTab>('unicode')
  const [pairs, setPairs] = useState<Record<EncodeTab, Pair>>(initialPairs)
  const [charset, setCharset] = useState<UrlCharset>('utf-8')
  const [asciiFormat, setAsciiFormat] = useState<AsciiFormat>('decimal')
  const [notice, setNotice] = useState<EncodeNotice>({ key: 'notice.ready', values: { tab: t('tab.unicode') } })
  const [stacked, setStacked] = useState(false)
  const [failed, setFailed] = useState(false)
  const [copiedSide, setCopiedSide] = useState<'left' | 'right' | ''>('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const pair = pairs[tab]
  const labels = labelsFor(tab, t)
  const noticeText = 'raw' in notice ? notice.raw : t(notice.key, notice.values)
  const session = useMemo(() => ({
    digest: JSON.stringify({
      tab,
      charset,
      asciiFormat,
      leftLength: pair.left.length,
      leftHash: contentFingerprint(pair.left),
      rightLength: pair.right.length,
      rightHash: contentFingerprint(pair.right)
    }),
    summary: t('session.summary', { tab: t(`tab.${tab}`), left: pair.left.length, right: pair.right.length })
  }), [asciiFormat, charset, pair.left, pair.right, t, tab])
  const { sessionId, reportError } = useToolSessionReport('encode', session.digest, session.summary)
  const recordOperation = useOperationHistory('encode')

  useOperationRestore('encode', (entry) => {
    restoreConversion(entry.inputText, entry.outputText, parseOperationMetadata(entry))
  })

  function restoreConversion(input: string, output: string, metadata: Record<string, unknown>): void {
    const nextTab = typeof metadata.tab === 'string' && encodeTabs.includes(metadata.tab as EncodeTab) ? metadata.tab as EncodeTab : 'unicode'
    const direction = metadata.direction === 'reverse' ? 'reverse' : 'forward'
    setTab(nextTab)
    if (metadata.charset === 'utf-8' || metadata.charset === 'gb2312') setCharset(metadata.charset)
    if (metadata.asciiFormat === 'decimal' || metadata.asciiFormat === 'hex') setAsciiFormat(metadata.asciiFormat)
    setPairs((current) => ({
      ...current,
      [nextTab]: direction === 'forward'
        ? { left: input, right: output }
        : { left: output, right: input }
    }))
    setFailed(false)
  }

  function updatePair(patch: Partial<Pair>): void {
    setPairs((current) => ({ ...current, [tab]: { ...current[tab], ...patch } }))
  }

  function convert(direction: ConversionDirection): void {
    try {
      const input = direction === 'forward' ? pair.left : pair.right
      const output = convertEncoding(tab, direction, input, { charset, asciiFormat })
      updatePair(direction === 'forward' ? { right: output } : { left: output })
      setNotice({ key: 'notice.done', values: { action: direction === 'forward' ? labels.forward : labels.reverse } })
      setFailed(false)
      const summary = direction === 'forward' ? labels.forward : labels.reverse
      recordOperation(summary, `${t(`tab.${tab}`)} · ${input.length} → ${output.length}`, 'success', {
        inputText: input, outputText: output, metadata: { tab, direction, charset, asciiFormat }
      })
      void localDataApi.saveFuncHistory({
        funcType: 'encode',
        summary,
        inputText: input,
        outputText: output,
        extraData: JSON.stringify({ tab, direction, charset, asciiFormat })
      })
    } catch (cause) {
      setNotice(cause instanceof EncodeToolError
        ? { key: `error.${cause.code}`, values: cause.values }
        : { raw: cause instanceof Error ? cause.message : String(cause) })
      setFailed(true)
      recordOperation(direction === 'forward' ? labels.forward : labels.reverse, cause instanceof Error ? cause.message : String(cause), 'error', {
        inputText: direction === 'forward' ? pair.left : pair.right,
        metadata: { tab, direction, charset, asciiFormat }
      })
    }
  }

  async function copy(side: 'left' | 'right'): Promise<void> {
    try {
      await clipboardApi.writeText(pair[side])
      setCopiedSide(side)
      window.setTimeout(() => setCopiedSide(''), 1200)
    } catch {
      setNotice({ key: 'error.clipboard' })
      setFailed(true)
    }
  }

  function activateTab(next: EncodeTab): void {
    setTab(next)
    setNotice({ key: 'notice.ready', values: { tab: t(`tab.${next}`) } })
    setFailed(false)
  }

  return (
    <main className="utility-workbench encode-workbench">
      <header className="utility-header">
        <h1 className="visually-hidden">{t('title')}</h1>
        <span className="utility-session">{t('session.label')} <code>{sessionId}</code></span>
      </header>

      <section className="utility-toolbar conversion-toolbar encode-toolbar" aria-label={t('aria.types')}>
        <div className="utility-segments" role="tablist">
          {encodeTabs.map((item) => (
            <button
              className={tab === item ? 'utility-segment utility-segment--active' : 'utility-segment'}
              type="button"
              role="tab"
              aria-selected={tab === item}
              key={item}
              onClick={() => activateTab(item)}
            >
              {t(`tab.${item}`)}
            </button>
          ))}
        </div>
        <span className="conversion-toolbar__space" data-tauri-drag-region />
        <div className="conversion-toolbar__actions">
        <PaneLayoutButton stacked={stacked} onChange={setStacked} />
        <button className="toolbar-button" type="button" onClick={() => setHistoryOpen(true)}><History size={14} />{t('action.history')}</button>
        <button
          className="toolbar-button"
          type="button"
          aria-label={t('action.clear')}
          onClick={() => setPairs({ ...initialPairs, [tab]: { left: '', right: '' } })}
        >
          <Trash2 size={14} />
        </button>
        </div>
      </section>

      <ResizableThreeColumns id="encode-panes" stacked={stacked} className="encode-layout conversion-layout" initialLeft={1} initialRight={1} defaultSizes={[1, 0.32, 1]} minLeft={240} minCenter={120} minRight={240}>
        <EditorPane
          key={`left-${tab}`}
          label={labels.left}
          value={pair.left}
          copied={copiedSide === 'left'}
          onChange={(left) => updatePair({ left })}
          onCopy={() => void copy('left')}
        />
        <div className="encode-actions">
          <button
            className="conversion-action"
            type="button"
            onClick={() => convert('forward')}
          >
            <ArrowRight className="pane-direction-arrow" />{labels.forward}
          </button>
          <button
            className="conversion-action"
            type="button"
            onClick={() => convert('reverse')}
          >
            <ArrowLeft className="pane-direction-arrow" />{labels.reverse}
          </button>
          {tab === 'url' && (
            <label className="conversion-select">
              {t('field.charset')}
              <select value={charset} onChange={(event) => setCharset(event.target.value as UrlCharset)}>
                <option value="utf-8">UTF-8</option>
                <option value="gb2312">GB2312</option>
              </select>
            </label>
          )}
          {tab === 'ascii' && (
            <label className="conversion-select">
              ASCII
              <select
                value={asciiFormat}
                onChange={(event) => setAsciiFormat(event.target.value as AsciiFormat)}
              >
                <option value="decimal">{t('option.decimal')}</option>
                <option value="hex">{t('option.hexadecimal')}</option>
              </select>
            </label>
          )}
        </div>
        <EditorPane
          key={`right-${tab}`}
          label={labels.right}
          value={pair.right}
          copied={copiedSide === 'right'}
          onChange={(right) => updatePair({ right })}
          onCopy={() => void copy('right')}
        />
      </ResizableThreeColumns>

      <footer role="status" className={failed ? 'utility-status utility-status--error' : 'utility-status'}>
        <span>{failed ? <TriangleAlert /> : <CheckCircle2 />}{noticeText}</span>
        <span>{t('footer.capabilities')}</span>
        <code>{session.summary}</code>
      </footer>
      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
      {historyOpen && <FuncHistoryDialog funcType="encode" onClose={() => setHistoryOpen(false)} onApply={(record) => {
        try {
          restoreConversion(record.inputText, record.outputText, JSON.parse(record.extraData ?? '{}'))
        } catch {
          const metadata = readJavaEncodingHistory(record.extraData, record.summary)
          if (metadata) restoreConversion(record.inputText, record.outputText, metadata)
          else updatePair({ right: record.outputText })
        }
        setHistoryOpen(false)
      }} />}
    </main>
  )
}

function EditorPane({ label, value, copied, onChange, onCopy }: {
  label: string
  value: string
  copied: boolean
  onChange(value: string): void
  onCopy(): void
}) {
  const { t } = useLocalizedMessages(encodeMessages)
  return (
    <section className="conversion-pane">
      <header>
        <span>{label}</span>
        <button className="utility-copy" type="button" onClick={onCopy}>
          {copied ? <Clipboard /> : <Copy />}{copied ? t('action.copied') : t('action.copy')}
        </button>
      </header>
      <CodeEditor
        ariaLabel={label}
        value={value}
        onChange={onChange}
        className="conversion-code-editor"
      />
      <footer>{t('pane.metrics', { characters: value.length, bytes: new TextEncoder().encode(value).length })}</footer>
    </section>
  )
}

function labelsFor(tab: EncodeTab, t: (key: EncodeMessageKey) => string): {
  left: string
  right: string
  forward: string
  reverse: string
} {
  return {
    left: t(`${tab}.left` as EncodeMessageKey),
    right: t(`${tab}.right` as EncodeMessageKey),
    forward: t(`${tab}.forward` as EncodeMessageKey),
    reverse: t(`${tab}.reverse` as EncodeMessageKey)
  }
}
