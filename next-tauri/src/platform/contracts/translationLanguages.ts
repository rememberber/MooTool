import type { AppLanguage, AppSettings } from './settings'
import type { TranslationProvider } from './translation'
import languages from './translationLanguageData.json'

export type TranslationLanguageCode = keyof typeof languages
export const translationLanguageCodes = Object.keys(languages) as TranslationLanguageCode[]

const aliases = new Map<string, TranslationLanguageCode>()
for (const code of translationLanguageCodes) {
  const { labels, aliases: extra } = languages[code]
  for (const name of [code, ...Object.values(labels), ...extra]) aliases.set(name.toLowerCase(), code)
}

function languageCode(value: unknown) {
  return typeof value === 'string' ? aliases.get(value.trim().replaceAll('_', '-').toLowerCase()) : undefined
}

export function normalizeTranslationLanguagePair(source: unknown, target: unknown) {
  const code = languageCode(target)
  const targetLang = code && code !== 'auto' ? code : 'zh-CN'
  const from = languageCode(source) ?? 'auto'
  const sourceLang: TranslationLanguageCode = from === targetLang ? 'auto' : from
  return { sourceLang, targetLang }
}

export function translationLanguageLabel(code: string, language: AppLanguage): string {
  const normalized = languageCode(code)
  return normalized ? languages[normalized].labels[language] : code
}

export function supportsTranslationLanguage(provider: TranslationProvider, code: string, source: boolean): boolean {
  if (!source && code === 'auto') return false
  if (provider === 'deepl' && (code === 'yue' || code === 'wyw')) return false
  return Object.hasOwn(languages, code)
}

export function supportedTranslationDefaults(tools: Pick<AppSettings['tools'],
  'translationProvider' | 'translationSourceLang' | 'translationTargetLang'>) {
  const { sourceLang, targetLang } = normalizeTranslationLanguagePair(tools.translationSourceLang, tools.translationTargetLang)
  const target = supportsTranslationLanguage(tools.translationProvider, targetLang, false) ? targetLang : 'en'
  const source = sourceLang !== target && supportsTranslationLanguage(tools.translationProvider, sourceLang, true) ? sourceLang : 'auto'
  return { translationSourceLang: source, translationTargetLang: target }
}
