import { SendToolText } from '../../shared/components/SendToolText'
import { ConversionPane } from '../../shared/components/ConversionPane'
import { ConversionToolbar } from '../../shared/components/ConversionToolbar'
import { useToast } from '../../shared/ToastProvider'
import {
  ArrowLeft,
  ArrowRight,
  Braces,
  Copy,
  Play
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { useLocalizedMessages, type LocalizedMessageKey } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { localDataApi } from '../../platform/api/localDataApi'
import { json } from '@codemirror/lang-json'
import { CodeEditor } from '../../shared/CodeEditor'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { contentFingerprint } from '../../shared/fingerprint'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { FuncHistoryDialog } from '../history/FuncHistoryDialog'
import { useOperationHistory } from '../history/useOperationHistory'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import {
  convertProtobufBinary,
  decodeProtobuf,
  encodeProtobuf,
  formatProtoDefinition,
  inspectProtobufSchema,
  inspectWire,
  ProtobufToolError,
  type ProtobufBinaryFormat
} from './protobufTools'
import { protobufMessages } from './protobufMessages'
import './protobufWorkspace.css'

type ProtobufMessageKey = LocalizedMessageKey<typeof protobufMessages>
type ProtobufTab = 'json' | 'wire' | 'convert'
type BinaryConversion = 'hexToBase64' | 'base64ToHex'

const jsonLanguage = json()

const defaultSchema = 'syntax = "proto3";\n\nmessage Person {\n  string name = 1;\n  int32 age = 2;\n}'

const defaultJson = '{\n  "name": "MooTool",\n  "age": 25\n}'

function electronBinaryFormat(value: ProtobufBinaryFormat): 'Hex' | 'Base64' {
  return value === 'base64' ? 'Base64' : 'Hex'
}

function readBinaryFormat(value: unknown): ProtobufBinaryFormat | undefined {
  if (typeof value !== 'string') return undefined
  const format = value.toLowerCase()
  return format === 'base64' || format === 'hex' ? format : undefined
}

const javaProtobufOperations = new Map([
  ['JsonToBinary', 'jsonToBinary'], ['BinaryToJson', 'binaryToJson'], ['FormatProto', 'format'],
  ['WireDecode', 'wire'], ['HexToBase64', 'hexToBase64'], ['Base64ToHex', 'base64ToHex']
])

function readOperationInput(value: string): { schema: string; jsonInput: string; binaryInput: string } | undefined {
  try {
    const input = JSON.parse(value) as Record<string, unknown> | null
    if (typeof input?.schema === 'string' && typeof input.jsonInput === 'string' && typeof input.binaryInput === 'string') {
      return { schema: input.schema, jsonInput: input.jsonInput, binaryInput: input.binaryInput }
    }
  } catch {
    // Older records can have the source editor's text directly in inputText.
  }
  return undefined
}

export function ProtobufSurface() {
  const { t } = useLocalizedMessages(protobufMessages)
  const [stacked, setStacked] = useState(false)
  const [schema, setSchema] = useState(defaultSchema)
  const [messageName, setMessageName] = useState('Person')
  const [jsonInput, setJsonInput] = useState(defaultJson)
  const [binaryInput, setBinaryInput] = useState('')
  const [format, setFormat] = useState<ProtobufBinaryFormat>('hex')
  const [tab, setTab] = useState<ProtobufTab>('json')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [wireInput, setWireInput] = useState('')
  const [wireFormat, setWireFormat] = useState<ProtobufBinaryFormat>('hex')
  const [wireOutput, setWireOutput] = useState('')
  const [hex, setHex] = useState('')
  const [base64, setBase64] = useState('')
  const [notice, setNotice] = useState<ProtobufMessageKey>()
  const toast = useToast()
  const [jsonOutput, setJsonOutput] = useState<'json' | 'binary'>('binary')
  const [convertOutput, setConvertOutput] = useState<ProtobufBinaryFormat>('base64')
  const messageNames = useMemo(() => {
    try {
      return inspectProtobufSchema(schema).messageNames
    } catch {
      return []
    }
  }, [schema])
  const copyText = tab === 'wire' ? wireOutput : tab === 'convert' ? (convertOutput === 'hex' ? hex : base64)
    : jsonOutput === 'json' ? jsonInput : binaryInput
  const session = useMemo(() => ({
    digest: JSON.stringify({
      tab,
      stacked,
      ...tab === 'json' && {
        schemaHash: contentFingerprint(schema), messageName, format,
        jsonHash: contentFingerprint(jsonInput), binaryHash: contentFingerprint(binaryInput), jsonOutput
      },
      ...tab === 'wire' && { wireInputHash: contentFingerprint(wireInput), wireOutputHash: contentFingerprint(wireOutput), wireFormat },
      ...tab === 'convert' && { hexHash: contentFingerprint(hex), base64Hash: contentFingerprint(base64), convertOutput }
    }),
    summary: t(`tab.${tab}`)
  }), [base64, binaryInput, convertOutput, format, hex, jsonInput, jsonOutput, messageName, schema, stacked, t, tab, wireFormat, wireInput, wireOutput])
  const { reportError } = useToolSessionReport('protobuf', session.digest, session.summary)
  const recordOperation = useOperationHistory('protobuf')

  useOperationRestore('protobuf', (entry) => {
    const metadata = parseOperationMetadata(entry)
    const restoredFormat = readBinaryFormat(metadata.format)
    if (metadata.direction === 'wire' || metadata.direction === 'format' || metadata.direction === 'hexToBase64' || metadata.direction === 'base64ToHex') {
      applyHistoryResult(metadata.direction, entry.inputText, entry.outputText, restoredFormat)
      return
    }
    const input = readOperationInput(entry.inputText)
    const operation = metadata.direction === 'decode' ? 'binaryToJson' : 'jsonToBinary'
    if (input) setSchema(input.schema)
    const source = input ? (operation === 'binaryToJson' ? input.binaryInput : input.jsonInput) : entry.inputText
    applyHistoryResult(operation, source, entry.outputText, restoredFormat, metadata.messageName)
  })

  function encode(): void {
    try {
      const output = encodeProtobuf(schema, messageName, jsonInput, format)
      setBinaryInput(output)
      setJsonOutput('binary')
      setNotice('notice.encoded')
      recordOperation(t('action.encode'), `${messageName} · ${format.toUpperCase()} · ${output.length}`, 'success', {
        inputText: JSON.stringify({ schema, jsonInput, binaryInput: '' }), outputText: output,
        metadata: { direction: 'encode', messageName, format }
      })
      rememberProtobuf(t('history.jsonToBinary'), jsonInput, output, `json|jsonToBinary|${messageName}|${electronBinaryFormat(format)}`)
    } catch (cause) {
      fail(cause)
    }
  }

  function decode(): void {
    try {
      const output = decodeProtobuf(schema, messageName, binaryInput, format)
      setJsonInput(output)
      setJsonOutput('json')
      setNotice('notice.decoded')
      recordOperation(t('action.decode'), `${messageName} · ${format.toUpperCase()} · ${output.length}`, 'success', {
        inputText: JSON.stringify({ schema, jsonInput: '', binaryInput }), outputText: output,
        metadata: { direction: 'decode', messageName, format }
      })
      rememberProtobuf(t('history.binaryToJson'), binaryInput, output, `json|binaryToJson|${messageName}|${electronBinaryFormat(format)}`)
    } catch (cause) {
      fail(cause)
    }
  }

  function formatProto(): void {
    const before = schema
    const output = formatProtoDefinition(schema)
    setSchema(output)
    setNotice('notice.formatted')
    recordOperation(t('action.format'), t('notice.formatted'), 'success', {
      inputText: before, outputText: output, metadata: { direction: 'format' }
    })
    rememberProtobuf(t('history.format'), before, output, 'json|format')
  }

  function decodeWireInput(): void {
    try {
      const output = inspectWire(wireInput, wireFormat)
      setWireOutput(output)
      setNotice('notice.inspected')
      recordOperation(t('action.decodeWire'), `${wireFormat.toUpperCase()} · ${output.length}`, 'success', {
        inputText: wireInput, outputText: output, metadata: { direction: 'wire', format: wireFormat }
      })
      rememberProtobuf(t('history.wire'), wireInput, output, `wire|decode|${electronBinaryFormat(wireFormat)}`)
    } catch (cause) {
      fail(cause)
    }
  }

  function convertBinary(direction: BinaryConversion): void {
    try {
      const output = direction === 'hexToBase64'
        ? convertProtobufBinary(hex, 'hex', 'base64')
        : convertProtobufBinary(base64, 'base64', 'hex')
      if (direction === 'hexToBase64') setBase64(output)
      else setHex(output)
      setConvertOutput(direction === 'hexToBase64' ? 'base64' : 'hex')
      setNotice('notice.converted')
      recordOperation(t(direction === 'hexToBase64' ? 'action.hexToBase64' : 'action.base64ToHex'), String(output.length), 'success', {
        inputText: direction === 'hexToBase64' ? hex : base64, outputText: output, metadata: { direction }
      })
      rememberProtobuf(t(direction === 'hexToBase64' ? 'history.hexToBase64' : 'history.base64ToHex'), direction === 'hexToBase64' ? hex : base64, output, `convert|${direction}`)
    } catch (cause) {
      fail(cause)
    }
  }

  async function copyResult(): Promise<void> {
    try {
      await clipboardApi.writeText(copyText)
      toast({ tone: 'success', message: t('action.copied') })
    } catch {
      toast({ tone: 'error', message: t('error.clipboard') })
    }
  }

  function rememberProtobuf(summary: string, inputText: string, outputText: string, extraData: string): void {
    if (!inputText.trim() && !outputText.trim()) return
    void localDataApi.saveFuncHistory({ funcType: 'protobuf', summary, inputText, outputText, extraData }).catch(() => undefined)
  }

  function applyProtobufHistory(record: { extraData: string | null; inputText: string; outputText: string; summary: string }): void {
    const [historyTab, operation, historyMessage, historyFormat] = (record.extraData ?? '').split('|')
    if (historyTab === 'wire' && operation === 'decode') {
      const restoredFormat = readBinaryFormat(historyFormat) ?? readBinaryFormat(historyMessage)
      applyHistoryResult('wire', record.inputText, record.outputText, restoredFormat)
    } else if (historyTab === 'json' || historyTab === 'convert') {
      applyHistoryResult(operation, record.inputText, record.outputText, readBinaryFormat(historyFormat), historyMessage)
    } else {
      const restoredOperation = javaProtobufOperations.get(operation)
      if (!restoredOperation) return
      const [, messageName, format] = record.summary.match(/ - (.*?)\s*\((Hex|Base64)\)\s*$/i) ?? []
      const restoredFormat = readBinaryFormat(restoredOperation === 'wire' ? record.summary.split(' - ').at(-1) : format)
      applyHistoryResult(restoredOperation, record.inputText, record.outputText, restoredFormat, messageName)
    }
  }

  function applyHistoryResult(operation: string, inputText: string, outputText: string, restoredFormat?: ProtobufBinaryFormat, restoredMessage?: unknown): void {
    switch (operation) {
      case 'wire':
        selectTab('wire')
        setWireInput(inputText)
        setWireOutput(outputText)
        if (restoredFormat) setWireFormat(restoredFormat)
        break
      case 'hexToBase64':
      case 'base64ToHex':
        selectTab('convert')
        setHex(operation === 'hexToBase64' ? inputText : outputText)
        setBase64(operation === 'hexToBase64' ? outputText : inputText)
        setConvertOutput(operation === 'hexToBase64' ? 'base64' : 'hex')
        break
      case 'format':
        selectTab('json')
        setSchema(outputText)
        break
      case 'jsonToBinary':
      case 'binaryToJson':
        selectTab('json')
        setJsonInput(operation === 'jsonToBinary' ? inputText : outputText)
        setBinaryInput(operation === 'jsonToBinary' ? outputText : inputText)
        setJsonOutput(operation === 'jsonToBinary' ? 'binary' : 'json')
        if (typeof restoredMessage === 'string' && restoredMessage) setMessageName(restoredMessage)
        if (restoredFormat) setFormat(restoredFormat)
        break
    }
  }

  function selectTab(next: ProtobufTab): void {
    setTab(next)
    setNotice(undefined)
  }

  function fail(cause: unknown): void {
    setNotice(undefined)
    const message = cause instanceof ProtobufToolError
      ? t(`error.${cause.code}`, cause.values)
      : cause instanceof Error ? cause.message : String(cause)
    toast({ tone: 'error', message })
  }

  return (
    <main className="conversion-workbench protobuf-workbench">
      <h1 className="visually-hidden">Protobuf</h1>
      <ConversionToolbar<ProtobufTab> label="Protobuf" active={tab} onChange={selectTab}
        labels={{ json: t('tab.json'), wire: t('tab.wire'), convert: t('tab.convert') }}
        stacked={stacked} onLayoutChange={setStacked} historyLabel={t('action.history')} onHistory={() => setHistoryOpen(true)} />
      <span className="protobuf-notice visually-hidden" role="status">{notice && t(notice)}</span>

      {tab === 'json' && <ResizableColumns id="protobuf-json" stacked={stacked} className="protobuf-grid"
        defaultSizes={[0.34, 0.66]} minPaneWidths={[240, 420]}>
        <section className="protobuf-schema">
          <header>
            <span>{t('pane.schema')}</span>
            <button className="tool-dialog-command" type="button" onClick={formatProto}><Braces size={14} />{t('action.format')}</button>
          </header>
          <CodeEditor
            ariaLabel={t('pane.schema')}
            value={schema}
            onChange={setSchema}
            className="text-code-editor conversion-editor"
          />
          <div className="protobuf-schema__options">
            <label>
              {t('field.message')}
              <input value={messageName} list="protobuf-message-types" spellCheck={false}
                onChange={(event) => setMessageName(event.target.value)} />
              <datalist id="protobuf-message-types">
                {messageNames.map((name) => <option key={name} value={name} />)}
              </datalist>
            </label>
            <label>
              {t('field.binaryFormat')}
              <BinaryFormatSelect format={format} onChange={setFormat} />
            </label>
          </div>
        </section>

        <section className="protobuf-convert" data-pane-layout={stacked ? 'stacked' : undefined}>
          <ConversionPane label="JSON" ariaLabel={t('aria.json')} language={jsonLanguage} value={jsonInput} onChange={setJsonInput}
            actions={<SendToolText source="protobuf" value={jsonInput} label="JSON" />} />
          <div className="protobuf-actions">
            <button className="tool-dialog-command tool-dialog-command--primary" type="button" onClick={encode}>
              <ArrowRight className="pane-direction-arrow" size={14} />{t('action.encode')}
            </button>
            <button className="tool-dialog-command" type="button" onClick={decode}>
              <ArrowLeft className="pane-direction-arrow" size={14} />{t('action.decode')}
            </button>
          </div>
          <ConversionPane label={t('pane.binary')}
            ariaLabel={t('aria.binary')} value={binaryInput} onChange={setBinaryInput} />
        </section>
      </ResizableColumns>}

      {tab === 'wire' && (
        <ResizableColumns id="protobuf-wire" stacked={stacked} className="protobuf-io"
          defaultSizes={[1, 0.28, 1]} minPaneWidths={[240, 110, 240]}>
          <ConversionPane label={t('pane.wireInput')} value={wireInput} onChange={setWireInput} />
          <div className="protobuf-actions">
            <BinaryFormatSelect ariaLabel={t('field.binaryFormat')} format={wireFormat} onChange={setWireFormat} />
            <button className="tool-dialog-command tool-dialog-command--primary" type="button" onClick={decodeWireInput}><Play size={14} />{t('action.decodeWire')}</button>
          </div>
          <ConversionPane label={t('pane.wireOutput')} value={wireOutput} />
        </ResizableColumns>
      )}

      {tab === 'convert' && (
        <ResizableColumns id="protobuf-convert" stacked={stacked} className="protobuf-io"
          defaultSizes={[1, 0.28, 1]} minPaneWidths={[240, 110, 240]}>
          <ConversionPane label="Hex" value={hex} onChange={setHex} />
          <div className="protobuf-actions">
            <button className="tool-dialog-command tool-dialog-command--primary" type="button" onClick={() => convertBinary('hexToBase64')}>
              <ArrowRight className="pane-direction-arrow" size={14} />{t('action.hexToBase64')}
            </button>
            <button className="tool-dialog-command" type="button" onClick={() => convertBinary('base64ToHex')}>
              <ArrowLeft className="pane-direction-arrow" size={14} />{t('action.base64ToHex')}
            </button>
          </div>
          <ConversionPane label="Base64" value={base64} onChange={setBase64} />
        </ResizableColumns>
      )}

      <button className="tool-dialog-command protobuf-copy" type="button" disabled={!copyText} onClick={() => void copyResult()}>
        <Copy size={14} />{t('action.copy')}
      </button>
      {reportError && <p className="tool-surface-report-error" role="alert">{t('report.error', { error: reportError })}</p>}
      <FuncHistoryDialog open={historyOpen} funcType="protobuf" onClose={() => setHistoryOpen(false)} onApply={(record) => {
        applyProtobufHistory(record)
      }} />
    </main>
  )
}

function BinaryFormatSelect({ ariaLabel, format, onChange }: {
  ariaLabel?: string
  format: ProtobufBinaryFormat
  onChange: (value: ProtobufBinaryFormat) => void
}) {
  return <select aria-label={ariaLabel} value={format} onChange={(event) => onChange(event.target.value as ProtobufBinaryFormat)}>
    <option value="hex">Hex</option>
    <option value="base64">Base64</option>
  </select>
}
