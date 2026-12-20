import { DateTime } from 'luxon'

export type TimestampUnit = 'second' | 'millisecond'
export type TimeToolErrorCode = 'timestampInteger' | 'safeRange' | 'invalidTimestamp' | 'localFormat' | 'invalidZone'

export class TimeToolError extends Error {
  constructor(readonly code: TimeToolErrorCode, readonly values?: Record<string, string>) {
    super(`TIME_TOOL_${code}`)
    this.name = 'TimeToolError'
  }
}

export const commonTimezones = [
  'UTC',
  'Asia/Shanghai',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Asia/Singapore',
  'Asia/Hong_Kong',
  'Asia/Kolkata',
  'Asia/Dubai',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Moscow',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'Australia/Sydney',
  'Pacific/Auckland'
] as const

export const quickTimezones = [
  { label: 'UTC', zone: 'UTC' },
  { label: '+8', zone: 'Asia/Shanghai' },
  { label: '+9', zone: 'Asia/Tokyo' },
  { label: '-5', zone: 'America/New_York' },
  { label: '-8', zone: 'America/Los_Angeles' },
  { label: '+1', zone: 'Europe/Paris' },
  { label: '+3', zone: 'Europe/Moscow' }
] as const

export interface TimeConversion {
  localTime: string
  unit: TimestampUnit
  milliseconds: number
  iso: string
  rfc2822: string
  weekday: string
  offset: string
}

export interface RestoredTimeConversion {
  timestamp?: string
  localTime?: string
  unit?: TimestampUnit
  zone?: string
}

export function restoreTimeConversion(
  input: string,
  output: string,
  metadata: Record<string, unknown>
): RestoredTimeConversion {
  const savedZone = typeof metadata.zone === 'string' ? metadata.zone.trim() : ''
  const zone = savedZone && DateTime.fromMillis(0, { zone: savedZone }).isValid ? savedZone : undefined
  const recordedUnit = metadata.unit === 'second' || metadata.unit === 'millisecond' ? metadata.unit : undefined
  const isTimestamp = (value: string) => /^[-+]?\d+$/.test(value.trim())
  const isLocalTime = (value: string) => /^-?\d{4,6}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value.trim())

  if (metadata.direction === 'toLocal' || (isTimestamp(input) && isLocalTime(output))) {
    const unit = inferTimestampUnit(input, recordedUnit) ?? unitFromPair(input, output, zone)
    return { timestamp: input || undefined, localTime: output || undefined, unit, zone }
  }
  if (metadata.direction === 'toTimestamp' || (isLocalTime(input) && isTimestamp(output))) {
    const unit = recordedUnit ?? inferTimestampUnit(output) ?? unitFromPair(output, input, zone)
    return { timestamp: output || undefined, localTime: input || undefined, unit, zone }
  }
  // Earlier history entries may contain only the result.
  const value = output || input
  return isTimestamp(value)
    ? { timestamp: value, unit: recordedUnit ?? inferTimestampUnit(value), zone }
    : { localTime: value || undefined, unit: recordedUnit, zone }
}

// Short millisecond timestamps overlap with seconds. Only infer a missing unit
// when one interpretation reproduces the saved wall time in the original zone.
function unitFromPair(timestamp: string, localTime: string, zone?: string): TimestampUnit | undefined {
  if (!zone || !/^[-+]?\d+$/.test(timestamp.trim())) return undefined
  const value = Number(timestamp)
  const matches = (milliseconds: number) =>
    DateTime.fromMillis(milliseconds, { zone }).toFormat('yyyy-MM-dd HH:mm:ss') === localTime.trim()
  const seconds = matches(value * 1000)
  const milliseconds = matches(value)
  if (seconds === milliseconds) return undefined
  return seconds ? 'second' : 'millisecond'
}

function inferTimestampUnit(value: string, fallback?: TimestampUnit): TimestampUnit | undefined {
  return /^[-+]?\d{13,}$/.test(value.trim()) ? 'millisecond' : fallback
}

export function timestampToLocal(
  input: string,
  unit: TimestampUnit,
  zone: string,
  locale = 'en-US'
): TimeConversion {
  const normalized = input.trim()
  if (!/^-?\d+$/.test(normalized)) throw new TimeToolError('timestampInteger')
  const detectedUnit = inferTimestampUnit(normalized, unit) ?? unit
  const value = Number(normalized)
  const milliseconds = detectedUnit === 'second' ? value * 1000 : value
  if (!Number.isSafeInteger(milliseconds)) throw new TimeToolError('safeRange')
  const dateTime = DateTime.fromMillis(milliseconds, { zone, locale })
  if (!dateTime.isValid) throw new TimeToolError('invalidTimestamp', { detail: dateTime.invalidExplanation ?? '' })
  return describeDateTime(dateTime, detectedUnit, milliseconds)
}

export function localToTimestamp(input: string, unit: TimestampUnit, zone: string): string {
  const normalized = input.trim()
  const dateTime = DateTime.fromFormat(normalized, 'yyyy-MM-dd HH:mm:ss', {
    zone,
    setZone: true,
    locale: 'en-US'
  })
  if (!dateTime.isValid || dateTime.toFormat('yyyy-MM-dd HH:mm:ss') !== normalized) {
    throw new TimeToolError('localFormat')
  }
  const milliseconds = dateTime.toMillis()
  return String(unit === 'second' ? Math.trunc(milliseconds / 1000) : milliseconds)
}

export function formatLocalTime(milliseconds: number, zone: string): string {
  const value = DateTime.fromMillis(milliseconds, { zone })
  if (!value.isValid) throw new TimeToolError('invalidZone', { zone })
  return value.toFormat('yyyy-MM-dd HH:mm:ss')
}

export function formatTimezoneLabel(zone: string, now = Date.now(), invalidLabel = 'invalid'): string {
  const dateTime = DateTime.fromMillis(now, { zone })
  if (!dateTime.isValid) return `${zone} (${invalidLabel})`
  return `${zone} (GMT${dateTime.toFormat('ZZ')})`
}

function describeDateTime(
  dateTime: DateTime,
  unit: TimestampUnit,
  milliseconds: number
): TimeConversion {
  return {
    localTime: dateTime.toFormat('yyyy-MM-dd HH:mm:ss'),
    unit,
    milliseconds,
    iso: dateTime.toISO({ suppressMilliseconds: false }) ?? '',
    rfc2822: dateTime.toRFC2822() ?? '',
    weekday: dateTime.toFormat('cccc'),
    offset: `GMT${dateTime.toFormat('ZZ')}`
  }
}
