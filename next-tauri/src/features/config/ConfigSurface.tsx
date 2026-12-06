import { yaml as yamlLanguage } from '@codemirror/lang-yaml'
import { ArrowLeft, ArrowRight, Copy, History, Sparkles, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { localDataApi } from '../../platform/api/localDataApi'
import { CodeEditor } from '../../shared/CodeEditor'
import { PaneLayoutButton } from '../../shared/components/PaneLayoutButton'
import { contentFingerprint } from '../../shared/fingerprint'
import { ResizableThreeColumns } from '../../shared/ResizableThreeColumns'
import { FuncHistoryDialog } from '../history/FuncHistoryDialog'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import { useOperationHistory } from '../history/useOperationHistory'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { configMessages } from './configMessages'
import { formatYaml, propertiesToYaml, validateYaml, yamlToProperties } from './configTools'
import './configWorkspace.css'

type Conversion = 'toYaml' | 'toProperties'
type ConfigAction = Conversion | 'validate' | 'format'
type ConfigTab = 'convert' | 'validate'
type Notice = { text: string; error?: boolean }
type Validation = ReturnType<typeof validateYaml>

const yamlSyntax = yamlLanguage()
const actionLabels = {
  toYaml: 'action.toYaml',
  toProperties: 'action.toProperties',
  validate: 'action.validate',
  format: 'action.format'
} as const

function readAction(value: unknown): ConfigAction | undefined {
  switch (value) {
    case 'toYaml':
    case 'Prop2Yml':
      return 'toYaml'
    case 'toProperties':
    case 'Yml2Prop':
      return 'toProperties'
    case 'validate':
    case 'YamlValidate':
      return 'validate'
    case 'format':
    case 'YamlFormat':
      return 'format'
    default:
      return undefined
  }
}

function readLegacyPair(input: string): { yaml: string; properties: string } | undefined {
  try {
    const data = JSON.parse(input) as { yaml?: unknown; properties?: unknown } | null
    if (typeof data?.yaml === 'string' && typeof data.properties === 'string') {
      return { yaml: data.yaml, properties: data.properties }
    }
  } catch {
    // Early operation records can contain the input directly.
  }
  return undefined
}

export function ConfigSurface() {
  const { t } = useLocalizedMessages(configMessages)
  const [tab, setTab] = useState<ConfigTab>('convert')
  const [stacked, setStacked] = useState(false)
  const [yaml, setYaml] = useState('')
  const [properties, setProperties] = useState('server.port=8080\napp.name=MooTool\napp.locales[0]=zh-CN\napp.locales[1]=en-US')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [validateSource, setValidateSource] = useState('app:\n  name: MooTool\n  enabled: true\n')
  const [check, setCheck] = useState<{ input: string; result: Validation }>()
  const [notice, setNotice] = useState<Notice>()
  const validation = check?.input === validateSource ? check.result : undefined
  const validationText = validation ? describeValidation(validation) : t('validation.prompt')
  const validateTab = tab === 'validate'
  const session = useMemo(() => ({
    digest: JSON.stringify({
      tab,
      stacked,
      yaml: contentFingerprint(yaml),
      properties: contentFingerprint(properties),
      validationSource: contentFingerprint(validateSource),
      valid: validation?.valid
    }),
    summary: t('session.summary', { yaml: yaml.length, properties: properties.length })
  }), [properties, stacked, t, tab, validateSource, validation?.valid, yaml])
  const { reportError } = useToolSessionReport('config', session.digest, session.summary)
  const recordOperation = useOperationHistory('config')

  useOperationRestore('config', (entry) => {
    const metadata = parseOperationMetadata(entry)
    const action = readAction(metadata.direction)
    if (action) {
      restore(action, entry.inputText, entry.outputText, entry.status === 'error')
    } else {
      const legacy = readLegacyPair(entry.inputText)
      const direction = metadata.target === 'properties' ? 'toProperties' : 'toYaml'
      if (legacy && entry.status === 'error') {
        activateTab('convert')
        setYaml(legacy.yaml)
        setProperties(legacy.properties)
      } else {
        const input = legacy ? (direction === 'toYaml' ? legacy.properties : legacy.yaml) : entry.inputText
        restore(direction, input, entry.outputText, entry.status === 'error')
      }
    }
    if (entry.status === 'error' && action !== 'validate' && action !== 'format' && entry.summary) {
      setNotice({ text: entry.summary, error: true })
    }
  })

  function activateTab(next: ConfigTab): void {
    setTab(next)
    setNotice(undefined)
  }

  function describeValidation(result: Validation): string {
    return result.valid ? t('validation.detailValid') : t('validation.detailInvalid', { message: result.message })
  }

  function restore(action: ConfigAction, input: string, output: string, failed = false): void {
    if (action === 'validate' || action === 'format') {
      activateTab('validate')
      const document = action === 'format' && !failed ? output : input
      setValidateSource(document)
      setCheck({ input: document, result: validateYaml(document) })
      return
    }
    activateTab('convert')
    if (action === 'toProperties') {
      setYaml(input)
      if (!failed) setProperties(output)
    } else {
      setProperties(input)
      if (!failed) setYaml(output)
    }
  }

  function saveToolHistory(action: ConfigAction, inputText: string, outputText: string): void {
    void localDataApi.saveFuncHistory({
      funcType: 'ymlProperties',
      summary: t(actionLabels[action]),
      inputText,
      outputText,
      extraData: action
    }).catch(() => undefined)
  }

  function showError(action: ConfigAction, input: string, cause: unknown): void {
    const message = cause instanceof Error ? cause.message : String(cause)
    setNotice({ text: message, error: true })
    recordOperation(t(actionLabels[action]), message, 'error', { inputText: input, metadata: { direction: action } })
  }

  function convert(direction: Conversion): void {
    const forward = direction === 'toYaml'
    const input = forward ? properties : yaml
    try {
      const output = forward ? propertiesToYaml(input) : yamlToProperties(input)
      if (forward) setYaml(output)
      else setProperties(output)
      setNotice({ text: t(forward ? 'notice.toYaml' : 'notice.toProperties') })
      recordOperation(t(actionLabels[direction]), input.length + ' → ' + output.length, 'success', {
        inputText: input,
        outputText: output,
        metadata: { direction }
      })
      saveToolHistory(direction, input, output)
    } catch (cause) {
      showError(direction, input, cause)
    }
  }

  function changeValidationSource(input: string): void {
    if (input === validateSource) return
    setValidateSource(input)
    setCheck(undefined)
    setNotice(undefined)
  }

  function validateDocument(): void {
    const result = validateYaml(validateSource)
    const message = describeValidation(result)
    setCheck({ input: validateSource, result })
    setNotice(undefined)
    recordOperation(t(actionLabels.validate), message, result.valid ? 'success' : 'error', {
      inputText: validateSource, outputText: message, metadata: { direction: 'validate', valid: result.valid }
    })
    saveToolHistory('validate', validateSource, message)
  }

  function formatDocument(): void {
    try {
      const output = formatYaml(validateSource)
      setValidateSource(output)
      setCheck({ input: output, result: { valid: true, message: '' } })
      setNotice({ text: t('notice.formatted') })
      recordOperation(t(actionLabels.format), validateSource.length + ' → ' + output.length, 'success', {
        inputText: validateSource, outputText: output, metadata: { direction: 'format' }
      })
      saveToolHistory('format', validateSource, output)
    } catch (cause) {
      const result = validateYaml(validateSource)
      setCheck({ input: validateSource, result })
      if (result.valid) showError('format', validateSource, cause)
      else {
        setNotice(undefined)
        recordOperation(t(actionLabels.format), describeValidation(result), 'error', {
          inputText: validateSource, metadata: { direction: 'format' }
        })
      }
    }
  }

  async function copy(value: string): Promise<void> {
    try {
      await clipboardApi.writeText(value)
      setNotice({ text: t('action.copied') })
    } catch {
      setNotice({ text: t('notice.copyFailed'), error: true })
    }
  }

  return (
    <main className="config-workbench">
      <h1 className="visually-hidden">YAML / Properties</h1>
      <header className="utility-toolbar conversion-toolbar">
        <div className="utility-segments" role="tablist">
          {(['convert', 'validate'] as const).map((id) => (
            <button className={tab === id ? 'utility-segment utility-segment--active' : 'utility-segment'}
              key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => activateTab(id)}>
              {t(`tab.${id}`)}
            </button>
          ))}
        </div>
        <span className="conversion-toolbar__space" data-tauri-drag-region aria-hidden="true" />
        <div className="conversion-toolbar__actions">
          <div className="config-layout-toggle"><PaneLayoutButton stacked={stacked} onChange={setStacked} iconOnly /></div>
          <button className="toolbar-button" type="button" onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true })
            setHistoryOpen(true)
          }}><History size={14} />{t('action.history')}</button>
          {!validateTab && <button className="toolbar-button" type="button" aria-label={t('action.clear')} onClick={() => {
            setYaml('')
            setProperties('')
            setNotice(undefined)
          }}><Trash2 size={14} /></button>}
        </div>
      </header>

      {notice && <p className={notice.error ? 'config-notice config-notice--error' : 'config-notice'}
        role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}

      {validateTab ? (
        <ResizableThreeColumns key="validate" id="config-validate" stacked={stacked} className="config-layout config-layout--validation conversion-layout"
          initialLeft={1} initialRight={0.6} defaultSizes={[1, 0.32, 0.6]} minLeft={240} minCenter={110} minRight={220}>
          <ConfigPane label="YAML" value={validateSource} onChange={changeValidationSource} onCopy={() => void copy(validateSource)} />
          <div className="config-actions">
            <button className="primary-button" type="button" onClick={validateDocument}>{t('action.validate')}</button>
            <button className="secondary-button" type="button" onClick={formatDocument}><Sparkles size={14} />{t('action.format')}</button>
          </div>
          <section className="config-validation-pane" aria-labelledby="config-validation-title">
            <h2 id="config-validation-title">{t('validation.title')}</h2>
            <output className="config-validation-output" data-valid={validation?.valid}>{validationText}</output>
          </section>
        </ResizableThreeColumns>
      ) : (
        <ResizableThreeColumns key="convert" id="config-convert" stacked={stacked} className="config-layout conversion-layout"
          initialLeft={1} initialRight={1} defaultSizes={[1, 0.28, 1]} minLeft={240} minCenter={110} minRight={240}>
          <ConfigPane label="Properties" value={properties} onChange={setProperties} onCopy={() => void copy(properties)} />
          <div className="config-actions">
            <button className="conversion-action" type="button" onClick={() => convert('toYaml')}>
              <ArrowRight className="pane-direction-arrow" />{t('action.toYaml')}
            </button>
            <button className="conversion-action" type="button" onClick={() => convert('toProperties')}>
              <ArrowLeft className="pane-direction-arrow" />{t('action.toProperties')}
            </button>
          </div>
          <ConfigPane label="YAML" value={yaml} onChange={setYaml} onCopy={() => void copy(yaml)} />
        </ResizableThreeColumns>
      )}

      {reportError && <p className="tool-surface-report-error" role="alert">{t('report.error', { error: reportError })}</p>}
      {historyOpen && <FuncHistoryDialog funcType="ymlProperties" onClose={() => setHistoryOpen(false)} onApply={(record) => {
        restore(readAction(record.extraData) ?? 'toYaml', record.inputText, record.outputText)
        setHistoryOpen(false)
      }} />}
    </main>
  )
}

function ConfigPane({ label, value, onChange, onCopy }: {
  label: 'YAML' | 'Properties'
  value: string
  onChange(value: string): void
  onCopy(): void
}) {
  const { t } = useLocalizedMessages(configMessages)
  return (
    <section className="conversion-pane">
      <header>
        <span>{label}</span>
        <button className="toolbar-button config-copy" type="button" aria-label={t('action.copyPane', { type: label })}
          disabled={!value} onClick={onCopy}><Copy size={14} /></button>
      </header>
      <CodeEditor ariaLabel={t('editor.label', { type: label })} value={value} onChange={onChange}
        language={label === 'YAML' ? yamlSyntax : undefined} className="conversion-code-editor" />
    </section>
  )
}
