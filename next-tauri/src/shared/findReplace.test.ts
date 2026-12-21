import { describe, expect, it } from 'vitest'
import {
  buildSearchRegExp,
  findAllMatches,
  findNextMatch,
  findNextMatchWithWrap,
  replaceAllMatches,
  replaceCurrentMatch,
  scanMatches
} from './findReplace'

describe('findReplace', () => {
  it('finds literal matches case-insensitively by default', () => {
    expect(findAllMatches('Foo foo FOO', 'foo', { matchCase: false, wholeWord: false, regex: false }))
      .toEqual([
        { start: 0, end: 3 },
        { start: 4, end: 7 },
        { start: 8, end: 11 }
      ])
  })

  it('respects match case', () => {
    expect(findAllMatches('Foo foo FOO', 'Foo', { matchCase: true, wholeWord: false, regex: false }))
      .toEqual([{ start: 0, end: 3 }])
  })

  it('supports whole word matching', () => {
    expect(findAllMatches('cat category cat', 'cat', { matchCase: false, wholeWord: true, regex: false }))
      .toEqual([
        { start: 0, end: 3 },
        { start: 13, end: 16 }
      ])
  })

  it('supports regex search', () => {
    expect(findAllMatches('a1 b22 c3', '\\d+', { matchCase: false, wholeWord: false, regex: true }))
      .toEqual([
        { start: 1, end: 2 },
        { start: 4, end: 6 },
        { start: 8, end: 9 }
      ])
  })

  it('skips zero-width results consistently even around surrogate pairs', () => {
    const options = { matchCase: false, wholeWord: false, regex: true }
    const query = '(?=😀)|cat|$'
    const text = '😀cat😀'
    expect(scanMatches(text, query, options, 0, false)).toEqual({
      count: 1, match: { start: 2, end: 5 }, wrapped: true
    })
    expect(replaceAllMatches(text, query, 'dog', options)).toEqual({ content: '😀dog😀', count: 1 })
    expect(replaceCurrentMatch(text, '^|$', 'x', options, null)).toEqual({
      content: text, nextFrom: 0, replaced: false, match: null
    })
  })

  it('uses captures from the original lookarounds for both replacement actions', () => {
    const options = { matchCase: false, wholeWord: false, regex: true }
    const query = '(?<=(id):)(?<num>\\d+)(?=;)'
    const text = 'id:12; id:34;'
    expect(replaceCurrentMatch(text, query, '[$<num>]', options, { start: 3, end: 5 })).toEqual({
      content: 'id:[12]; id:34;', nextFrom: 7, replaced: true, match: { start: 3, end: 7 }
    })
    expect(replaceAllMatches(text, query, '$1=$<num>/$&/$$', options)).toEqual({
      content: 'id:id=12/12/$; id:id=34/34/$;', count: 2
    })
  })

  it('preserves JS substitution rules for numbered, optional and missing captures', () => {
    const options = { matchCase: false, wholeWord: false, regex: true }
    const query = '(a)(b)?'
    const template = '$0|$01|$1|$12|$2|$3|$<missing>|$&|$$'
    expect(replaceAllMatches('a ab', query, template, options).content)
      .toBe('a ab'.replace(/(a)(b)?/g, template))
  })

  it('validates whole words and anchors against the document before replacing a selection', () => {
    const options = { matchCase: false, wholeWord: true, regex: false }
    const selection = { start: 0, end: 3 }
    expect(replaceCurrentMatch('catalog cat', 'cat', 'dog', options, selection).content).toBe('catalog dog')
    expect(replaceCurrentMatch('cat cat', '^cat', 'dog', { ...options, regex: true }, { start: 4, end: 7 }).content)
      .toBe('dog cat')
  })

  it('returns null for invalid regex', () => {
    expect(buildSearchRegExp('(', { matchCase: false, wholeWord: false, regex: true })).toBeNull()
    expect(findAllMatches('abc', '(', { matchCase: false, wholeWord: false, regex: true })).toEqual([])
  })

  it('finds next and previous with wrap', () => {
    const content = 'one two one'
    const options = { matchCase: false, wholeWord: false, regex: false }
    expect(findNextMatch(content, 'one', options, 0, true)).toEqual({ start: 0, end: 3 })
    expect(findNextMatch(content, 'one', options, 1, true)).toEqual({ start: 8, end: 11 })
    expect(findNextMatch(content, 'one', options, 11, true)).toEqual({ start: 0, end: 3 })
    expect(findNextMatch(content, 'one', options, 8, false)).toEqual({ start: 0, end: 3 })
    expect(findNextMatch(content, 'one', options, 0, false)).toEqual({ start: 8, end: 11 })
  })

  it('reports when navigation wraps around the document', () => {
    const content = 'one two one'
    const options = { matchCase: false, wholeWord: false, regex: false }
    expect(findNextMatchWithWrap(content, 'one', options, 3, true)).toEqual({
      match: { start: 8, end: 11 },
      wrapped: false
    })
    expect(findNextMatchWithWrap(content, 'one', options, 11, true)).toEqual({
      match: { start: 0, end: 3 },
      wrapped: true
    })
    expect(findNextMatchWithWrap(content, 'one', options, 0, false)).toEqual({
      match: { start: 8, end: 11 },
      wrapped: true
    })
  })

  it('replaces the current exact selection', () => {
    const result = replaceCurrentMatch(
      'hello world',
      'world',
      'moo',
      { matchCase: false, wholeWord: false, regex: false },
      { start: 6, end: 11 }
    )
    expect(result).toEqual({
      content: 'hello moo',
      nextFrom: 9,
      replaced: true,
      match: { start: 6, end: 9 }
    })
  })

  it('finds and replaces the next match when selection is not an exact match', () => {
    const result = replaceCurrentMatch(
      'foo bar foo',
      'foo',
      'x',
      { matchCase: false, wholeWord: false, regex: false },
      { start: 0, end: 0 }
    )
    expect(result.content).toBe('x bar foo')
    expect(result.replaced).toBe(true)
  })

  it('replaces all matches and expands regex captures', () => {
    const result = replaceAllMatches(
      'a1 b2',
      '(\\w)(\\d)',
      '$2$1',
      { matchCase: false, wholeWord: false, regex: true }
    )
    expect(result).toEqual({ content: '1a 2b', count: 2 })
  })

  it('finds newline matches written as \\n in regex mode', () => {
    expect(findAllMatches('a\nb\nc', '\\n', { matchCase: false, wholeWord: false, regex: true }))
      .toEqual([
        { start: 1, end: 2 },
        { start: 3, end: 4 }
      ])
  })

  it('inserts a newline when replacing with \\n in regex mode', () => {
    expect(replaceAllMatches(
      'a,b,c',
      ',',
      '\\n',
      { matchCase: false, wholeWord: false, regex: true }
    )).toEqual({ content: 'a\nb\nc', count: 2 })
  })

  it('keeps \\n literal when regex mode is off', () => {
    expect(replaceAllMatches(
      'a,b',
      ',',
      '\\n',
      { matchCase: false, wholeWord: false, regex: false }
    )).toEqual({ content: 'a\\nb', count: 1 })
  })

  it('expands \\n together with capture groups', () => {
    expect(replaceAllMatches(
      'a1',
      '(\\w)(\\d)',
      '$2\\n$1',
      { matchCase: false, wholeWord: false, regex: true }
    )).toEqual({ content: '1\na', count: 1 })
  })

  it('treats \\\\n as a literal backslash-n in regex replacements', () => {
    expect(replaceAllMatches(
      'a',
      'a',
      '\\\\n',
      { matchCase: false, wholeWord: false, regex: true }
    )).toEqual({ content: '\\n', count: 1 })
  })
})
