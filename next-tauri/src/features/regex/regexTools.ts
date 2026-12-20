export interface RegexOptions {
  global: boolean
  ignoreCase: boolean
  multiline: boolean
  dotAll: boolean
  unicode: boolean
}

export interface RegexMatch {
  index: number
  end: number
  value: string
  groups: string[]
  namedGroups: Record<string, string>
}

export const commonRegexes = [
  { id: 'phone', pattern: '1[3-9]\\d{9}' },
  { id: 'email', pattern: '^[a-zA-Z0-9_-]+@[a-zA-Z0-9_-]+(\\.[a-zA-Z0-9_-]+)+$' },
  { id: 'domain', pattern: '^((http:\\/\\/)|(https:\\/\\/))?([a-zA-Z0-9]([a-zA-Z0-9\\-]{0,61}[a-zA-Z0-9])?\\.)+[a-zA-Z]{2,6}(\\/)' },
  { id: 'ipv4', pattern: '((?:(?:25[0-5]|2[0-4]\\d|[01]?\\d?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|[01]?\\d?\\d))' },
  { id: 'account', pattern: '^[a-zA-Z][a-zA-Z0-9_]{4,15}$' },
  { id: 'htmlId', pattern: '(?<=id=")[\\s\\S]*?(?=")' },
  { id: 'color', pattern: '#([a-fA-F0-9]{6})' },
  { id: 'jpg', pattern: 'http[s:]{1,2}//[^\\s\'"<>]*?.jpg' },
  { id: 'magnet', pattern: 'magnet:\\?xt=urn:btih:[0-9a-fA-F]{40,}' },
  { id: 'chinese', pattern: '^[\\u4e00-\\u9fa5]{0,}$' },
  { id: 'alnum', pattern: '^[A-Za-z0-9]+$' },
  { id: 'len3to20', pattern: '^.{3,20}$' },
  { id: 'letters26', pattern: '^[A-Za-z]+$' },
  { id: 'wordUnderscore', pattern: '^\\w+$' },
  { id: 'cnEnNum', pattern: '^[\\u4E00-\\u9FA5A-Za-z0-9_]+$' },
  { id: 'noSpecial', pattern: '[^%&\',;=?$\\x22]+' },
  { id: 'integer', pattern: '^-?[1-9]\\d*$' },
  { id: 'positiveInt', pattern: '^[1-9]\\d*$' },
  { id: 'negativeInt', pattern: '^-[1-9]\\d*$' },
  { id: 'nonNegativeInt', pattern: '^(?:[1-9]\\d*|0)$' },
  { id: 'float', pattern: '^-?([1-9]\\d*\\.\\d*|0\\.\\d*[1-9]\\d*|0?\\.0+|0)$' }
] as const

// Keep the extra Tauri patterns searchable without changing the Electron grid.
export const searchableRegexes = [
  ...commonRegexes,
  { id: 'url', pattern: "https?:\\/\\/[^\\s<>\"']+" },
  { id: 'ipv6', pattern: '(?:[\\da-fA-F]{1,4}:){7}[\\da-fA-F]{1,4}' },
  { id: 'image', pattern: "https?:\\/\\/[^\\s'\"<>]+?\\.(?:png|jpe?g|gif|webp|svg)(?:\\?[^\\s]*)?" }
] as const

const maxMatches = 5_000

export type RegexEngine = 'java' | 'javascript'

export type RegexDraft = {
  pattern: string
  source: string
  replacement: string
  options: RegexOptions
  engine: RegexEngine
}

export function normalizeRegexDraft(value: unknown): RegexDraft {
  const fallback: RegexDraft = {
    pattern: '(moo)(\\d+)',
    source: 'moo1\nMOO22\nmoo333',
    replacement: '$1-$2',
    options: { global: true, ignoreCase: false, multiline: false, dotAll: false, unicode: false },
    engine: 'java'
  }
  if (!value || typeof value !== 'object') return fallback
  const record = value as Record<string, unknown>
  const options = record.options && typeof record.options === 'object' ? record.options as Partial<RegexOptions> : {}
  return {
    pattern: typeof record.pattern === 'string' ? record.pattern : fallback.pattern,
    source: typeof record.source === 'string' ? record.source : fallback.source,
    replacement: typeof record.replacement === 'string' ? record.replacement : fallback.replacement,
    engine: record.engine === 'javascript' ? 'javascript' : 'java',
    options: {
      global: options.global !== false,
      ignoreCase: options.ignoreCase === true,
      multiline: options.multiline === true,
      dotAll: options.dotAll === true,
      unicode: options.unicode === true
    }
  }
}

