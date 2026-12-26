import { PaneLayoutButton } from '../../shared/components/PaneLayoutButton'
import {
  ArrowLeftRight,
  Copy,
  Languages,
  Star,
  X
} from 'lucide-react'
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { credentialApi } from '../../platform/api/credentialApi'
import { useWorkspaceData } from '../settings/useWorkspaceData'
import { settingsApi } from '../../platform/api/settingsApi'
import { translationApi } from '../../platform/api/translationApi'
import { ResizableColumns } from '../../shared/ResizableColumns'
import type { SaveTranslationWordInput, TranslationHistory } from '../../platform/contracts/localData'
import type { TranslationProvider } from '../../platform/contracts/translation'
import { supportedTranslationDefaults, supportsTranslationLanguage, translationLanguageCodes, translationLanguageLabel } from '../../platform/contracts/translationLanguages'
import { useToast } from '../../shared/ToastProvider'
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

import './translationWorkspace.css'

type TranslationTab = 'translate' | 'words' | 'history'
export function TranslationSurface() {
  const localDataApi = useWorkspaceData()
  const { workspace, settings, ready: settingsReady, save: saveSettings } = useSettings()
  const { t, locale } = useLocalizedMessages(translationMessages)
  const wordDrafts = useRef(new Map<string, SaveTranslationWordInput>())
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
  const toast = useToast()
  const activeRequest = useRef('')
  const requestSequence = useRef(0)
  const restoredSource = useRef<string | null>(null)
  const languageName = useCallback(
    (code: string) => translationLanguageLabel(code, locale),
    [locale]
  )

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
  const { reportError } = useToolSessionReport('translation', session.digest, session.summary)
  const recordOperation = useOperationHistory('translation')
  const cancelActive = useCallback(() => {
    requestSequence.current += 1
    const requestId = activeRequest.current
    activeRequest.current = ''
    if (requestId) void translationApi.cancel(requestId).catch(() => undefined)
  }, [])

  useEffect(() => {
    setTranslating(false)
    return cancelActive
  }, [cancelActive, workspace?.key])

  // Settings can change in the main window while this tool stays mounted.
  const syncPreferences = useEffectEvent(() => {
    const { translationProvider } = settings.tools
    const { translationSourceLang: nextSource, translationTargetLang: nextTarget } = supportedTranslationDefaults(settings.tools)
    if (provider === translationProvider && sourceLang === nextSource && targetLang === nextTarget) return
    prepareForRetranslation()
    setProvider(translationProvider)
    setSourceLang(nextSource)
    setTargetLang(nextTarget)
  })
  useEffect(() => {
    if (settingsReady) syncPreferences()
  }, [settings.tools.translationProvider, settings.tools.translationSourceLang, settings.tools.translationTargetLang, settingsReady])

  useOperationRestore('translation', (entry) => {
    const metadata = parseOperationMetadata(entry)
    restore(entry.inputText, entry.outputText)
    const restoredProvider = metadata.provider === 'google' || metadata.provider === 'bing' || metadata.provider === 'deepl'
      ? metadata.provider : provider
    const pair = supportedTranslationDefaults({
      translationProvider: restoredProvider,
      translationSourceLang: typeof metadata.sourceLang === 'string' ? metadata.sourceLang : sourceLang,
      translationTargetLang: typeof metadata.targetLang === 'string' ? metadata.targetLang : targetLang
    })
    setProvider(restoredProvider)
    setSourceLang(pair.translationSourceLang)
    setTargetLang(pair.translationTargetLang)
  }, settingsReady)

  async function translate(value: string) {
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
    try {
      if (provider === 'deepl' && !(await credentialApi.getDeepLStatus()).stored) {
        throw new Error('DEEPL_KEY_REQUIRED')
      }
      // Reading the keychain can outlive a clear, restore, or provider change.
      if (sequence !== requestSequence.current) return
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
      recordOperation(t('operation.translate'), `${languageName(sourceLang)} → ${languageName(targetLang)} · ${value.length} · ${result.provider}`, 'success', {
        inputText: value, outputText: result.text, metadata: { sourceLang, targetLang, provider, providerUsed: result.provider }
      })
    } catch (cause) {
      if (sequence !== requestSequence.current || String(cause).includes('ABORTED')) return
      toast({ tone: 'error', message: translationErrorMessage(cause, t) })
      recordOperation(t('operation.translate'), `${languageName(sourceLang)} → ${languageName(targetLang)} · ${translationErrorMessage(cause, t)}`, 'error', {
        inputText: value, metadata: { sourceLang, targetLang, provider }
      })
    } finally {
      if (sequence === requestSequence.current) {
        activeRequest.current = ''
        setTranslating(false)
      }
    }
  }

  const translateAutomatically = useEffectEvent((scheduledWorkspace?: string) => {
    if (scheduledWorkspace !== workspace?.key) return
    // A history entry may restore the same input while a debounce is pending.
    if (restoredSource.current !== source) void translate(source)
  })
  useEffect(() => {
    if (!settingsReady || provider === 'deepl' || !source.trim() || restoredSource.current === source) return
    const timer = window.setTimeout(translateAutomatically, 500, workspace?.key)
    return () => {
      window.clearTimeout(timer)
      cancelActive()
    }
  }, [cancelActive, settingsReady, provider, source, sourceLang, targetLang, settings.network.translationTimeoutMs])

  function prepareForRetranslation() {
    restoredSource.current = null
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
    restoredSource.current = null
    cancelActive()
    setTranslating(false)
    setProviderUsed(undefined)
    setFallbackUsed(false)
    const next = supportedTranslationDefaults({
      translationProvider: provider,
      translationSourceLang: targetLang,
      translationTargetLang: sourceLang === 'auto' ? 'en' : sourceLang
    })
    setSourceLang(next.translationSourceLang)
    setTargetLang(next.translationTargetLang)
    setSource(target)
    setTarget(source)
    persistDefaults(next)
  }

  function updateProvider(nextProvider: TranslationProvider) {
    prepareForRetranslation()
    const next = supportedTranslationDefaults({
      translationProvider: nextProvider,
      translationSourceLang: sourceLang,
      translationTargetLang: targetLang
    })
    setProvider(nextProvider)
    setSourceLang(next.translationSourceLang)
    setTargetLang(next.translationTargetLang)
    persistDefaults({ translationProvider: nextProvider, ...next })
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
    void saveSettings(current => ({ ...current, tools: { ...current.tools, ...patch } })).catch((cause: unknown) => {
      toast({ tone: 'error', message: errorMessage(cause) })
    })
  }

  async function copyText(text: string) {
    try {
      await clipboardApi.writeText(text)
      toast({ tone: 'success', message: t('notice.copied') })
    } catch {
      toast({ tone: 'error', message: t('notice.copyFailed') })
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
      toast({ tone: 'success', message: t('notice.savedWord') })
    } catch (cause) {
      toast({ tone: 'error', message: errorMessage(cause) })
    }
  }

  function restore(input: string, output: string) {
    cancelActive()
    restoredSource.current = input
    setTranslating(false)
    setProviderUsed(undefined)
    setFallbackUsed(false)
    setSource(input)
    setTarget(output)
    setTab('translate')
  }

  function applyRecord(item: SaveTranslationWordInput | TranslationHistory) {
    restore(item.sourceText, item.targetText)
    const next = supportedTranslationDefaults({
      translationProvider: provider,
      translationSourceLang: item.sourceLang,
      translationTargetLang: item.targetLang
    })
    setSourceLang(next.translationSourceLang)
    setTargetLang(next.translationTargetLang)
    persistDefaults(next)
  }

  const formattedName = targetLang === 'en' && !translating ? formatTranslationName(target, namingFormat) : ''

  return (
    <main className="utility-workbench translation-workbench">
      <h1 className="visually-hidden">{t('title')}</h1>
      <nav className="tool-tabs translation-tabs" role="tablist" aria-label={t('title')} data-tauri-drag-region>
        {([['translate', 'tab.translate'], ['words', 'tab.words'], ['history', 'tab.history']] as const).map(([id, label]) => (
          <button key={id} className="tool-tab" role="tab" aria-selected={tab === id}
            type="button" onClick={() => setTab(id)}>{t(label)}</button>
        ))}
        <span className="translation-spacer" data-tauri-drag-region />
        {tab === 'translate' && <PaneLayoutButton stacked={stacked} onChange={setStacked} />}
      </nav>
      {tab === 'translate' && (
        <section className="translation-main">
          <div className="translation-toolbar" data-tauri-drag-region>
            <LanguageSelect provider={provider} value={sourceLang} includeAuto onChange={updateSourceLanguage} />
            <button className="icon-button" type="button" aria-label={t('action.exchange')} onClick={exchange}><ArrowLeftRight size={14} /></button>
            <LanguageSelect provider={provider} value={targetLang} onChange={updateTargetLanguage} />
            <span className="translation-spacer" data-tauri-drag-region />
            <label>{t('option.provider')}<select value={provider} onChange={(event) => updateProvider(event.target.value as TranslationProvider)}><option value="google">Google</option><option value="bing">Bing</option><option value="deepl">DeepL</option></select></label>
            <button className="icon-button" type="button" aria-label={t('action.copy')} disabled={!target || translating} onClick={() => void copyText(target)}><Copy size={14} /></button>
            <button className="icon-button" type="button" aria-label={t('action.favorite')} disabled={!source} onClick={() => void saveCurrentWord()}><Star size={14} /></button>
            <button className="icon-button" type="button" aria-label={t('action.clear')} onClick={() => changeSource('')}><X size={14} /></button>
          </div>
          <div className="translation-assist-toolbar">
            <button className="toolbar-button" type="button" disabled={!source.trim() || splitIdentifiers(source) === source} onClick={() => changeSource(splitIdentifiers(source))}>{t('action.splitIdentifiers')}</button>
            {provider === 'deepl' && <button className="toolbar-button" type="button" disabled={!source.trim() || translating} onClick={() => void translate(source)}>{t('action.translateNow')}</button>}
            <label>{t('action.namingFormat')}<select aria-label={t('action.namingFormat')} value={namingFormat} onChange={(event) => setNamingFormat(event.target.value as NamingFormat)}>{namingFormats.map((format) => <option key={format}>{format}</option>)}</select></label>
            <button className="toolbar-button" type="button" disabled={!formattedName} title={formattedName || t('action.namingHint')} onClick={() => void copyText(formattedName)}><Copy size={13} />{t('action.copyName')}</button>
            {formattedName && <code className="translation-name-preview" title={formattedName}>{formattedName}</code>}
          </div>
          {provider === 'deepl' && <div className="translation-engine-hint"><span>{t('deepl.hint')}</span><button className="toolbar-button" type="button" onClick={() => void settingsApi.openWindow('tools')}>{t('deepl.configure')}</button></div>}
          <ResizableColumns id="translation-editor" stacked={stacked} className="translation-editor-grid" defaultSizes={[1, 1]} minPaneWidths={[280, 280]}>
            <CodeEditor ariaLabel={t('aria.source')} placeholder={t('aria.source')} value={source} onChange={changeSource} className="translation-editor translation-source-editor text-code-editor" lineWrapping />
            <div className="translation-result">
              <CodeEditor ariaLabel={t('aria.result')} value={translating ? t('status.translating') : target} readOnly className="translation-editor text-code-editor" lineWrapping />
              <footer>
                {providerUsed && <span><Languages size={13} />{providerLabel(providerUsed)}{fallbackUsed ? ` · ${t('status.fallback')}` : ''}</span>}
                <span>{source.length} / 50000</span>
              </footer>
            </div>
          </ResizableColumns>
        </section>
      )}
      {tab === 'words' && workspace && <TranslationWordBook key={workspace.key}
        initialDraft={wordDrafts.current.get(workspace.key)}
        rememberDraft={draft => {
          if (draft) wordDrafts.current.set(workspace.key, draft)
          else wordDrafts.current.delete(workspace.key)
        }}
        provider={provider} timeoutMs={settings.network.translationTimeoutMs}
        onApply={applyRecord} onSaved={() => toast({ tone: 'success', message: t('notice.wordUpdated') })} />}
      {tab === 'history' && workspace && <TranslationHistoryPanel key={workspace.key} onApply={applyRecord} />}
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
