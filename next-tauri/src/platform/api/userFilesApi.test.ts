import { describe, expect, it } from 'vitest'
import { acceptedTextFiles, defaultTextFileName, textFileLimit } from '../contracts/userFiles'
import { readTextFile, userFilesApi } from './userFilesApi'

describe('text file dialogs', () => {
  it('uses format-specific extensions and safe download names', () => {
    expect(acceptedTextFiles('json')).toBe('.json')
    expect(acceptedTextFiles('markdown')).toBe('.md')
    expect(acceptedTextFiles('html')).toBe('.html,.htm')
    expect(acceptedTextFiles('source')).toContain('.nginx')
    expect(acceptedTextFiles('note')).toContain('.jsonc')
    expect(defaultTextFileName('../folder/raw data', 'json')).toBe('raw_data.json')
    expect(defaultTextFileName('C:\\tmp\\draft.htm', 'html')).toBe('draft.htm')
    expect(defaultTextFileName('..', 'markdown')).toBe('untitled.md')
    expect(defaultTextFileName('untitled', 'source')).toBe('untitled.txt')
  })

  it('matches Electron UTF-8 reads while strictly decoding notes with a BOM', async () => {
    const file = (...bytes: number[]) => new File([new Uint8Array(bytes)], 'input.txt')
    const utf8 = file(0xef, 0xbb, 0xbf, 65)
    expect((await readTextFile(utf8, 'json')).content).toBe('\ufeffA')
    expect((await readTextFile(utf8, 'note')).content).toBe('A')
    expect((await readTextFile(file(0xff, 0xfe, 0x2d, 0x4e), 'note')).content).toBe('中')
    expect((await readTextFile(file(0xfe, 0xff, 0x4e, 0x2d), 'note')).content).toBe('中')
    expect((await readTextFile(file(0x80), 'text')).content).toBe('\ufffd')
    await expect(readTextFile(file(0x80), 'note')).rejects.toThrow()
    await expect(readTextFile(file(65, 0), 'note')).rejects.toThrow()
  })

  it('accepts JSON above the former 5 MiB cap and rejects oversized inputs and exports', async () => {
    const content = ' '.repeat(5 * 1024 * 1024) + '{}'
    expect((await readTextFile(new File([content], 'input.json'), 'json')).content).toBe(content)
    const oversized = 'x'.repeat(textFileLimit + 1)
    await expect(readTextFile(new File([oversized], 'large.json'), 'json')).rejects.toThrow('20 MB')
    await expect(userFilesApi.exportText('large.json', oversized, 'json')).rejects.toThrow()
  })
})
