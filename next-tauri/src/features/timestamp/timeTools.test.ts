import { describe, expect, it } from 'vitest'
import {
  formatTimezoneLabel,
  localToTimestamp,
  restoreTimeConversion,
  timestampToLocal
} from './timeTools'

describe('time conversion tools', () => {
  it('converts Unix epoch into the selected timezone', () => {
    expect(timestampToLocal('0', 'second', 'Asia/Shanghai')).toMatchObject({
      localTime: '1970-01-01 08:00:00',
      unit: 'second',
      milliseconds: 0,
      offset: 'GMT+08:00'
    })
  })

  it('auto-detects millisecond timestamps and converts back', () => {
    expect(timestampToLocal('1704067200000', 'second', 'UTC')).toMatchObject({
      localTime: '2024-01-01 00:00:00',
      unit: 'millisecond'
    })
    expect(localToTimestamp('2024-01-01 00:00:00', 'millisecond', 'UTC'))
      .toBe('1704067200000')
  })

  it('rejects malformed and nonexistent local times', () => {
    expect(() => timestampToLocal('hello', 'second', 'UTC')).toThrow('TIME_TOOL_timestampInteger')
    expect(() => localToTimestamp('2024-02-30 10:00:00', 'second', 'UTC')).toThrow('TIME_TOOL_localFormat')
  })

  it('includes the current daylight-aware offset in timezone labels', () => {
    expect(formatTimezoneLabel('Asia/Shanghai', Date.UTC(2026, 0, 1))).toBe(
      'Asia/Shanghai (GMT+08:00)'
    )
  })

  it('restores conversion direction and corrects the unit on older millisecond records', () => {
    expect(restoreTimeConversion('1704067200123', '2024-01-01 00:00:00', { zone: 'UTC', unit: 'second' })).toEqual({
      timestamp: '1704067200123', localTime: '2024-01-01 00:00:00', unit: 'millisecond', zone: 'UTC'
    })
    expect(restoreTimeConversion('1969-12-31 23:59:59', '-1000', { direction: 'toTimestamp', unit: 'millisecond', zone: 'UTC' })).toEqual({
      timestamp: '-1000', localTime: '1969-12-31 23:59:59', unit: 'millisecond', zone: 'UTC'
    })
  })

  it('infers missing units using the stored zone and both sides of a conversion', () => {
    expect(restoreTimeConversion('946684800123', '2000-01-01 08:00:00', { zone: 'Asia/Shanghai' }).unit).toBe('millisecond')
    expect(restoreTimeConversion('2000-01-01 00:00:00', '946684800', { zone: 'UTC' }).unit).toBe('second')
    expect(restoreTimeConversion('-1000', '1969-12-31 23:59:59', { zone: 'UTC' }).unit).toBe('millisecond')
    expect(restoreTimeConversion('0', '1970-01-01 00:00:00', { zone: 'UTC' }).unit).toBeUndefined()
    expect(restoreTimeConversion('42', '2000-01-01 00:00:00', { zone: 'UTC' }).unit).toBeUndefined()
    expect(restoreTimeConversion('42', '1970-01-01 00:00:42', { zone: '' }).unit).toBeUndefined()
  })

  it('reads output-only history and ignores invalid metadata', () => {
    expect(restoreTimeConversion('', '2000-01-01 00:00:00', { zone: 'Invalid/TimeZone', unit: 'minutes' })).toEqual({
      localTime: '2000-01-01 00:00:00', unit: undefined, zone: undefined
    })
  })
})
