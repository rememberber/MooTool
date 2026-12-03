import { describe, expect, it } from 'vitest'
import { commonRegexes, matchRegex, normalizeRegexDraft, regexFlags, replaceRegexMatches, type RegexOptions } from './regexTools'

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

  it('advances safely after zero-width Unicode matches', () => {
    expect(matchRegex('(?=🐮)', '🐮🐮', options).map((match) => match.index)).toEqual([0, 2])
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

  it('ships the frozen common-pattern set', () => {
    expect(commonRegexes).toHaveLength(21)
    expect(new Set(commonRegexes.map((item) => item.id)).size).toBe(21)
  })
})
