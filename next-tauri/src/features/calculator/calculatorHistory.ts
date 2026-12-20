import type { CalculatorDraft } from './calculatorDraft'
import { calculatorMessages } from './calculatorMessages'

const baseFields = {
  hexToDec: ['hex', 'decimal'],
  decToHex: ['decimal', 'hex'],
  decToBin: ['decimal', 'binary'],
  binToDec: ['binary', 'decimal']
} as const

const integerFields = {
  gcd: ['gcdFirst', 'gcdSecond'],
  lcm: ['lcmFirst', 'lcmSecond'],
  permutation: ['permutationN', 'permutationM'],
  combination: ['combinationN', 'combinationM']
} as const

const baseOperations = ['hexToDec', 'decToHex', 'decToBin', 'binToDec'] as const
const integerOperations = ['gcd', 'lcm', 'permutation', 'combination'] as const
const operations = ['expression', 'floatHexToDec', ...baseOperations, ...integerOperations] as const
export type Calculation = typeof operations[number]

// Electron records and older Tauri records identify the operation only by their summary.
const legacySummaries = new Map<string, Calculation>()
for (const messages of Object.values(calculatorMessages)) {
  for (const operation of baseOperations) legacySummaries.set(messages[`history.${operation}`], operation)
  for (const operation of integerOperations) {
    legacySummaries.set(messages[`integer.${operation}`], operation)
    legacySummaries.set(messages[`history.${operation}`], operation)
  }
}

export function calculationDraftPatch(
  summary: string,
  input: string,
  result: string,
  metadata: Record<string, unknown>
): Partial<CalculatorDraft> {
  const floatSummary = /^IEEE 754 (32|64) \((big|little)\) HEX → DEC$/.exec(summary)
  const operation = operations.find((item) => item === metadata.operation)
    ?? (floatSummary ? 'floatHexToDec' : legacySummaries.get(summary) ?? 'expression')

  if (operation === 'floatHexToDec') {
    const recordedBits = typeof metadata.floatBits === 'number' ? String(metadata.floatBits) : metadata.floatBits
    const bits = recordedBits === '32' || recordedBits === '64' ? recordedBits : floatSummary?.[1]
    const byteOrder = metadata.floatByteOrder === 'big' || metadata.floatByteOrder === 'little'
      ? metadata.floatByteOrder : floatSummary?.[2]
    return {
      result,
      floatHex: input,
      floatDecimal: result,
      ...(bits === '32' || bits === '64' ? { floatBits: bits } : {}),
      ...(byteOrder === 'big' || byteOrder === 'little' ? { floatByteOrder: byteOrder } : {})
    }
  }
  if (operation === 'expression') return { result, expression: input }

  switch (operation) {
    case 'hexToDec':
    case 'decToHex':
    case 'decToBin':
    case 'binToDec': {
      const [inputField, outputField] = baseFields[operation]
      return { result, [inputField]: input, [outputField]: result }
    }
    default: {
      const [firstField, secondField] = integerFields[operation]
      const operands = input.split(',').map((operand) => operand.trim())
      return operands.length === 2 ? { result, [firstField]: operands[0], [secondField]: operands[1] } : { result }
    }
  }
}
