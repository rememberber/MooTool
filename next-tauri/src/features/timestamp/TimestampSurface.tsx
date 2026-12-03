import { ArrowDown, ArrowUp, CheckCircle2, Clock3, Copy, Expand, History, TriangleAlert, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocalizedMessages, type LocalizedMessageKey, type MessageValues } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { localDataApi } from '../../platform/api/localDataApi'
import { contentFingerprint } from '../../shared/fingerprint'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { FuncHistoryDialog } from '../history/FuncHistoryDialog'
import { useOperationHistory } from '../history/useOperationHistory'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import {
  commonTimezones,
  formatLocalTime,
  formatTimezoneLabel,
  localToTimestamp,
  quickTimezones,
  restoreTimeConversion,
  timestampToLocal,
  type TimestampUnit
} from './timeTools'
import { timestampMessages } from './timestampMessages'
import './timestampSurface.css'

type TimestampMessageKey = LocalizedMessageKey<typeof timestampMessages>
type Feedback = { kind: 'success' | 'error'; key: TimestampMessageKey; values?: MessageValues }

export function TimestampSurface({ active = true }: { active?: boolean }) {
  const { t, locale } = useLocalizedMessages(timestampMessages)
  const systemZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const [now, setNow] = useState(() => Date.now())
  const [timestamp, setTimestamp] = useState(() => String(Math.trunc(now / 1000)))
  const [localTime, setLocalTime] = useState(() => formatLocalTime(now, systemZone))
  const [unit, setUnit] = useState<TimestampUnit>('second')
  const [zone, setZone] = useState(systemZone)
  const [feedback, setFeedback] = useState<Feedback>()
  const [historyOpen, setHistoryOpen] = useState(false)
  const [clockOpen, setClockOpen] = useState(false)
  const zoneOptions = useMemo(() => Array.from(new Set([systemZone, ...commonTimezones, zone])), [systemZone, zone])
  const valid = feedback?.kind !== 'error'
  const session = useMemo(() => ({
    digest: JSON.stringify({
      timestampLength: timestamp.length,
      timestampHash: contentFingerprint(timestamp),
      localHash: contentFingerprint(localTime),
      unit,
      zone,
      valid
    }),
    summary: `${t(unit === 'second' ? 'unit.second' : 'unit.millisecond')} · ${zone}`
  }), [localTime, t, timestamp, unit, valid, zone])
  const { reportError } = useToolSessionReport('timestamp', session.digest, session.summary)
  const recordOperation = useOperationHistory('timestamp')

  function applyConversion(input: string, output: string, metadata: Record<string, unknown>): void {
    const restored = restoreTimeConversion(input, output, metadata)
    if (restored.zone !== undefined) setZone(restored.zone)
    if (restored.unit !== undefined) setUnit(restored.unit)
    if (restored.timestamp !== undefined) setTimestamp(restored.timestamp)
    if (restored.localTime !== undefined) setLocalTime(restored.localTime)
    setFeedback(undefined)
  }

  useOperationRestore('timestamp', (entry) => {
    applyConversion(entry.inputText, entry.outputText, parseOperationMetadata(entry))
  })

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (feedback?.kind !== 'success') return
    const timer = window.setTimeout(() => setFeedback(undefined), 3200)
    return () => window.clearTimeout(timer)
  }, [feedback])

  function toLocal(): void {
    try {
      const result = timestampToLocal(timestamp, unit, zone, locale)
      setLocalTime(result.localTime)
      setUnit(result.unit)
      setFeedback({ kind: 'success', key: 'notice.toLocal', values: { zone } })
      saveConversion('toLocal', timestamp, result.localTime, result.unit)
    } catch {
      setFeedback({ kind: 'error', key: 'error.timestamp' })
    }
  }

  function toTimestamp(): void {
    try {
      const result = localToTimestamp(localTime, unit, zone)
      setTimestamp(result)
      setFeedback({ kind: 'success', key: 'notice.toTimestamp' })
      saveConversion('toTimestamp', localTime, result, unit)
    } catch {
      setFeedback({ kind: 'error', key: 'error.localTime' })
    }
  }

  function selectZone(nextZone: string): void {
    setZone(nextZone)
    setLocalTime(formatLocalTime(now, nextZone))
    setFeedback(undefined)
  }

  async function copy(value: string): Promise<void> {
    try {
      await clipboardApi.writeText(value)
      setFeedback({ kind: 'success', key: 'notice.copied' })
    } catch {
      setFeedback({ kind: 'error', key: 'error.clipboard' })
    }
  }

  function saveConversion(direction: 'toLocal' | 'toTimestamp', inputText: string, outputText: string, effectiveUnit: TimestampUnit): void {
    const metadata = { direction, zone, unit: effectiveUnit }
    void localDataApi.saveFuncHistory({
      funcType: 'timeConvert',
      summary: direction === 'toLocal' ? t('notice.toLocal', { zone }) : t('notice.toTimestamp'),
      inputText,
      outputText,
      extraData: JSON.stringify(metadata)
    }).catch(() => undefined)
    recordOperation(t(direction === 'toLocal' ? 'action.toLocal' : 'action.toTimestamp'),
      `${inputText} · ${zone} → ${outputText}`, 'success', { inputText, outputText, metadata })
  }

  const currentSeconds = String(Math.trunc(now / 1000))
  const currentLocal = formatLocalTime(now, zone)

  return (
    <main className="time-workbench">
      <h1 className="visually-hidden">{t('title')}</h1>
      <div className="time-workspace">
        <section className="time-current-band">
          <h2>{t('current.heading')}</h2>
          <div className="time-current-band__values">
            <TimeValue label={t('current.unix')} value={currentSeconds} onCopy={() => void copy(currentSeconds)} />
            <TimeValue label={`${t('current.local')} · ${zone}`} value={currentLocal} onCopy={() => void copy(currentLocal)} />
          </div>
          <span className="time-current-band__drag-zone" data-tauri-drag-region aria-hidden="true" />
          <div className="time-current-band__actions">
            <button className="time-toolbar-button" type="button" onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true })
              setHistoryOpen(true)
            }}><History size={14} />{t('action.history')}</button>
            <button className="time-toolbar-button" type="button" onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true })
              setClockOpen(true)
            }}><Expand size={14} />{t('action.clock')}</button>
            <div className="time-zone-status"><Clock3 size={14} />{formatTimezoneLabel(zone, now, t('timezone.invalid'))}</div>
          </div>
        </section>

        <section className="time-zone-band">
          <label htmlFor="time-zone">{t('field.timezone')}</label>
          <select id="time-zone" value={zone} onChange={(event) => selectZone(event.currentTarget.value)}>
            {zoneOptions.map((item) => (
              <option value={item} key={item}>{formatTimezoneLabel(item, now, t('timezone.invalid'))}</option>
            ))}
          </select>
          <div className="time-quick-zones">
            {quickTimezones.map((item) => (
              <button className="time-zone-button" type="button" key={item.zone}
                aria-pressed={zone === item.zone} onClick={() => selectZone(item.zone)}>{item.label}</button>
            ))}
          </div>
        </section>

        <section className="time-converter">
          <div className="time-field-group">
            <label htmlFor="timestamp-input">{t('field.timestamp')}</label>
            <div className="time-input-row">
              <input id="timestamp-input" value={timestamp} inputMode="numeric"
                onChange={(event) => setTimestamp(event.currentTarget.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) toLocal() }} />
              <select aria-label={t('field.timestamp')} value={unit} onChange={(event) => setUnit(event.currentTarget.value as TimestampUnit)}>
                <option value="second">{t('unit.second')}</option>
                <option value="millisecond">{t('unit.millisecond')}</option>
              </select>
              <TimeCopyButton onCopy={() => void copy(timestamp)} />
            </div>
          </div>

          <div className="time-convert-actions">
            <button className="time-convert-button" type="button" onClick={toLocal}><ArrowDown size={15} />{t('action.toLocal')}</button>
            <button className="time-convert-button" type="button" onClick={toTimestamp}><ArrowUp size={15} />{t('action.toTimestamp')}</button>
          </div>

          <div className="time-field-group">
            <label htmlFor="local-time-input">{t('field.local', { zone })}</label>
            <div className="time-input-row">
              <input id="local-time-input" value={localTime} aria-describedby="time-format-hint"
                onChange={(event) => setLocalTime(event.currentTarget.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) toTimestamp() }} />
              <span id="time-format-hint" className="time-format-hint">{t('format.hint')}</span>
              <TimeCopyButton onCopy={() => void copy(localTime)} />
            </div>
          </div>
        </section>
      </div>

      {active && feedback && (
        <div className={feedback.kind === 'error' ? 'time-feedback time-feedback--error' : 'time-feedback'}
          role={feedback.kind === 'error' ? 'alert' : 'status'}>
          {feedback.kind === 'error' ? <TriangleAlert size={16} /> : <CheckCircle2 size={16} />}
          <span>{t(feedback.key, feedback.values)}</span>
          <button className="time-toolbar-button" type="button" aria-label={t('action.closeFeedback')} onClick={() => setFeedback(undefined)}><X size={14} /></button>
        </div>
      )}
      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
      {active && historyOpen && (
        <FuncHistoryDialog
          funcType="timeConvert"
          onClose={() => setHistoryOpen(false)}
          onApply={(record) => applyConversion(record.inputText, record.outputText, parseOperationMetadata({ metadataJson: record.extraData ?? '{}' }))}
        />
      )}
      {active && clockOpen && <ClockOverlay now={now} zone={zone} onClose={() => setClockOpen(false)} />}
    </main>
  )
}

