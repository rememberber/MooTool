import { describe, expect, it } from 'vitest'
import {
  buildCron,
  defaultCronFields,
  describeCron,
  nextCronRuns,
  splitCron
} from './cronTools'

describe('Cron tools', () => {
  it('builds and splits Quartz expressions with an optional year', () => {
    expect(buildCron(defaultCronFields)).toBe('0 * * * * ?')
    expect(splitCron('0 30 8 ? * MON-FRI 2027')).toEqual({
      second: '0',
      minute: '30',
      hour: '8',
      day: '?',
      month: '*',
      week: '2-6',
      year: '2027'
    })
    expect(() => splitCron('* * *')).toThrow('Cron requires Linux 5 fields or Quartz 6/7 fields')
  })

  it('expands named expressions without accepting inherited object keys as aliases', () => {
    expect(splitCron('@DAILY')).toEqual(splitCron('0 0 * * *'))
    expect(() => splitCron('constructor')).toThrow('Cron requires Linux 5 fields or Quartz 6/7 fields')
  })

  it('calculates deterministic future runs in the requested timezone', () => {
    expect(nextCronRuns(
      '0 0 9 ? * MON-FRI',
      'Asia/Shanghai',
      3,
      new Date('2026-07-31T01:00:00.000Z')
    )).toEqual([
      '2026-08-03 09:00:00 GMT+8',
      '2026-08-04 09:00:00 GMT+8',
      '2026-08-05 09:00:00 GMT+8'
    ])
  })

  it('supports year ranges and localized descriptions', () => {
    expect(nextCronRuns(
      '0 0 0 1 1 ? 2028',
      'UTC',
      1,
      new Date('2026-01-01T00:00:00Z')
    )[0]).toContain('2028-01-01')
    expect(describeCron('0 0 9 ? * MON-FRI', 'en-US')).toContain('09:00')
    expect(describeCron('0 0 9 ? * MON-FRI', 'zh-CN')).toBeTruthy()
    expect(nextCronRuns(
      '0 0 9 1W * ?',
      'Asia/Shanghai',
      1,
      new Date('2026-07-31T01:00:00.000Z')
    )[0]).toBe('2026-08-03 09:00:00 GMT+8')
    expect(nextCronRuns('0 0 9 L-3 * ?', 'UTC', 1, new Date('2026-02-01T00:00:00Z'))[0]).toContain('2026-02-25 09:00:00')
    expect(nextCronRuns('0 0 9 31W 2 ?', 'UTC', 1, new Date('2026-02-01T00:00:00Z'))).toEqual([])
    expect(nextCronRuns('0 0 0 31 12 ? 2026', 'UTC', 10, new Date('2026-01-01T00:00:00Z'))).toHaveLength(1)
    expect(nextCronRuns('0 0 0 1 1 ? 2005', 'UTC', 10, new Date('2026-01-01T00:00:00Z'))).toEqual([])
    expect(() => nextCronRuns('0 0 9 L-31 * ?', 'UTC', 1, new Date('2026-02-01T00:00:00Z'))).toThrow('Invalid last-day offset')
  })
})
