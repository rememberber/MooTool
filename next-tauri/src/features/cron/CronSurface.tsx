import { History, Play, Star } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocalizedMessages, type LocalizedMessageKey, type MessageValues } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { localDataApi } from '../../platform/api/localDataApi'
import type { AppLanguage } from '../../platform/contracts/settings'
import { contentFingerprint } from '../../shared/fingerprint'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { ToolDialog } from '../../shared/ToolDialog'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { FuncHistoryDialog } from '../history/FuncHistoryDialog'
import { useOperationHistory } from '../history/useOperationHistory'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import { ManagedFavoritesDialog } from '../favorites/ManagedFavoritesDialog'
import {
  buildCron,
  commonCronExpressions,
  cronPresets,
  defaultCronFields,
  describeCron,
  nextCronRuns,
  splitCron,
  CronToolError,
  type CronFields
} from './cronTools'
import { CronFieldEditor } from './CronFieldEditor'
import { cronMessages, javaCronHistoryLanguages } from './cronMessages'
import './cronWorkspace.css'

type CronMessageKey = LocalizedMessageKey<typeof cronMessages>
type CronError = { key: CronMessageKey; values?: MessageValues }
type CronRequest = {
  expression: string
  incomplete: boolean
  timeZone: string
  descriptionLanguage: AppLanguage
}
type CronResult = { runs: string[]; description: string } | { error: CronError }

const fieldLabels: ReadonlyArray<readonly [keyof CronFields, CronMessageKey]> = [
  ['second', 'field.second'],
  ['minute', 'field.minute'],
  ['hour', 'field.hour'],
  ['day', 'field.day'],
  ['month', 'field.month'],
  ['week', 'field.week'],
  ['year', 'field.year']
]

const timezones = [
  'UTC',
  'Asia/Shanghai',
  'Asia/Tokyo',
  'Asia/Singapore',
  'Europe/London',
  'Europe/Paris',
  'America/New_York',
  'America/Los_Angeles',
  'Australia/Sydney'
]

