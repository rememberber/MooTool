import { describe, expect, it } from 'vitest'
import { createFuncHistoryStore } from './funcHistoryStore'

describe('function history store', () => {
  it('uses Electron UTF-16 boundaries and SQLite wildcard rules across line breaks', () => {
    const storage = new Map<string, string>()
    const history = createFuncHistoryStore({
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => { storage.set(key, value) }
    })
    const saved = history.save({
      funcType: 'regex', inputText: '  A\r\n\nB' + '😀'.repeat(19), outputText: '测😀试\nZZ Ä [a.b]', extraData: ''
    })
    expect(saved?.summary).toBe('A B' + '😀'.repeat(18) + '...')
    expect(saved?.extraData).toBe('')
    for (const query of ['测_试', '试%zz', '试_zz', '[a.b]', 'A%%%B']) {
      expect(history.list('regex', query)).toHaveLength(1)
    }
    expect(history.list('regex', 'ä')).toEqual([])
    expect(history.list('regex', '[axb]')).toEqual([])
    expect(history.save({ funcType: 'regex', summary: '😀'.repeat(101), inputText: 'ab', outputText: '' })?.summary)
      .toBe('😀'.repeat(100))
  })

  it('keeps the newest 200 calculator records and searches the summary', () => {
    const storage = new Map<string, string>()
    const history = createFuncHistoryStore({
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => { storage.set(key, value) }
    })
    expect(history.save({ funcType: 'calculator', inputText: '   ', outputText: ' ' })).toBeNull()
    for (let index = 1; index <= 201; index += 1) {
      history.save({
        funcType: 'calculator',
        summary: `表达式 ${index}`,
        inputText: `${index}*2`,
        outputText: String(index * 2)
      }, new Date(2026, 0, 1, 0, 0, index))
    }
    expect(history.save({ funcType: 'calculator', inputText: 'older', outputText: '' }, new Date(2024, 0, 1))).toBeNull()
    const listed = history.list('calculator')
    expect(listed).toHaveLength(200)
    expect(listed[0]).toMatchObject({ summary: '表达式 201', outputText: '402', extraData: null })
    expect(listed[0].createTime).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    expect(history.list('calculator', '表达式 200')).toHaveLength(1)
    expect(history.clear('calculator')).toBe(200)
    expect(history.list('calculator')).toEqual([])
  })
})