export function regexFlags(options: RegexOptions): string {
  return `${options.global ? 'g' : ''}${options.ignoreCase ? 'i' : ''}${options.multiline ? 'm' : ''}${options.dotAll ? 's' : ''}${options.unicode ? 'u' : ''}`
}

export function matchRegex(
  pattern: string,
  source: string,
  options: RegexOptions
): RegexMatch[] {
  const expression = new RegExp(pattern, regexFlags(options))
  if (!options.global) {
    const match = expression.exec(source)
    return match ? [toRegexMatch(match)] : []
  }

  const matches: RegexMatch[] = []
  let match: RegExpExecArray | null
  while ((match = expression.exec(source))) {
    matches.push(toRegexMatch(match))
    if (matches.length >= maxMatches) break
    if (match[0] === '') expression.lastIndex = advanceStringIndex(
      source,
      expression.lastIndex,
      options.unicode
    )
  }
  return matches
}

// Both engines return ordered, non-overlapping UTF-16 ranges in the original
// string. CodeMirror displays CRLF as one character. Keep the raw offsets for
// history, the result list and replacement, and translate only editor positions.
export function regexEditorRanges(source: string, matches: readonly RegexMatch[]) {
  if (!matches.length) return []
  let nextBreak = source.indexOf('\r\n')
  let removed = 0
  function position(offset: number): number {
    while (nextBreak !== -1 && nextBreak < offset) {
      removed += 1
      nextBreak = source.indexOf('\r\n', nextBreak + 2)
    }
    return offset - removed
  }
  return matches.map(match => ({ from: position(match.index), to: position(match.end) }))
}

export function replaceRegexMatches(
  source: string,
  replacement: string,
  matches: RegexMatch[]
): string | undefined {
  const maxOutputLength = 1_000_000
  if (replacement.length * matches.length > 2 * maxOutputLength) return undefined
  const parts: string[] = []
  let length = 0
  const append = (value: string): boolean => {
    length += value.length
    if (length > maxOutputLength) return false
    if (value) parts.push(value)
    return true
  }

  let sourceOffset = 0
  for (const match of matches) {
    if (!append(source.slice(sourceOffset, match.index))) return undefined
    let replacementOffset = 0
    for (const token of replacement.matchAll(/\$(\$|&|\x60|'|<[^<>]*>|\d{1,2})/g)) {
      if (!append(replacement.slice(replacementOffset, token.index))) return undefined
      if (!append(replacementToken(token[1], match, source))) return undefined
      replacementOffset = token.index + token[0].length
    }
    if (!append(replacement.slice(replacementOffset))) return undefined
    sourceOffset = match.end
  }
  return append(source.slice(sourceOffset)) ? parts.join('') : undefined
}

function replacementToken(token: string, match: RegexMatch, source: string): string {
  switch (token) {
    case '$': return '$'
    case '&': return match.value
    case '`': return source.slice(0, match.index)
    case "'": return source.slice(match.end)
  }
  if (token.startsWith('<')) {
    const name = token.slice(1, -1)
    if (!Object.keys(match.namedGroups).length) return `$${token}`
    return Object.hasOwn(match.namedGroups, name) ? match.namedGroups[name] : ''
  }
  const number = Number(token)
  if (number > 0 && number <= match.groups.length) return match.groups[number - 1]
  const first = Number(token[0])
  if (token.length === 2 && first > 0 && first <= match.groups.length) return match.groups[first - 1] + token[1]
  return `$${token}`
}

function toRegexMatch(match: RegExpExecArray): RegexMatch {
  return {
    index: match.index,
    end: match.index + match[0].length,
    value: match[0],
    groups: match.slice(1).map((item) => item ?? ''),
    namedGroups: Object.fromEntries(
      Object.entries(match.groups ?? {}).map(([name, value]) => [name, value ?? ''])
    )
  }
}

function advanceStringIndex(source: string, index: number, unicode: boolean): number {
  if (!unicode || index >= source.length) return index + 1
  const first = source.charCodeAt(index)
  if (first < 0xd800 || first > 0xdbff || index + 1 >= source.length) return index + 1
  const second = source.charCodeAt(index + 1)
  return second >= 0xdc00 && second <= 0xdfff ? index + 2 : index + 1
}
