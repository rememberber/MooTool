import { describe, expect, it } from 'vitest'
import { listStoredTranslationHistory, listStoredTranslationWords, saveStoredTranslationWord } from './translationRecords'

describe('translation records', () => {
  it('matches SQL wildcards across lines and folds only ASCII case', () => {
    const word = saveStoredTranslationWord([], {
      sourceText: 'foo\nBAR', targetText: '你好', sourceLang: 'en', targetLang: 'zh-CN', remark: 'Ä😀Z'
    })
    expect(listStoredTranslationWords([word], 'FOO%bar')).toHaveLength(1)
    expect(listStoredTranslationWords([word], 'Ä_z')).toHaveLength(1)
    expect(listStoredTranslationWords([word], 'ä_z')).toHaveLength(0)
    expect(listStoredTranslationHistory([{ ...word, translatorType: 'google' }], 'foo_bar')).toHaveLength(1)
  })

  it('updates a word stored with translated language names without creating duplicates', () => {
    const legacy = { id: 27, sourceText: 'hello', targetText: 'old', sourceLang: 'English', targetLang: '日本語',
      remark: '', createTime: '2026-10-21 05:00:00', modifiedTime: '2026-10-21 05:00:00' }
    const updated = saveStoredTranslationWord([legacy], { sourceText: 'hello', targetText: 'こんにちは', sourceLang: 'en', targetLang: 'ja', remark: '' })
    expect(updated).toMatchObject({ id: 27, createTime: legacy.createTime, sourceLang: 'en', targetLang: 'jp', targetText: 'こんにちは' })
    expect(listStoredTranslationWords([legacy])[0]).toMatchObject({ sourceLang: 'en', targetLang: 'jp' })
    expect(legacy.targetLang).toBe('日本語')
  })

  it('updates the same source and language pair and searches with SQL LIKE', () => {
    const created = saveStoredTranslationWord([], { sourceText: ' hello ', targetText: '你好', sourceLang: 'en', targetLang: 'zh-CN', remark: 'greeting' }, new Date('2026-10-21T04:05:06'))
    const updated = saveStoredTranslationWord([created], { sourceText: 'hello', targetText: '您好', sourceLang: 'en', targetLang: 'zh-CN', remark: 'greeting' }, new Date('2026-10-21T05:00:00'))
    expect(updated.id).toBe(1)
    expect(updated.createTime).toBe(created.createTime)
    const other = saveStoredTranslationWord([updated], { sourceText: 'hello', targetText: 'こんにちは', sourceLang: 'en', targetLang: 'ja', remark: '' }, new Date('2026-10-21T06:00:00'))
    expect(listStoredTranslationWords([updated, other], '您好').map((word) => word.id)).toEqual([1])
    expect(listStoredTranslationWords([updated, other], 'h_llo').map((word) => word.id)).toEqual([2, 1])
    expect(listStoredTranslationWords([updated, other], 'z_z')).toEqual([])
    expect(listStoredTranslationHistory([
      { id: 2, sourceText: 'beta', targetText: '乙', sourceLang: 'en', targetLang: 'zh-CN', translatorType: 'bing', createTime: '2026-10-21 06:00:00' },
      { id: 1, sourceText: 'alpha', targetText: '甲', sourceLang: 'en', targetLang: 'ja', translatorType: 'google', createTime: '2026-10-21 05:00:00' }
    ], 'ja').map((item) => item.id)).toEqual([1])
  })
})