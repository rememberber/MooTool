import { describe, expect, it } from 'vitest'
import { formatNoteContent, prefixSelectedLines } from './quickNoteEditing'

describe('quick note editing', () => {
  it('prefixes the selected lines the way Electron does', () => {
    expect(prefixSelectedLines('keep\nalpha\nbeta\nend', 6, 14, 'numbered')).toBe('keep\n1. alpha\n2. beta\nend')
    expect(prefixSelectedLines('alpha\nbeta', 0, 10, 'bullet')).toBe('- alpha\n- beta')
  })

  it('preserves leading tabs in plain text and only expands them in Python', async () => {
    await expect(formatNoteContent('\talpha  \r\n\tbeta\t', 'text/plain')).resolves.toBe('\talpha\n\tbeta')
    await expect(formatNoteContent('\tpass ', 'text/python')).resolves.toBe('    pass')
  })

  it('uses the Java parser and rejects malformed code', async () => {
    await expect(formatNoteContent('class Demo{int x=1;}', 'text/java')).resolves.toBe('class Demo {\n\n    int x = 1;\n}')
    await expect(formatNoteContent('class {', 'text/java')).rejects.toThrow()
  })

  it('keeps lines that fit the Electron print width', async () => {
    const line = 'const tools = ["markdown", "typescript", "javascript", "python", "java", "json", "yaml"];'
    await expect(formatNoteContent(line, 'text/javascript')).resolves.toBe(line)
  })

  it('formats SQL keywords with the selected dialect', async () => {
    const formatted = await formatNoteContent('select id from users where id = 1', 'text/sql', 'PostgreSQL')
    expect(formatted).toContain('SELECT')
    expect(formatted).toContain('FROM')
  })

  it('formats JSON with a four-space indent', async () => {
    await expect(formatNoteContent('{"a":1}', 'application/json')).resolves.toBe('{\n    "a": 1\n}')
  })
})
