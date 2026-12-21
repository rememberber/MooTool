import { describe, expect, it } from 'vitest'
import { editorText, restoreLineEndings } from './codeEditorReplace'

describe('editor line endings', () => {
  it('maps rendered positions to one character per line break and restores the original separators', () => {
    const source = 'line 1\r\n猫\n😀\rline 4\r\n'
    const document = editorText(source)
    expect(document).toBe('line 1\n猫\n😀\nline 4\n')
    expect(restoreLineEndings(source, document)).toBe(source)
    expect(restoreLineEndings(source, document.replace('猫', 'cat'))).toBe(source.replace('猫', 'cat'))
  })

  it('keeps mixed line endings on untouched lines after inserting or removing a line', () => {
    const original = 'a\r\nb\nc\rd'
    const extended = 'a\r\nnew\r\nb\nc\rd'
    expect(restoreLineEndings(original, 'a\nnew\nb\nc\nd')).toBe(extended)
    expect(restoreLineEndings(extended, 'a\nb\nc\nd')).toBe(original)
  })

  it('keeps the source convention for extra lines and uses LF in a new document', () => {
    expect(restoreLineEndings('a\r\nb', 'a\nb\nc\nd')).toBe('a\r\nb\r\nc\r\nd')
    expect(restoreLineEndings('a\rb', 'a\nb\nc')).toBe('a\rb\rc')
    expect(restoreLineEndings('', 'a\nb')).toBe('a\nb')
  })
})
