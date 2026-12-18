import { SendToolText } from '../../shared/components/SendToolText'
import { yaml as yamlLanguage } from '@codemirror/lang-yaml'
import { ArrowLeft, ArrowRight, Copy, Trash2, WandSparkles } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { localDataApi } from '../../platform/api/localDataApi'
import { ConversionPane } from '../../shared/components/ConversionPane'
import { ConversionToolbar } from '../../shared/components/ConversionToolbar'
import { useToast } from '../../shared/ToastProvider'
import { contentFingerprint } from '../../shared/fingerprint'
import { ResizableColumns } from '../../shared/ResizableColumns'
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
  const toast = useToast()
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
        setTab('convert')
        setYaml(legacy.yaml)
        setProperties(legacy.properties)
      } else {
        const input = legacy ? (direction === 'toYaml' ? legacy.properties : legacy.yaml) : entry.inputText
        restore(direction, input, entry.outputText, entry.status === 'error')
      }
    }
    if (entry.status === 'error' && action !== 'validate' && action !== 'format' && entry.summary) {
      toast({ tone: 'error', message: entry.summary })
    }
  })

  function describeValidation(result: Validation): string {
    return result.valid ? t('validation.detailValid') : t('validation.detailInvalid', { message: result.message })
  }

  function restore(action: ConfigAction, input: string, output: string, failed = false): void {
    if (action === 'validate' || action === 'format') {
      setTab('validate')
      const document = action === 'format' && !failed ? output : input
      setValidateSource(document)
      setCheck({ input: document, result: validateYaml(document) })
      return
    }
    setTab('convert')
    if (action === 'toProperties') {
      setYaml(input)
      if (!failed) setProperties(output)
    } else {
      setProperties(input)
      if (!failed) setYaml(output)
    }
  }

  function saveToolHistory(action: ConfigAction, inputText: string, outputText: string): void {
    if (!inputText.trim() && !outputText.trim()) return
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
    toast({ tone: 'error', message })
    recordOperation(t(actionLabels[action]), message, 'error', { inputText: input, metadata: { direction: action } })
  }

  function convert(direction: Conversion): void {
    const forward = direction === 'toYaml'
    const input = forward ? properties : yaml
    try {
      const output = forward ? propertiesToYaml(input) : yamlToProperties(input)
      if (forward) setYaml(output)
      else setProperties(output)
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
  }

  function validateDocument(): void {
    const result = validateYaml(validateSource)
    const message = describeValidation(result)
    setCheck({ input: validateSource, result })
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
      recordOperation(t(actionLabels.format), validateSource.length + ' → ' + output.length, 'success', {
        inputText: validateSource, outputText: output, metadata: { direction: 'format' }
      })
      saveToolHistory('format', validateSource, output)
    } catch (cause) {
      const result = validateYaml(validateSource)
      setCheck({ input: validateSource, result })
      if (result.valid) showError('format', validateSource, cause)
      else {
        recordOperation(t(actionLabels.format), describeValidation(result), 'error', {
          inputText: validateSource, metadata: { direction: 'format' }
        })
      }
    }
  }

  async function copy(value: string): Promise<void> {
    try {
      await clipboardApi.writeText(value)
      toast({ tone: 'success', message: t('action.copied') })
    } catch {
      toast({ tone: 'error', message: t('notice.copyFailed') })
    }
  }

  return (
    <main className="conversion-workbench config-workbench">
      <h1 className="visually-hidden">YAML / Properties</h1>
      <ConversionToolbar<ConfigTab> label="YAML / Properties" active={tab} onChange={setTab}
        labels={{ convert: t('tab.convert'), validate: t('tab.validate') }}
        stacked={stacked} onLayoutChange={setStacked} historyLabel={t('action.history')} onHistory={() => setHistoryOpen(true)} />

      {validateTab ? (
        <ResizableColumns key="validate" id="config-validate" stacked={stacked} className="config-layout config-layout--validation conversion-layout" defaultSizes={[1, 0.32, 0.6]} minPaneWidths={[240, 110, 220]}>
          <ConfigPane label="YAML" value={validateSource} onChange={changeValidationSource} onCopy={() => void copy(validateSource)} />
          <div className="config-actions">
            <button className="primary-button" type="button" onClick={validateDocument}>{t('action.validate')}</button>
            <button className="secondary-button" type="button" onClick={formatDocument}><WandSparkles size={14} />{t('action.format')}</button>
          </div>
          <output className="config-validation-output" aria-label={t('validation.title')} data-valid={validation?.valid}>{validationText}</output>
        </ResizableColumns>
      ) : (
        <ResizableColumns key="convert" id="config-convert" stacked={stacked} className="config-layout conversion-layout" defaultSizes={[1, 0.28, 1]} minPaneWidths={[240, 110, 240]}>
          <ConfigPane label="Properties" value={properties} onChange={setProperties} onCopy={() => void copy(properties)}
            onClear={() => { setProperties(''); setYaml('') }} />
          <div className="config-actions">
            <button className="conversion-action" type="button" onClick={() => convert('toYaml')}>
              <ArrowRight className="pane-direction-arrow" />{t('action.toYaml')}
            </button>
            <button className="conversion-action" type="button" onClick={() => convert('toProperties')}>
              <ArrowLeft className="pane-direction-arrow" />{t('action.toProperties')}
            </button>
          </div>
          <ConfigPane label="YAML" value={yaml} onChange={setYaml} onCopy={() => void copy(yaml)} />
        </ResizableColumns>
      )}

      {reportError && <p className="tool-surface-report-error" role="alert">{t('report.error', { error: reportError })}</p>}
      <FuncHistoryDialog open={historyOpen} funcType="ymlProperties" onClose={() => setHistoryOpen(false)} onApply={(record) => {
        restore(readAction(record.extraData) ?? 'toYaml', record.inputText, record.outputText)
      }} />
    </main>
  )
}

function ConfigPane({ label, value, onChange, onCopy, onClear }: {
  label: 'YAML' | 'Properties'
  value: string
  onChange(value: string): void
  onCopy(): void
  onClear?(): void
}) {
  const { t } = useLocalizedMessages(configMessages)
  return (
    <ConversionPane label={label} ariaLabel={t('editor.label', { type: label })} value={value} onChange={onChange}
      language={label === 'YAML' ? yamlSyntax : undefined} actions={
        <>
          <SendToolText source="config" value={value} label={label} />
          {onClear && <button className="utility-copy" type="button" aria-label={t('action.clear')} title={t('action.clear')}
            onClick={onClear}><Trash2 size={14} /></button>}
          <button className="utility-copy" type="button" aria-label={t('action.copyPane', { type: label })}
            title={t('action.copyPane', { type: label })} disabled={!value} onClick={onCopy}><Copy size={14} /></button>
        </>
      } />
  )
}