function ClockOverlay({ now, zone, onClose }: { now: number; zone: string; onClose(): void }) {
  const { t } = useLocalizedMessages(timestampMessages)
  const dialog = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const [date, time] = formatLocalTime(now, zone).split(' ')

  useLayoutEffect(() => {
    const modal = dialog.current
    if (!modal) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    modal.showModal()
    closeButton.current?.focus({ preventScroll: true })
    return () => {
      modal.close()
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])

  return createPortal(
    <dialog ref={dialog} className="clock-overlay" role="dialog" aria-modal="true" aria-label={t('action.clock')}
      onCancel={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Tab') {
          event.preventDefault()
          closeButton.current?.focus()
        } else if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }
      }}>
      <button ref={closeButton} type="button" aria-label={t('action.closeClock')} onClick={onClose}><X size={18} /></button>
      <span>{zone}</span>
      <strong>{time}</strong>
      <time dateTime={date}>{date}</time>
    </dialog>,
    document.body
  )
}

function TimeValue({ label, value, onCopy }: { label: string; value: string; onCopy(): void }) {
  return (
    <div className="time-current-value">
      <span>{label}</span>
      <strong>{value}</strong>
      <span className="time-current-value__copy"><TimeCopyButton onCopy={onCopy} /></span>
    </div>
  )
}

function TimeCopyButton({ onCopy }: { onCopy(): void }) {
  const { t } = useLocalizedMessages(timestampMessages)
  const label = t('action.copy')
  return <button className="time-copy-button" type="button" aria-label={label} title={label} onClick={onCopy}><Copy size={14} /></button>
}