export function CronSurface() {
  const { t, locale } = useLocalizedMessages(cronMessages)
  const systemZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const [fields, setFields] = useState(defaultCronFields)
  const [input, setInput] = useState(() => ({ expression: buildCron(defaultCronFields), incomplete: false }))
  const [timeZone, setTimeZone] = useState(systemZone)
  const [descriptionLanguage, setDescriptionLanguage] = useState<AppLanguage>(locale)
  const [activeField, setActiveField] = useState<keyof CronFields>('second')
  const [examplesOpen, setExamplesOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [favoritesOpen, setFavoritesOpen] = useState(false)
  const [preview, setPreview] = useState<{ request: CronRequest; result: CronResult }>()
  const [notice, setNotice] = useState<{ request: CronRequest; error: CronError }>()
  const previewTimer = useRef<number | undefined>(undefined)
  const request = useMemo(() => ({ ...input, timeZone, descriptionLanguage }), [input, timeZone, descriptionLanguage])
  const { expression } = input
  const result = preview?.request === request ? preview.result : undefined
  const error = result && 'error' in result ? result.error : undefined
  const runs = result && 'runs' in result ? result.runs : undefined
  const description = result && 'description' in result ? result.description : ''
  const zoneOptions = Array.from(new Set([systemZone, ...timezones, timeZone]))

  const session = useMemo(() => ({
    digest: JSON.stringify({
      expressionHash: contentFingerprint(expression),
      expressionLength: expression.length,
      timeZone,
      descriptionLanguage,
      runCount: runs?.length ?? 0,
      valid: !error
    }),
    summary: t('session.summary', { expression, count: runs?.length ?? 0 })
  }), [descriptionLanguage, error, expression, runs?.length, t, timeZone])
  const { reportError } = useToolSessionReport('cron', session.digest, session.summary, result !== undefined)
  const recordOperation = useOperationHistory('cron')

  useEffect(() => {
    previewTimer.current = window.setTimeout(() => setPreview({ request, result: calculateCron(request) }), 180)
    return () => window.clearTimeout(previewTimer.current)
  }, [request])

  useOperationRestore('cron', (entry) => {
    restoreExpression(entry.inputText, parseOperationMetadata(entry))
  })

  function updateExpression(value: string): void {
    setInput({ expression: value, incomplete: false })
    try { setFields(splitCron(value)) } catch { /* An expression can be partial while editing. */ }
  }

  function restoreExpression(value: string, metadata: Record<string, unknown>): void {
    updateExpression(value)
    if (typeof metadata.timeZone === 'string' && metadata.timeZone) setTimeZone(metadata.timeZone)
    if (typeof metadata.descriptionLanguage !== 'string') return
    const language = javaCronHistoryLanguages.get(metadata.descriptionLanguage) ?? metadata.descriptionLanguage
    if (language === 'zh-CN' || language === 'en-US' || language === 'ja-JP') setDescriptionLanguage(language)
  }

  function updateField(key: keyof CronFields, value: string): void {
    const next = { ...fields, [key]: value }
    if (key === 'day') next.week = value.trim() === '?' ? '*' : '?'
    if (key === 'week') next.day = value.trim() === '?' ? '*' : '?'
    setFields(next)
    setInput({
      expression: fieldLabels.map(([name]) => next[name].trim()).join(' ').trimEnd(),
      incomplete: fieldLabels.some(([name]) => name !== 'year' && !next[name].trim())
    })
  }

  function resolveFields(): void {
    try {
      requireCompleteExpression(request)
      const parsedFields = splitCron(expression)
      describeCron(expression, descriptionLanguage)
      setFields(parsedFields)
      setNotice(undefined)
    } catch (cause) {
      setNotice({ request, error: cronError(cause) })
    }
  }

  function run(action: 'parse' | 'describe'): void {
    window.clearTimeout(previewTimer.current)
    setNotice(undefined)
    const next = calculateCron(request)
    setPreview({ request, result: next })
    const metadata = { timeZone, descriptionLanguage }
    const actionLabel = t(action === 'parse' ? 'action.parse' : 'action.convert')
    if ('error' in next) {
      const errorText = t(next.error.key, next.error.values)
      recordOperation(actionLabel, expression + ' · ' + errorText, 'error', { inputText: expression, metadata })
      return
    }

    const isParse = action === 'parse'
    const outputText = isParse ? next.runs.join('\n') : next.description
    void localDataApi.saveFuncHistory({
      funcType: 'cron',
      summary: isParse ? t('runs.title') : actionLabel,
      inputText: expression,
      outputText,
      extraData: JSON.stringify(metadata)
    }).catch(() => undefined)
    recordOperation(actionLabel, isParse ? [expression, timeZone, next.runs.length].join(' · ') : next.description, 'success', {
      inputText: expression,
      outputText,
      metadata: { ...metadata, description: next.description }
    })
  }

  async function copyExpression(): Promise<void> {
    try {
      await clipboardApi.writeText(expression)
      setNotice(undefined)
    } catch {
      setNotice({ request, error: { key: 'error.clipboard' } })
    }
  }

  return (
    <main className="cron-workbench">
      <h1 className="visually-hidden">Cron</h1>
      <ResizableColumns id="cron-builder" className="cron-content" initialPrimary={660} defaultSizes={[660, 340]} minPrimary={460} minSecondary={260} overlayDivider>
        <section className="cron-builder">
          <header className="cron-builder__header">
            <h2>{t('builder.title')}</h2>
            <span className="cron-builder__drag" data-tauri-drag-region aria-hidden="true" />
            <button className="toolbar-button" type="button" onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true })
              setFavoritesOpen(true)
            }}><Star size={14} />{t('favorite.title')}</button>
            <button className="toolbar-button" type="button" onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true })
              setHistoryOpen(true)
            }}><History size={14} />{t('action.history')}</button>
          </header>
          <div className="cron-fields">
            {fieldLabels.map(([key, label]) => (
              <label key={key}>
                <span>{t(label)}</span>
                <input value={fields[key]} spellCheck={false} onChange={(event) => updateField(key, event.target.value)} />
              </label>
            ))}
          </div>
          <div className="cron-field-tabs" role="tablist" aria-label={t('builder.title')}>
            {fieldLabels.map(([key, label]) => (
              <button type="button" role="tab" aria-selected={activeField === key} key={key} onClick={() => setActiveField(key)}>{t(label)}</button>
            ))}
          </div>
          <CronFieldEditor key={activeField} field={activeField} value={fields[activeField]} language={locale} onChange={(value) => updateField(activeField, value)} />
          <button className="toolbar-button" type="button" onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true })
            setExamplesOpen(true)
          }}>{t('action.examples')}</button>
          <div className="cron-presets">
            <span>{t('preset.title')}</span>
            {cronPresets.map((preset) => (
              <button className="toolbar-button" type="button" key={preset.id} onClick={() => updateExpression(preset.expression)}>
                {t(`preset.${preset.id}`)}
              </button>
            ))}
          </div>
        </section>

        <form className="cron-expression-panel" onSubmit={(event) => {
          event.preventDefault()
          run('parse')
        }}>
          <label htmlFor="cron-expression">{t('field.expression')}</label>
          <input id="cron-expression" value={expression} spellCheck={false} onChange={(event) => updateExpression(event.target.value)} />
          <select aria-label={t('field.timezone')} value={timeZone} onChange={(event) => setTimeZone(event.target.value)}>
            {zoneOptions.map((zone) => <option key={zone} value={zone}>{zone}</option>)}
          </select>
          <select aria-label={t('description.locale')} value={descriptionLanguage} onChange={(event) => setDescriptionLanguage(event.target.value as AppLanguage)}>
            <option value="zh-CN">{t('language.zh')}</option>
            <option value="en-US">{t('language.en')}</option>
            <option value="ja-JP">{t('language.ja')}</option>
          </select>
          <button className="toolbar-button" type="button" onClick={resolveFields}>{t('action.resolve')}</button>
          <button className="toolbar-button" type="button" onClick={() => run('describe')}>{t('action.convert')}</button>
          <button className="toolbar-button" type="button" onClick={() => void copyExpression()}>{t('action.copy')}</button>
          <button className="primary-button" type="submit"><Play size={14} />{t('action.parse')}</button>
          {notice?.request === request && <p className="cron-error" role="alert">{t(notice.error.key, notice.error.values)}</p>}
          <div className="cron-description">
            <span id="cron-description-label">{t('description.title')}</span>
            <output aria-labelledby="cron-description-label">{description || '—'}</output>
          </div>
        </form>
      </ResizableColumns>

      <section className="cron-runs" aria-labelledby="cron-runs-title">
        <h2 id="cron-runs-title">{t('runs.title')}</h2>
        {error && <p className="cron-error" role="alert">{t(error.key, error.values)}</p>}
        {!result && <p role="status">{t('runs.pending')}</p>}
        {runs?.length === 0 && <p>{t('runs.empty')}</p>}
        {Boolean(runs?.length) && <ol>{runs?.map((run) => <li key={run}><time>{run}</time></li>)}</ol>}
      </section>

      <ManagedFavoritesDialog open={favoritesOpen} kind="cron" currentValue={expression} onClose={() => setFavoritesOpen(false)} onApply={updateExpression} />
      {historyOpen && <FuncHistoryDialog funcType="cron" onClose={() => setHistoryOpen(false)} onApply={(record) => {
        restoreExpression(record.inputText, {
          descriptionLanguage: record.extraData,
          ...parseOperationMetadata({ metadataJson: record.extraData ?? '{}' })
        })
        setHistoryOpen(false)
      }} />}
      {examplesOpen && <ToolDialog title={t('action.examples')} closeLabel={t('action.close')} onClose={() => setExamplesOpen(false)}>
        <div className="cron-example-list">
          {commonCronExpressions.map((value, index) => (
            <button type="button" data-dialog-initial-focus={index === 0 ? '' : undefined} key={value} onClick={() => {
              updateExpression(value)
              setExamplesOpen(false)
            }}>
              <code>{value}</code>
              <span>{describeCron(value, descriptionLanguage)}</span>
            </button>
          ))}
        </div>
      </ToolDialog>}
      {reportError && <p className="tool-surface-report-error" role="alert">{t('report.error', { error: reportError })}</p>}
    </main>
  )
}

function requireCompleteExpression(request: CronRequest): void {
  if (request.incomplete) throw new CronToolError('requiredFields')
}

function calculateCron(request: CronRequest): CronResult {
  try {
    requireCompleteExpression(request)
    return {
      description: describeCron(request.expression, request.descriptionLanguage),
      runs: nextCronRuns(request.expression, request.timeZone)
    }
  } catch (cause) {
    return { error: cronError(cause) }
  }
}

function cronError(cause: unknown): CronError {
  if (cause instanceof CronToolError) return { key: `error.${cause.code}`, values: cause.values }
  return { key: 'error.invalid', values: { message: cause instanceof Error ? cause.message : String(cause) } }
}
