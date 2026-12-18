import { describe, expect, it } from 'vitest'
import { normalizeTranslationLanguagePair, supportedTranslationDefaults, translationLanguageCodes, translationLanguageLabel } from '../../platform/contracts/translationLanguages'
import { alternateTargetLanguage, includesTranslationQuery } from './translationTools'

describe('translation tools', () => {
  it('provides stable language labels and alternate targets', () => {
    expect(translationLanguageLabel('jp', 'zh-CN')).toBe('日语')
    expect(translationLanguageLabel('zh-CN', 'en-US')).toBe('Chinese (Simplified)')
    expect(translationLanguageLabel('unknown', 'en-US')).toBe('unknown')
    expect(alternateTargetLanguage('zh-CN')).toBe('en')
    expect(alternateTargetLanguage('en')).toBe('zh-CN')
  })

  it('round trips every translation language label in all three UI languages', () => {
    expect(translationLanguageCodes).toHaveLength(29)
    for (const code of translationLanguageCodes) {
      for (const locale of ['zh-CN', 'en-US', 'ja-JP'] as const) {
        const name = translationLanguageLabel(code, locale)
        const pair = normalizeTranslationLanguagePair(name, alternateTargetLanguage(code))
        expect(pair.sourceLang).toBe(code)
      }
    }
  })

  it('normalizes old language names and aliases before checking the provider', () => {
    expect(normalizeTranslationLanguagePair('English', '英语')).toEqual({ sourceLang: 'auto', targetLang: 'en' })
    expect(normalizeTranslationLanguagePair('JA', ' zh_Hant ')).toEqual({ sourceLang: 'jp', targetLang: 'cht' })
    expect(normalizeTranslationLanguagePair('bad', 'auto-detect')).toEqual({ sourceLang: 'auto', targetLang: 'zh-CN' })
    expect(normalizeTranslationLanguagePair('lzh', 'zh-Hans')).toEqual({ sourceLang: 'wyw', targetLang: 'zh-CN' })
    expect(supportedTranslationDefaults({
      translationProvider: 'deepl', translationSourceLang: 'English', translationTargetLang: '広東語'
    })).toEqual({ translationSourceLang: 'auto', translationTargetLang: 'en' })
  })

  it('searches source, target, language, and remarks', () => {
    const item = { sourceText: 'MooTool', targetText: '开发工具', sourceLang: 'en', targetLang: 'zh-CN', remark: 'desktop' }
    expect(includesTranslationQuery(item, '开发')).toBe(true)
    expect(includesTranslationQuery(item, 'DESKTOP')).toBe(true)
    expect(includesTranslationQuery(item, 'missing')).toBe(false)
  })
})
