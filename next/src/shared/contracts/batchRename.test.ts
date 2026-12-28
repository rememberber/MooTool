import { describe, expect, it } from 'vitest'
import { defaultRenameOptions, normalizeRenameOptions, normalizeRenamePresets, renameCandidate, validRenameName } from './batchRename'

describe('batch rename rules', () => {
  it('replaces literal text, preserves the final extension and appends numbered suffixes', () => {
    expect(renameCandidate('Photo.final.JPG', { ...defaultRenameOptions, find: 'photo', replacement: '$1', caseSensitive: false, prefix: 'new_', suffix: '_done', numbering: true }, 1)).toBe('new_$1.final_done_002.JPG')
    expect(renameCandidate('a[1].txt', { ...defaultRenameOptions, find: '[1]', replacement: '[2]' }, 0)).toBe('a[2].txt')
    expect(renameCandidate('name.txt', { ...defaultRenameOptions, find: '.txt', replacement: '.md' }, 0)).toBe('name.txt')
    expect(renameCandidate('name.txt', { ...defaultRenameOptions, find: '.txt', replacement: '.md', preserveExtension: false }, 0)).toBe('name.md')
    expect(renameCandidate('.env', { ...defaultRenameOptions, prefix: 'backup_' }, 0)).toBe('backup_.env')
  })
  it('supports literal first-match replacement and requires an isolated worker for regex', () => {
    expect(renameCandidate('a-a.txt', { ...defaultRenameOptions, find: 'a', replacement: 'x', replaceAll: false }, 0)).toBe('x-a.txt')
    expect(() => renameCandidate('a.txt', { ...defaultRenameOptions, regex: true, find: 'a+' }, 0)).toThrow('regexWorker')
  })
  it('validates regex syntax and replacement tokens without evaluating the pattern', () => {
    expect(() => normalizeRenameOptions({ ...defaultRenameOptions, regex: true, find: '(' })).toThrow('regexSyntax')
    expect(() => normalizeRenameOptions({ ...defaultRenameOptions, regex: true, find: '(a)', replacement: '$0' })).toThrow('regexReplacement')
    expect(() => normalizeRenameOptions({ ...defaultRenameOptions, regex: true, find: '(a)', replacement: '$<name>' })).toThrow('regexReplacement')
    expect(normalizeRenameOptions({ ...defaultRenameOptions, regex: true, find: '(a)', replacement: '$1-$$-$&' }).replacement).toBe('$1-$$-$&')
    const { regex, replaceAll, ...legacy } = defaultRenameOptions
    expect(normalizeRenameOptions(legacy)).toEqual(defaultRenameOptions)
  })
  it('normalizes bounds, malformed settings and duplicate names without evaluating rules', () => {
    expect(normalizeRenamePresets([
      { name: '  Daily  ', options: { ...defaultRenameOptions, prefix: 'daily_' } },
      { name: 'DAILY', options: defaultRenameOptions },
      { name: 'malformed', options: { ...defaultRenameOptions, regex: true, find: '(' } },
      { name: '', options: defaultRenameOptions },
      ...Array.from({ length: 40 }, (_, index) => ({ name: 'preset ' + index, options: defaultRenameOptions }))
    ])).toHaveLength(27)
    expect(normalizeRenamePresets([{ name: ' Daily ', options: defaultRenameOptions }])[0].name).toBe('Daily')
  })
  it('rejects path escapes, reserved names and names beyond the UTF-8 filename limit', () => {
    for (const name of ['', '.', '..', '../x', 'a\\b', 'CON.txt', 'foo.', 'foo ', 'nul', 'a\0b', '你'.repeat(86)]) expect(validRenameName(name)).toBe(false)
    expect(validRenameName('你好_001.txt')).toBe(true)
  })
  it('validates types and numbering limits before generating names', () => {
    expect(normalizeRenameOptions(defaultRenameOptions)).toEqual(defaultRenameOptions)
    for (const value of [null, {}, { ...defaultRenameOptions, start: NaN }, { ...defaultRenameOptions, width: 9 }, { ...defaultRenameOptions, prefix: 'x'.repeat(121) }]) expect(() => normalizeRenameOptions(value)).toThrow('options')
  })
})
