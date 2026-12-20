import { describe, expect, it } from 'vitest'
import { commonRegexes, matchRegex, normalizeRegexDraft, regexEditorRanges, regexFlags, replaceRegexMatches, type RegexOptions } from './regexTools'

const options: RegexOptions = {
  global: true,
  ignoreCase: false,
  multiline: false,
  dotAll: false,
  unicode: true
}

describe('regex tools', () => {
  it('returns offsets, numbered groups and named groups', () => {
    expect(matchRegex('(?<name>moo)(\\d+)', 'moo1 moo22', options)).toEqual([
      {
        index: 0,
        end: 4,
        value: 'moo1',
        groups: ['moo', '1'],
        namedGroups: { name: 'moo' }
      },
      {
        index: 5,
        end: 10,
        value: 'moo22',
        groups: ['moo', '22'],
        namedGroups: { name: 'moo' }
      }
    ])
  })

  it('maps CRLF offsets for editor navigation without changing matches or replacements', () => {
    const source = '🐮\r\nmoo1\r\nmoo2\nmoo3'
    const matches = matchRegex('moo(\\d)', source, options)
    expect(regexEditorRanges(source, matches)).toEqual([{ from: 3, to: 7 }, { from: 8, to: 12 }, { from: 13, to: 17 }])
    expect(matches.map(match => match.index)).toEqual([4, 10, 15])
    expect(replaceRegexMatches(source, 'cow$1', matches)).toBe('🐮\r\ncow1\r\ncow2\ncow3')
    const multiline = matchRegex('moo1\\r\\nmoo2|(?=moo3)', source, options)
    expect(regexEditorRanges(source, multiline)).toEqual([{ from: 3, to: 12 }, { from: 13, to: 13 }])
  })

  it('advances safely after zero-width Unicode matches', () => {
    expect(matchRegex('(?=🐮)', '🐮🐮', options).map((match) => match.index)).toEqual([0, 2])
  })

  it('merges migrated source-only drafts and partial expression settings with defaults', () => {
    const defaults = normalizeRegexDraft(null)
    expect(normalizeRegexDraft({ source: 'from history' })).toEqual({ ...defaults, source: 'from history' })
    expect(normalizeRegexDraft({ pattern: 'saved', source: 12 })).toEqual({ ...defaults, pattern: 'saved' })
  })

  it('reads a missing engine as Java and keeps an explicit JavaScript draft', () => {
    expect(normalizeRegexDraft(null).engine).toBe('java')
    expect(normalizeRegexDraft(null).options.unicode).toBe(false)
    expect(normalizeRegexDraft({ pattern: 'a', source: 'a' }).engine).toBe('java')
    expect(normalizeRegexDraft({
      pattern: 'a',
      source: 'a',
      engine: 'javascript',
      options: { unicode: true }
    })).toMatchObject({ engine: 'javascript', options: { unicode: true } })
  })

  it('builds deterministic flags and supports replacements', () => {
    expect(regexFlags({ ...options, ignoreCase: true, multiline: true, dotAll: true })).toBe('gimsu')
    const source = 'moo1 moo22'
    const matches = matchRegex('(?<name>moo)(\\d+)', source, options)
    expect(replaceRegexMatches(source, '$<name>-$2', matches)).toBe('moo-1 moo-22')
    expect(replaceRegexMatches(source, '$$:$&:$21:$<missing>', matches)).toBe('$:moo1:11: $:moo22:221:')
  })

  it('replaces zero-width matches and bounds the preview size', () => {
    const source = 'moo'
    expect(replaceRegexMatches(source, '-', matchRegex('(?=o)', source, options))).toBe('m-o-o')
    expect(replaceRegexMatches(source, 'x'.repeat(500_000), matchRegex('o', source, options))).toBeUndefined()
  })

  it('keeps Electron common patterns in order with their original captures and anchors', () => {
    expect(commonRegexes.map(item => item.id)).toEqual([
      'phone', 'email', 'domain', 'ipv4', 'account', 'htmlId', 'color', 'jpg', 'magnet', 'chinese',
      'alnum', 'len3to20', 'letters26', 'wordUnderscore', 'cnEnNum', 'noSpecial', 'integer',
      'positiveInt', 'negativeInt', 'nonNegativeInt', 'float'
    ])
    const match = (id: string, text: string) => matchRegex(commonRegexes.find(item => item.id === id)!.pattern, text, options)
    expect(match('email', 'name@example.com')[0].groups).toEqual(['.com'])
    expect(match('ipv4', '127.0.0.1')[0].groups).toEqual(['127.0.0.1'])
    expect(match('jpg', 'https://example.org/photo.jpg')[0].value).toBe('https://example.org/photo.jpg')
    expect(match('noSpecial', 'a%b&c').map(item => item.value)).toEqual(['a', 'b', 'c'])
    expect(match('integer', '0')).toEqual([])
    expect(match('negativeInt', '-42')[0].value).toBe('-42')
    expect(match('nonNegativeInt', '0')[0].value).toBe('0')
  })
})
