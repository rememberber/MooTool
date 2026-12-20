import { describe, expect, it } from 'vitest'
import { calculationDraftPatch } from './calculatorHistory'
import { defaultCalculatorDraft, normalizeCalculatorDraft } from './calculatorDraft'

describe('calculator draft', () => {
  it('uses the Electron defaults when nothing is stored', () => {
    expect(normalizeCalculatorDraft(null)).toEqual(defaultCalculatorDraft)
    expect(normalizeCalculatorDraft({ expression: 12, floatBits: 64, log: ['ok', 1] })).toEqual(defaultCalculatorDraft)
  })

  it('keeps the latest twelve results when reopening a long log', () => {
    const log = Array.from({ length: 16 }, (_, index) => String(16 - index))
    expect(normalizeCalculatorDraft({ log }).log).toEqual(log.slice(0, 12))
  })

  it('restores integer operands and IEEE settings from older history records', () => {
    expect(calculationDraftPatch('', ' -42,18 ', '6', { operation: 'gcd' }))
      .toEqual({ gcdFirst: '-42', gcdSecond: '18', result: '6' })
    expect(calculationDraftPatch('', '3ff0000000000000', '1', { operation: 'floatHexToDec', floatBits: 64 }))
      .toMatchObject({ floatBits: '64', floatDecimal: '1', floatHex: '3ff0000000000000' })
    expect(calculationDraftPatch('IEEE 754 32 (little) HEX → DEC', '0000803f', '1', { floatBits: 16, floatByteOrder: '?' }))
      .toMatchObject({ floatBits: '32', floatByteOrder: 'little' })
  })

  it('keeps the Electron fields and an explicit JavaScript-sized float draft', () => {
    expect(normalizeCalculatorDraft({
      expression: '7*8',
      hex: 'abcd',
      floatBits: '64',
      floatByteOrder: 'little',
      gcdFirst: '8',
      log: ['表达式: 7*8 = 56']
    })).toMatchObject({
      expression: '7*8',
      hex: 'abcd',
      decimal: '255',
      floatBits: '64',
      floatByteOrder: 'little',
      gcdFirst: '8',
      gcdSecond: '24',
      log: ['表达式: 7*8 = 56']
    })
  })
})
