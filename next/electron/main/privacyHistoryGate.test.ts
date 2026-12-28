import { describe, expect, it } from 'vitest'
import { PrivacyHistoryGate } from './privacyHistoryGate'

describe('async history privacy generation', () => {
  it('refuses a job when privacy was enabled then disabled before completion', () => {
    const gate = new PrivacyHistoryGate()
    const initial = gate.capture(false)
    expect(gate.permits(initial, false)).toBe(true)
    gate.transition(false, true)
    const privateJob = gate.capture(true)
    expect(gate.permits(initial, true)).toBe(false)
    gate.transition(true, false)
    expect(gate.permits(initial, false)).toBe(false)
    expect(gate.permits(privateJob, false)).toBe(false)
    expect(gate.permits(gate.capture(false), false)).toBe(true)
  })
  it('does not invalidate jobs on unrelated settings changes', () => {
    const gate = new PrivacyHistoryGate()
    const token = gate.capture(false)
    gate.transition(false, false)
    expect(gate.permits(token, false)).toBe(true)
  })
})
