import { describe, expect, it } from 'vitest'
import { formatEnvironmentRows } from './variablePrivacy'

describe('environment export privacy', () => {
  const entries = [{ key: 'TEST_KEY', value: 'SYNTHETIC_SECRET' }, { key: 'OTHER_KEY', value: 'other' }]
  it('exports only requested rows and redacts all values by default', () => {
    const content = formatEnvironmentRows(entries.slice(0, 1))
    expect(content).toBe('TEST_KEY=[REDACTED]')
    expect(content).not.toContain('SYNTHETIC_SECRET')
    expect(content).not.toContain('OTHER_KEY')
  })
  it('preserves actual values only for an explicitly authorized export', () => {
    expect(formatEnvironmentRows(entries.slice(0, 1), true)).toBe('TEST_KEY=SYNTHETIC_SECRET')
  })
})
