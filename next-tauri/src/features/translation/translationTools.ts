import type { LocalizedMessageKey } from '../../app/localizedMessages'
import type { TranslationProvider } from '../../platform/contracts/translation'
import { errorMessage } from '../../shared/errors'
import type { translationMessages } from './translationMessages'

export function alternateTargetLanguage(code: string): string {
  return code === 'zh-CN' ? 'en' : 'zh-CN'
}

export function providerLabel(provider: TranslationProvider): string {
  if (provider === 'google') return 'Google'
  if (provider === 'bing') return 'Bing'
  return 'DeepL'
}

export function includesTranslationQuery(
  item: { sourceText: string; targetText: string; sourceLang: string; targetLang: string; remark?: string },
  query: string
): boolean {
  const normalized = query.trim().toLocaleLowerCase()
  if (!normalized) return true
  return [item.sourceText, item.targetText, item.sourceLang, item.targetLang, item.remark ?? '']
    .some((value) => value.toLocaleLowerCase().includes(normalized))
}

const deepLErrorCodes = ['DEEPL_KEY_REQUIRED', 'DEEPL_INVALID_KEY', 'DEEPL_QUOTA_EXCEEDED', 'DEEPL_RATE_LIMITED', 'DEEPL_UNSUPPORTED_LANGUAGE', 'DEEPL_EMPTY_RESPONSE'] as const

export function translationErrorMessage(cause: unknown, t: (key: LocalizedMessageKey<typeof translationMessages>) => string): string {
  const message = errorMessage(cause)
  const code = deepLErrorCodes.find((value) => message.includes(value))
  return code ? t(`error.${code}`) : message
}
