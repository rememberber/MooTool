export type FindReplaceOptions = {
  matchCase: boolean
  wholeWord: boolean
  regex: boolean
}

export type FindMatch = {
  start: number
  end: number
}

export type FindNavigationResult = {
  match: FindMatch
  wrapped: boolean
}

export const defaultFindReplaceOptions: FindReplaceOptions = {
  matchCase: false,
  wholeWord: false,
  regex: false
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Build a global RegExp for find/highlight. Returns null when the pattern is empty or invalid. */
export function buildSearchRegExp(query: string, options: FindReplaceOptions): RegExp | null {
  if (!query) return null
  try {
    const source = options.regex ? query : escapeRegExp(query)
    const wrapped = options.wholeWord ? `\\b(?:${source})\\b` : source
    const flags = options.matchCase ? 'gu' : 'giu'
    return new RegExp(wrapped, flags)
  } catch {
    return null
  }
}

// matchAll advances past zero-width matches by Unicode code point. They have
// no selectable range, so skip them for navigation, highlighting and edits.
export function* searchMatches(content: string, expression: RegExp | null) {
  if (!expression) return
  for (const match of content.matchAll(expression)) {
    if (match[0].length) yield match
  }
}

function matchRange(match: RegExpExecArray): FindMatch {
  return { start: match.index, end: match.index + match[0].length }
}

export function findAllMatches(content: string, query: string, options: FindReplaceOptions): FindMatch[] {
  return Array.from(searchMatches(content, buildSearchRegExp(query, options)), matchRange)
}

// Retain at most two candidates, even for frequently occurring terms in large files.
export function scanMatches(
  content: string, query: string, options: FindReplaceOptions, from = 0, forward = true
): { count: number; match: FindMatch | null; wrapped: boolean } {
  let count = 0
  let direct: RegExpExecArray | undefined
  let fallback: RegExpExecArray | undefined
  for (const match of searchMatches(content, buildSearchRegExp(query, options))) {
    count += 1
    if (forward) {
      fallback ??= match
      if (match.index >= from) direct ??= match
    } else {
      fallback = match
      if (match.index + match[0].length <= from) direct = match
    }
  }
  const result = direct ?? fallback
  return { count, match: result ? matchRange(result) : null, wrapped: count > 0 && !direct }
}

export function findNextMatch(
  content: string,
  query: string,
  options: FindReplaceOptions,
  fromIndex: number,
  forward: boolean
): FindMatch | null {
  return findNextMatchWithWrap(content, query, options, fromIndex, forward)?.match ?? null
}

/** Find from the requested position and report when navigation continues from the opposite end. */
export function findNextMatchWithWrap(
  content: string,
  query: string,
  options: FindReplaceOptions,
  fromIndex: number,
  forward: boolean
): FindNavigationResult | null {
  const { match, wrapped } = scanMatches(content, query, options, fromIndex, forward)
  return match ? { match, wrapped } : null
}

/** Expand `\n` `\t` `\r` and `\\` in a regex replacement. `$1` / `$&` stay as JS tokens. */
function expandRegexReplacement(replaceWith: string): string {
  return replaceWith.replace(/\\([nrt\\])/g, (_match, token: string) => {
    if (token === 'n') return '\n'
    if (token === 'r') return '\r'
    if (token === 't') return '\t'
    return '\\'
  })
}

function replacementTemplate(replaceWith: string, regex: boolean): string {
  return regex ? expandRegexReplacement(replaceWith) : replaceWith
}

// Use the original captures. Matching an isolated substring again loses
// lookarounds and can even pick a different branch of an alternation.
function applyReplacement(match: RegExpExecArray, template: string): string {
  if (!template.includes('$')) return template
  return template.replace(/\$(\$|&|[\x60']|\d{1,2}|<[^>]*>)/g, (token, key: string) => {
    if (key === '$') return '$'
    if (key === '&') return match[0]
    // As in the Electron editor, prefix and suffix refer to the matched slice.
    if (key === '\x60' || key === "'") return ''
    if (key.startsWith('<')) return match.groups ? match.groups[key.slice(1, -1)] ?? '' : token
    const index = Number(key)
    if (index > 0 && index < match.length) return match[index] ?? ''
    const first = Number(key[0])
    if (key.length === 2 && first > 0 && first < match.length) return (match[first] ?? '') + key[1]
    return token
  })
}

/**
 * Replace the current selection when it is an exact match; otherwise find the next match and replace it.
 * Returns replaced=false when nothing was replaced (caller may then navigate to next).
 */
export function replaceCurrentMatch(
  content: string,
  query: string,
  replaceWith: string,
  options: FindReplaceOptions,
  selection: { start: number; end: number } | null
): { content: string; nextFrom: number; replaced: boolean; match: FindMatch | null } {
  const from = selection?.end ?? 0
  let target: RegExpExecArray | undefined
  for (const match of searchMatches(content, buildSearchRegExp(query, options))) {
    target ??= match // Wrap to the first match if there is none after the selection.
    const exact = match.index === selection?.start && match.index + match[0].length === from
    if (exact || match.index >= from) {
      target = match
      break
    }
  }
  if (!target) return { content, nextFrom: from, replaced: false, match: null }

  const { start, end } = matchRange(target)
  const replacement = applyReplacement(target, replacementTemplate(replaceWith, options.regex))
  const nextFrom = start + replacement.length
  return {
    content: content.slice(0, start) + replacement + content.slice(end),
    nextFrom,
    replaced: true,
    match: { start, end: nextFrom }
  }
}

export function replaceAllMatches(
  content: string,
  query: string,
  replaceWith: string,
  options: FindReplaceOptions
): { content: string; count: number } {
  const expression = buildSearchRegExp(query, options)
  if (!expression) return { content, count: 0 }
  const replacement = replacementTemplate(replaceWith, options.regex)
  let count = 0
  let next = ''
  let offset = 0
  for (const match of searchMatches(content, expression)) {
    next += content.slice(offset, match.index) + applyReplacement(match, replacement)
    offset = match.index + match[0].length
    count += 1
  }
  return { content: next + content.slice(offset), count }
}
