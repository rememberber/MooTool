import { History, Languages, Plus, Save, Search, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../../app/i18n'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { credentialApi } from '../../platform/api/credentialApi'
import { useWorkspaceData } from '../settings/useWorkspaceData'
import { useProductImportRevision } from '../../platform/api/useProductImportRevision'
import { translationApi } from '../../platform/api/translationApi'
import type { SaveTranslationWordInput, TranslationHistory } from '../../platform/contracts/localData'
import type { TranslationProvider } from '../../platform/contracts/translation'
import { translationLanguageLabel } from '../../platform/contracts/translationLanguages'
import { CodeEditor } from '../../shared/CodeEditor'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { ToolDialog } from '../../shared/ToolDialog'
import { errorMessage } from '../../shared/errors'
import { translationMessages } from './translationMessages'
import { translationErrorMessage } from './translationTools'
import './translationRecordPanels.css'

function useTranslationCollection<T extends { id: number }>(read: (query: string) => Promise<T[]>) {
  const [query, setQuery] = useState('')
  const importRevision = useProductImportRevision()
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<{ query: string; items: T[]; error?: string }>()
  const generation = useRef(0)

  useEffect(() => {
    const current = ++generation.current
    const timer = window.setTimeout(async () => {
      try {
        const items = await read(query)
        if (current === generation.current) setResult({ query, items })
      } catch (cause) {
        if (current === generation.current) setResult({ query, items: [], error: errorMessage(cause) })
      }
    }, 100)
    return () => {
      generation.current += 1
      window.clearTimeout(timer)
    }
  }, [importRevision, query, read, revision])

  function search(value: string) {
    if (query === value) return
    generation.current += 1
    setQuery(value)
  }

  function refresh(remove?: (item: T) => boolean) {
    generation.current += 1
    if (remove) setResult((current) => current && { ...current, items: current.items.filter((item) => !remove(item)) })
    setRevision((current) => current + 1)
  }

  const visible = result?.query === query ? result : undefined
  return { query, items: visible?.items ?? [], error: visible?.error, loading: !visible, search, refresh }
}

function TranslationSearch({ label, value, onChange }: { label: string; value: string; onChange(value: string): void }) {
  return <label className="translation-record-search compound-field">
    <Search size={13} aria-hidden="true" />
    <input aria-label={label} value={value} placeholder={label} onChange={(event) => onChange(event.currentTarget.value)} />
  </label>
}

function RecordConfirmation({ message, label, onClose, onConfirm }: {
  message: string
  label: string
  onClose(): void
  onConfirm(): void
}) {
  const { t } = useI18n()
  const { t: translate } = useLocalizedMessages(translationMessages)
  return <ToolDialog width={420} title={t('dialog.confirmTitle')} closeLabel={translate('dialog.close')} onClose={onClose} footer={
    <>
      <button className="tool-dialog-command" type="button" data-dialog-initial-focus onClick={onClose}>{t('dialog.cancel')}</button>
      <button className="tool-dialog-command tool-dialog-command--danger" type="button" onClick={onConfirm}>{label}</button>
    </>
  }>
    <p className="tool-dialog-message">{message}</p>
  </ToolDialog>
}

export function TranslationWordBook({ provider, timeoutMs, onApply, onSaved, initialDraft, rememberDraft }: {
  initialDraft?: SaveTranslationWordInput
  rememberDraft(draft?: SaveTranslationWordInput): void
  provider: TranslationProvider
  timeoutMs: number
  onApply(word: SaveTranslationWordInput): void
  onSaved(): void
}) {
  const { t, locale } = useLocalizedMessages(translationMessages)
  const localDataApi = useWorkspaceData()
  const { items, query, loading, error: searchError, search, refresh } = useTranslationCollection(localDataApi.listTranslationWords)
  const [draft, setDraft] = useState<SaveTranslationWordInput | undefined>(initialDraft)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState<number>()
  const activeRequest = useRef('')
  const word = draft ?? items[0]

  useEffect(() => () => {
    const requestId = activeRequest.current
    activeRequest.current = ''
    if (requestId) void translationApi.cancel(requestId).catch(() => undefined)
  }, [])

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (cause) {
      setError(translationErrorMessage(cause, t))
    } finally {
      setBusy(false)
    }
  }

  function edit(patch: Partial<SaveTranslationWordInput>) {
    if (!word) return
    const next = { ...word, ...patch }
    setDraft(next)
    rememberDraft(next)
  }

  async function save(current: SaveTranslationWordInput) {
    setDraft(await localDataApi.saveTranslationWord(current))
    rememberDraft()
    refresh()
    onSaved()
  }

  async function retranslate(current: SaveTranslationWordInput) {
    const requestId = `word-${crypto.randomUUID()}`
    activeRequest.current = requestId
    try {
      if (provider === 'deepl' && !(await credentialApi.getDeepLStatus()).stored) throw new Error('DEEPL_KEY_REQUIRED')
      if (activeRequest.current !== requestId) return
      const result = await translationApi.translate({
        requestId, text: current.sourceText, sourceLang: current.sourceLang, targetLang: current.targetLang,
        preferredProvider: provider, timeoutMs
      })
      if (activeRequest.current === requestId) await save({ ...current, targetText: result.text })
    } finally {
      if (activeRequest.current === requestId) activeRequest.current = ''
    }
  }

  function deleteWord(id: number) {
    setDeleting(undefined)
    void run(async () => {
      await localDataApi.deleteTranslationWord(id)
      setDraft(undefined)
      rememberDraft()
      refresh((item) => item.id === id)
    })
  }

  return <ResizableColumns id="translation-words" className="translation-record-layout"
    defaultSizes={[220, 780]} minPaneWidths={[170, 360]}>
    <aside>
      <TranslationSearch label={t('search.words')} value={query} onChange={search} />
      <div className="translation-record-list" aria-busy={loading}>
        {items.map((item) => <button className={word?.id === item.id ? 'translation-record translation-record--active' : 'translation-record'}
          type="button" key={item.id} disabled={busy} aria-pressed={word?.id === item.id} onClick={() => { rememberDraft(); setDraft(item); setError('') }}>
          <strong>{item.sourceText}</strong><span>{item.targetText}</span>
        </button>)}
      </div>
      <footer>
        <button className="icon-button" type="button" aria-label={t('action.new')} disabled={busy} onClick={() => {
          rememberDraft()
          setDraft({ sourceText: '', targetText: '', sourceLang: 'auto', targetLang: 'zh-CN', remark: '' })
          setError('')
        }}><Plus size={14} /></button>
        <button className="icon-button icon-button--danger" type="button" disabled={busy || !word?.id} aria-label={t('action.delete')}
          onClick={(event) => {
            if (!word?.id) return
            event.currentTarget.focus({ preventScroll: true })
            setDeleting(word.id)
          }}><Trash2 size={14} /></button>
      </footer>
    </aside>
    <section className="translation-word-detail">
      {word ? <>
        <header>
          <span>{translationLanguageLabel(word.sourceLang, locale)} → {translationLanguageLabel(word.targetLang, locale)}</span>
          <div>
            <button className="translation-record-command" type="button" disabled={busy || !word.sourceText.trim()} onClick={() => onApply(word)}><Languages size={14} />{t('action.apply')}</button>
            <button className="translation-record-command" type="button" disabled={busy || !word.sourceText.trim()} onClick={() => void run(() => retranslate(word))}><History size={14} />{t('action.retranslate')}</button>
          </div>
        </header>
        <CodeEditor key={`source-${word.id ?? 'new'}`} ariaLabel={t('field.source')} placeholder={t('field.source')}
          value={word.sourceText} readOnly={busy} onChange={(sourceText) => edit({ sourceText })} className="translation-record-editor text-code-editor" />
        <CodeEditor key={`target-${word.id ?? 'new'}`} ariaLabel={t('field.target')} placeholder={t('field.target')}
          value={word.targetText} readOnly={busy} onChange={(targetText) => edit({ targetText })} className="translation-record-editor text-code-editor" />
        <input aria-label={t('field.remark')} value={word.remark} placeholder={t('field.remark')} readOnly={busy}
          onChange={(event) => edit({ remark: event.currentTarget.value })} />
        <footer>
          {(error || searchError) && <p role="alert" className="translation-record-error">{error || searchError}</p>}
          <button className="tool-dialog-command" type="button" disabled={busy || !word.sourceText.trim()} onClick={() => void run(() => save(word))}><Save size={14} />{t('action.save')}</button>
        </footer>
      </> : (error || searchError)
        ? <p role="alert" className="translation-record-error">{error || searchError}</p>
        : <div className="translation-record-empty">{t('words.empty')}</div>}
      {deleting !== undefined && <RecordConfirmation message={t('confirm.deleteWord')} label={t('action.delete')}
        onClose={() => setDeleting(undefined)} onConfirm={() => deleteWord(deleting)} />}
    </section>
  </ResizableColumns>
}

