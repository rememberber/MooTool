import { PaneLayoutButton } from '../../shared/components/PaneLayoutButton'
import {
  ArrowLeftRight,
  CheckCircle2,
  Copy,
  Languages,
  Star,
  TriangleAlert,
  X
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocalizedMessages, type LocalizedMessageKey, type MessageValues } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { credentialApi } from '../../platform/api/credentialApi'
import { localDataApi } from '../../platform/api/localDataApi'
import { settingsApi } from '../../platform/api/settingsApi'
import { translationApi } from '../../platform/api/translationApi'
import { ResizableColumns } from '../../shared/ResizableColumns'
import type { SaveTranslationWordInput, TranslationHistory } from '../../platform/contracts/localData'
import type { TranslationProvider } from '../../platform/contracts/translation'
import { supportsTranslationLanguage, translationLanguageCodes, translationLanguageLabel } from '../../platform/contracts/translationLanguages'
import { CodeEditor } from '../../shared/CodeEditor'
import { contentFingerprint } from '../../shared/fingerprint'
import { errorMessage } from '../../shared/errors'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { useOperationHistory } from '../history/useOperationHistory'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import { useSettings } from '../settings/SettingsProvider'
import {
  alternateTargetLanguage,
  providerLabel,
  translationErrorMessage
} from './translationTools'
import { formatTranslationName, namingFormats, splitIdentifiers, type NamingFormat } from './translationNaming'
import { translationMessages } from './translationMessages'
import { TranslationHistoryPanel, TranslationWordBook } from './TranslationRecordPanels'

type TranslationTab = 'translate' | 'words' | 'history'
type TranslationMessageKey = LocalizedMessageKey<typeof translationMessages>
type TranslationNotice = { key: TranslationMessageKey; values?: MessageValues } | { raw: string }

