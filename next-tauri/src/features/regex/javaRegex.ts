export interface JavaRegexOptions {
  global: boolean
  ignoreCase: boolean
  multiline: boolean
  dotAll: boolean
}

export interface JavaRegexInput {
  pattern: string
  source: string
  options: JavaRegexOptions
}

export interface JavaRegexMatch {
  index: number
  value: string
  groups: string[]
}

export interface JavaRegexResult {
  matches: JavaRegexMatch[]
  limited: boolean
}

export function parseJavaRegexStdout(stdout: string): JavaRegexResult {
  const result: JavaRegexResult = { matches: [], limited: false }
  for (const line of stdout.split('\n')) {
    if (line.replace(/\r$/, '') === 'LIMIT') {
      result.limited = true
      continue
    }
    const [kind, index, ...groups] = line.replace(/\r$/, '').split('\t')
    if (kind === 'ERROR') throw new Error(decodeBase64(index ?? ''))
    if (kind !== 'M') continue
    const [text = '', ...captures] = groups.map((value) => decodeBase64(value))
    result.matches.push({ index: Number(index), value: text, groups: captures })
  }
  return result
}

export function validateJavaRegexInput(value: JavaRegexInput): void {
  const options = value?.options
  if (!value || typeof value.pattern !== 'string' || typeof value.source !== 'string' || !options
    || value.pattern.length > 16_000 || value.source.length > 1_000_000
    || ['global', 'ignoreCase', 'multiline', 'dotAll'].some((key) => typeof options[key as keyof JavaRegexOptions] !== 'boolean')) {
    throw new Error('Invalid regex input (pattern ≤ 16000, text ≤ 1000000 characters)')
  }
}

function decodeBase64(value: string): string {
  const binary = atob(value)
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}
