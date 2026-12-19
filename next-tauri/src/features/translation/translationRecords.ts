import { sqliteContains } from '../../shared/sqliteLike'
import type { SaveTranslationWordInput, TranslationHistory, TranslationWord } from '../../platform/contracts/localData'
import { normalizeTranslationLanguagePair } from '../../platform/contracts/translationLanguages'
import { sqliteDate } from '../host/hostProfileStore'

function normalizedRecord<T extends TranslationWord | TranslationHistory>(record: T): T {
  return { ...record, ...normalizeTranslationLanguagePair(record.sourceLang, record.targetLang) }
}

export function listStoredTranslationWords(words: TranslationWord[], keyword = ''): TranslationWord[] {
  const needle = keyword.trim()
  const matches = sqliteContains(needle)
  const visible = needle
    ? words.filter((word) => matches(word.sourceText) || matches(word.targetText) || matches(word.remark))
    : words
  return visible.map(normalizedRecord).sort((left, right) => right.modifiedTime.localeCompare(left.modifiedTime) || right.id - left.id)
}

export function saveStoredTranslationWord(words: TranslationWord[], input: SaveTranslationWordInput, now = new Date()): TranslationWord {
  const sourceText = input.sourceText.trim()
  if (!sourceText) throw new Error('Source text is required')
  if (sourceText.length > 50_000 || input.targetText.length > 50_000 || input.remark.length > 2_000) throw new Error('Invalid string value')
  const { sourceLang, targetLang } = normalizeTranslationLanguagePair(input.sourceLang, input.targetLang)
  const id = Number.isSafeInteger(input.id) && Number(input.id) > 0 ? Number(input.id) : undefined
  const existing = id
    ? words.find((word) => word.id === id)
    : words.find((word) => {
        if (word.sourceText !== sourceText) return false
        const pair = normalizeTranslationLanguagePair(word.sourceLang, word.targetLang)
        return pair.sourceLang === sourceLang && pair.targetLang === targetLang
      })
  const stamp = sqliteDate(now)
  if (existing) return { ...existing, sourceText, targetText: input.targetText, sourceLang, targetLang, remark: input.remark, modifiedTime: stamp }
  return {
    id: Math.max(0, ...words.map((word) => word.id)) + 1,
    sourceText,
    targetText: input.targetText,
    sourceLang,
    targetLang,
    remark: input.remark,
    createTime: stamp,
    modifiedTime: stamp
  }
}

export function listStoredTranslationHistory(items: TranslationHistory[], keyword = ''): TranslationHistory[] {
  const needle = keyword.trim()
  const matches = sqliteContains(needle)
  const visible = needle
    ? items.filter((item) => [item.sourceText, item.targetText, item.sourceLang, item.targetLang].some(matches))
    : items
  return [...visible].sort((left, right) => right.id - left.id).slice(0, 500).map(normalizedRecord)
}