export function TranslationHistoryPanel({ onApply }: { onApply(item: TranslationHistory): void }) {
  const { t, locale } = useLocalizedMessages(translationMessages)
  const localDataApi = useWorkspaceData()
  const { items, query, loading, error: searchError, search, refresh } = useTranslationCollection(localDataApi.listTranslationHistory)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function remove(id?: number) {
    setBusy(true)
    setError('')
    try {
      if (id === undefined) await localDataApi.clearTranslationHistory()
      else await localDataApi.deleteTranslationHistory(id)
      refresh((item) => id === undefined || item.id === id)
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  return <section className="translation-history">
    <TranslationSearch label={t('search.history')} value={query} onChange={search} />
    <div className="translation-history-list" aria-busy={loading || busy}>
      {(error || searchError) && <p role="alert" className="translation-record-error">{error || searchError}</p>}
      {items.length === 0 ? <div className="translation-record-empty">{t('history.empty')}</div> : items.map((item) => (
        <article key={item.id}>
          <button type="button" disabled={busy} onClick={() => onApply(item)}>
            <header>
              <strong>{translationLanguageLabel(item.sourceLang, locale)} → {translationLanguageLabel(item.targetLang, locale)}</strong>
              <span>{item.translatorType} · {item.createTime}</span>
            </header>
            <p>{item.sourceText}</p>
            <p>{item.targetText}</p>
          </button>
          <button className="icon-button" type="button" aria-label={t('history.delete')} disabled={busy}
            onClick={() => void remove(item.id)}><Trash2 size={13} /></button>
        </article>
      ))}
    </div>
    <footer>
      <button className="tool-dialog-command tool-dialog-command--danger" type="button" disabled={busy || !items.length}
        onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setConfirming(true) }}><Trash2 size={14} />{t('action.clearAll')}</button>
    </footer>
    {confirming && <RecordConfirmation message={t('confirm.clearHistory')} label={t('action.clearAll')}
      onClose={() => setConfirming(false)} onConfirm={() => { setConfirming(false); void remove() }} />}
  </section>
}