export function TranslationSurface() {
  const { settings, ready: settingsReady, save: saveSettings } = useSettings()
  const { t, locale } = useLocalizedMessages(translationMessages)
  const [tab, setTab] = useState<TranslationTab>('translate')
  const [stacked, setStacked] = useState(false)
  const [source, setSource] = useState('')
  const [target, setTarget] = useState('')
  const [sourceLang, setSourceLang] = useState('auto')
  const [targetLang, setTargetLang] = useState('zh-CN')
  const [provider, setProvider] = useState<TranslationProvider>('google')
  const [namingFormat, setNamingFormat] = useState<NamingFormat>('camelCase')
  const [providerUsed, setProviderUsed] = useState<TranslationProvider>()
  const [fallbackUsed, setFallbackUsed] = useState(false)
  const [translating, setTranslating] = useState(false)
  const [notice, setNotice] = useState<TranslationNotice>({ key: 'notice.ready' })
  const [failed, setFailed] = useState(false)
  const activeRequest = useRef('')
  const requestSequence = useRef(0)
  const suppressNextAutomaticTranslation = useRef(false)
  const hydratedDefaults = useRef(false)
  const languageName = useCallback(
    (code: string) => translationLanguageLabel(code, locale),
    [locale]
  )
  const noticeText = 'raw' in notice ? notice.raw : t(notice.key, notice.values)

  const session = useMemo(() => ({
    digest: JSON.stringify({
      source: contentFingerprint(source),
      target: contentFingerprint(target),
      sourceLang,
      targetLang,
      provider,
      tab
    }),
    summary: t('session.summary', { source: languageName(sourceLang), target: languageName(targetLang), count: source.length })
  }), [languageName, provider, source, sourceLang, t, tab, target, targetLang])
  const { sessionId, reportError } = useToolSessionReport('translation', session.digest, session.summary)
  const recordOperation = useOperationHistory('translation')
  useEffect(() => {
    if (!settingsReady || hydratedDefaults.current) return
    hydratedDefaults.current = true
    if (translationLanguageCodes.some((code) => code === settings.tools.translationSourceLang)) setSourceLang(settings.tools.translationSourceLang)
    if (translationLanguageCodes.some((code) => code === settings.tools.translationTargetLang) && settings.tools.translationTargetLang !== 'auto') setTargetLang(settings.tools.translationTargetLang)
    setProvider(settings.tools.translationProvider)
  }, [settings.tools.translationProvider, settings.tools.translationSourceLang, settings.tools.translationTargetLang, settingsReady])
  useOperationRestore('translation', (entry) => {
    const metadata = parseOperationMetadata(entry)
    suppressNextAutomaticTranslation.current = true
    setSource(entry.inputText)
    setTarget(entry.outputText)
    if (typeof metadata.sourceLang === 'string') setSourceLang(metadata.sourceLang)
    if (typeof metadata.targetLang === 'string') setTargetLang(metadata.targetLang)
    if (metadata.provider === 'google' || metadata.provider === 'bing' || metadata.provider === 'deepl') setProvider(metadata.provider)
    setTab('translate')
    setFailed(false)
  })

  const cancelActive = useCallback(() => {
    requestSequence.current += 1
    const requestId = activeRequest.current
    activeRequest.current = ''
    if (requestId) void translationApi.cancel(requestId)
  }, [])

  const translate = useCallback(async (value: string) => {
    const trimmed = value.trim()
    if (!trimmed) {
      cancelActive()
      setTarget('')
      setTranslating(false)
      setProviderUsed(undefined)
      return
    }
    cancelActive()
    const sequence = ++requestSequence.current
    const requestId = `translation-${Date.now()}-${crypto.randomUUID()}`
    activeRequest.current = requestId
    setTranslating(true)
    setFailed(false)
    setNotice({ key: 'notice.translating' })
    try {
      if (provider === 'deepl' && !(await credentialApi.getDeepLStatus()).stored) {
        throw new Error('DEEPL_KEY_REQUIRED')
      }
      const result = await translationApi.translate({
        requestId,
        text: value,
        sourceLang,
        targetLang,
        preferredProvider: provider,
        timeoutMs: settings.network.translationTimeoutMs
      })
      if (sequence !== requestSequence.current || activeRequest.current !== requestId) return
      setTarget(result.text)
      setProviderUsed(result.provider)
      setFallbackUsed(result.fallbackUsed)
      setNotice({ key: result.fallbackUsed ? 'notice.completeFallback' : 'notice.complete', values: { provider: providerLabel(result.provider) } })
      recordOperation(t('operation.translate'), `${languageName(sourceLang)} → ${languageName(targetLang)} · ${value.length} · ${result.provider}`, 'success', {
        inputText: value, outputText: result.text, metadata: { sourceLang, targetLang, provider, providerUsed: result.provider }
      })
    } catch (cause) {
      if (sequence !== requestSequence.current) return
      setFailed(true)
      setNotice({ raw: translationErrorMessage(cause, t) })
      recordOperation(t('operation.translate'), `${languageName(sourceLang)} → ${languageName(targetLang)} · ${translationErrorMessage(cause, t)}`, 'error', {
        inputText: value, metadata: { sourceLang, targetLang, provider }
      })
    } finally {
      if (sequence === requestSequence.current) {
        activeRequest.current = ''
        setTranslating(false)
      }
    }
  }, [cancelActive, languageName, provider, recordOperation, settings.network.translationTimeoutMs, sourceLang, t, targetLang])

  useEffect(() => {
    if (provider === 'deepl') return
    if (suppressNextAutomaticTranslation.current) {
      suppressNextAutomaticTranslation.current = false
      return
    }
    if (!source.trim()) {
      setTarget('')
      return
    }
    const timer = window.setTimeout(() => void translate(source), 500)
    return () => {
      window.clearTimeout(timer)
      cancelActive()
    }
  }, [cancelActive, provider, source, translate])

  function prepareForRetranslation() {
    suppressNextAutomaticTranslation.current = false
    cancelActive()
    setTranslating(false)
    setTarget('')
    setProviderUsed(undefined)
    setFallbackUsed(false)
  }

  function changeSource(value: string) {
    prepareForRetranslation()
    setSource(value)
  }

  function exchange() {
    cancelActive()
    const nextSourceLang = targetLang
    const nextTargetLang = sourceLang === 'auto' ? 'en' : sourceLang
    setSourceLang(nextSourceLang)
    setTargetLang(nextTargetLang)
    setSource(target)
    setTarget(source)
    persistDefaults({ translationSourceLang: nextSourceLang, translationTargetLang: nextTargetLang })
  }

  function updateProvider(nextProvider: TranslationProvider) {
    prepareForRetranslation()
    let nextSource = sourceLang
    let nextTarget = targetLang
    if (!supportsTranslationLanguage(nextProvider, nextSource, true)) nextSource = 'auto'
    if (!supportsTranslationLanguage(nextProvider, nextTarget, false)) nextTarget = 'en'
    if (nextSource !== 'auto' && nextSource === nextTarget) nextTarget = alternateTargetLanguage(nextSource)
    setProvider(nextProvider)
    setSourceLang(nextSource)
    setTargetLang(nextTarget)
    persistDefaults({ translationProvider: nextProvider, translationSourceLang: nextSource, translationTargetLang: nextTarget })
  }

  function updateSourceLanguage(value: string) {
    prepareForRetranslation()
    setSourceLang(value)
    const nextTarget = value !== 'auto' && value === targetLang ? alternateTargetLanguage(value) : targetLang
    if (nextTarget !== targetLang) setTargetLang(nextTarget)
    persistDefaults({ translationSourceLang: value, translationTargetLang: nextTarget })
  }

  function updateTargetLanguage(value: string) {
    prepareForRetranslation()
    const nextTarget = value === sourceLang ? alternateTargetLanguage(value) : value
    setTargetLang(nextTarget)
    persistDefaults({ translationTargetLang: nextTarget })
  }

  function persistDefaults(patch: Partial<typeof settings.tools>) {
    if (!settingsReady) return
    void saveSettings({ ...settings, tools: { ...settings.tools, ...patch } }).catch((cause: unknown) => {
      setFailed(true)
      setNotice({ raw: errorMessage(cause) })
    })
  }

  async function copyTarget() {
    try {
      await clipboardApi.writeText(target)
      setFailed(false)
      setNotice({ key: 'notice.copied' })
    } catch {
      setFailed(true)
      setNotice({ key: 'notice.copyFailed' })
    }
  }

  async function saveCurrentWord() {
    if (!source.trim()) return
    try {
      await localDataApi.saveTranslationWord({
        sourceText: source,
        targetText: target,
        sourceLang,
        targetLang,
        remark: ''
      })
      setFailed(false)
      setNotice({ key: 'notice.savedWord' })
    } catch (cause) {
      setFailed(true)
      setNotice({ raw: errorMessage(cause) })
    }
  }

  function applyRecord(item: SaveTranslationWordInput | TranslationHistory) {
    cancelActive()
    suppressNextAutomaticTranslation.current = true
    setTranslating(false)
    setProviderUsed(undefined)
    setFallbackUsed(false)
    setFailed(false)
    setNotice({ key: 'notice.ready' })
    setSource(item.sourceText)
    setTarget(item.targetText)
    setSourceLang(item.sourceLang)
    setTargetLang(item.targetLang)
    persistDefaults({ translationSourceLang: item.sourceLang, translationTargetLang: item.targetLang })
    setTab('translate')
  }

  const formattedName = targetLang === 'en' && !translating ? formatTranslationName(target, namingFormat) : ''

  return (
    <main className="utility-workbench translation-workbench">
      <header className="utility-header">
        <h1 className="visually-hidden">{t('title')}</h1>
        <span className="utility-session">{t('session.label')} <code>{sessionId}</code></span>
      </header>
      <nav className="utility-segments translation-tabs" data-tauri-drag-region>
        {([['translate', 'tab.translate'], ['words', 'tab.words'], ['history', 'tab.history']] as const).map(([id, label]) => (
          <button key={id} className={tab === id ? 'utility-segment utility-segment--active' : 'utility-segment'} type="button" onClick={() => setTab(id)}>{t(label)}</button>
        ))}
        {tab === 'translate' && <PaneLayoutButton stacked={stacked} onChange={setStacked} />}
      </nav>
      {tab === 'translate' && (
        <section className="translation-main">
          <div className="translation-toolbar" data-tauri-drag-region>
            <LanguageSelect provider={provider} value={sourceLang} includeAuto onChange={updateSourceLanguage} />
            <button className="icon-button" type="button" aria-label={t('action.exchange')} onClick={exchange}><ArrowLeftRight /></button>
            <LanguageSelect provider={provider} value={targetLang} onChange={updateTargetLanguage} />
            <span />
            <label>{t('option.provider')}<select value={provider} onChange={(event) => updateProvider(event.target.value as TranslationProvider)}><option value="google">Google</option><option value="bing">Bing</option><option value="deepl">DeepL</option></select></label>
            <button className="icon-button" type="button" aria-label={t('action.copy')} disabled={!target || translating} onClick={() => void copyTarget()}><Copy /></button>
            <button className="icon-button" type="button" aria-label={t('action.favorite')} disabled={!source} onClick={() => void saveCurrentWord()}><Star /></button>
            <button className="icon-button" type="button" aria-label={t('action.clear')} onClick={() => { prepareForRetranslation(); setSource('') }}><X /></button>
          </div>
          <div className="translation-assist-toolbar">
            <button className="secondary-button" type="button" disabled={!source.trim() || splitIdentifiers(source) === source} onClick={() => changeSource(splitIdentifiers(source))}>{t('action.splitIdentifiers')}</button>
            {provider === 'deepl' && <button className="secondary-button" type="button" disabled={!source.trim() || translating} onClick={() => void translate(source)}>{t('action.translateNow')}</button>}
            <label>{t('action.namingFormat')}<select aria-label={t('action.namingFormat')} value={namingFormat} onChange={(event) => setNamingFormat(event.target.value as NamingFormat)}>{namingFormats.map((format) => <option key={format}>{format}</option>)}</select></label>
            <button className="secondary-button" type="button" disabled={!formattedName} title={formattedName || t('action.namingHint')} onClick={() => { void clipboardApi.writeText(formattedName).then(() => { setFailed(false); setNotice({ key: 'notice.copied' }) }).catch(() => { setFailed(true); setNotice({ key: 'notice.copyFailed' }) }) }}><Copy />{t('action.copyName')}</button>
            {formattedName && <code className="translation-name-preview" title={formattedName}>{formattedName}</code>}
          </div>
          {provider === 'deepl' && <div className="translation-engine-hint"><span>{t('deepl.hint')}</span><button className="secondary-button" type="button" onClick={() => void settingsApi.openWindow('tools')}>{t('deepl.configure')}</button></div>}
          <ResizableColumns id="translation-editor" stacked={stacked} className="translation-editor-grid" initialPrimary={1} defaultSizes={[1, 1]} minPrimary={280} minSecondary={280}>
            <CodeEditor ariaLabel={t('aria.source')} value={source} onChange={changeSource} className="utility-code-editor translation-source-editor" lineWrapping />
            <div className="translation-result">
              <CodeEditor ariaLabel={t('aria.result')} value={translating ? t('status.translating') : target} readOnly className="utility-code-editor" lineWrapping />
              <footer>
                {providerUsed && <span><Languages size={13} />{providerLabel(providerUsed)}{fallbackUsed ? ` · ${t('status.fallback')}` : ''}</span>}
                <span>{source.length} / 50000</span>
              </footer>
            </div>
          </ResizableColumns>
        </section>
      )}
      {tab === 'words' && <TranslationWordBook provider={provider} timeoutMs={settings.network.translationTimeoutMs}
        onApply={applyRecord} onSaved={() => { setFailed(false); setNotice({ key: 'notice.wordUpdated' }) }} />}
      {tab === 'history' && <TranslationHistoryPanel onApply={applyRecord} />}
      <footer className={failed ? 'utility-status utility-status--error' : 'utility-status'}>
        <span role="status">{failed ? <TriangleAlert /> : <CheckCircle2 />}{noticeText}</span>
        <span>{t('footer.capabilities')}</span>
        <code>{session.summary}</code>
      </footer>
      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
    </main>
  )
}

function LanguageSelect({ provider, value, includeAuto = false, onChange }: { provider: TranslationProvider; value: string; includeAuto?: boolean; onChange: (value: string) => void }) {
  const { t, locale } = useLocalizedMessages(translationMessages)
  return (
    <select aria-label={includeAuto ? t('aria.sourceLanguage') : t('aria.targetLanguage')} value={value} onChange={(event) => onChange(event.target.value)}>
      {translationLanguageCodes.map((code) => includeAuto || code !== 'auto' ? <option key={code} value={code} disabled={!supportsTranslationLanguage(provider, code, includeAuto)}>{translationLanguageLabel(code, locale)}</option> : null)}
    </select>
  )
}
