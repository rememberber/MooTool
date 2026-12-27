import { useSettings } from '../settings/SettingsProvider'
import {
  Copy,
  Eraser,
  Star,
  Play,
  Replace,
  Search
} from 'lucide-react'
import { useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { useWorkspaceData } from '../settings/useWorkspaceData'
import { javaRegexApi } from '../../platform/api/javaRegexApi'
import { settingsApi } from '../../platform/api/settingsApi'
import { DiffCodeEditor, type DiffEditorDecoration, type DiffEditorHandle } from '../../shared/DiffCodeEditor'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { ConversionToolbar } from '../../shared/components/ConversionToolbar'
import { useToast } from '../../shared/ToastProvider'
import { ToolDialog } from '../../shared/ToolDialog'
import { errorMessage } from '../../shared/errors'
import { contentFingerprint } from '../../shared/fingerprint'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { ManagedFavoritesDialog } from '../favorites/ManagedFavoritesDialog'
import { useOperationHistory } from '../history/useOperationHistory'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import {
  commonRegexes,
  searchableRegexes,
  normalizeRegexDraft,
  regexEditorRanges,
  regexFlags,
  replaceRegexMatches,
  type RegexEngine,
  type RegexMatch,
  type RegexOptions
} from './regexTools'
import { regexMessages } from './regexMessages'
import { FuncHistoryDialog } from '../history/FuncHistoryDialog'
import { useStoredToolDraft } from '../toolDraft'
import './regexWorkspace.css'

type RegexTab = 'test' | 'common'

type RegexProps = { active?: boolean }

export function RegexSurface(props: RegexProps) {
  const { workspace } = useSettings()
  return workspace ? <RegexSurfaceWorkspace key={workspace.key} {...props} /> : null
}

function RegexSurfaceWorkspace({ active = true }: RegexProps) {
  const localDataApi = useWorkspaceData()
  const { t } = useLocalizedMessages(regexMessages)
  const panelId = useId()
  const toast = useToast()
  const { draft, ready: draftReady, update, setField } = useStoredToolDraft('regex', normalizeRegexDraft)
  const { pattern, source, replacement, options, engine } = draft
  const [tab, setTab] = useState<RegexTab>('test')
  const [matches, setMatches] = useState<RegexMatch[]>([])
  const [error, setError] = useState('')
  const [limited, setLimited] = useState(false)
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState(-1)
  const [hasRun, setHasRun] = useState(false)
  const [patternFilter, setPatternFilter] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [favoritesOpen, setFavoritesOpen] = useState(false)
  const [replaceOpen, setReplaceOpen] = useState(false)
  const replacementPreview = useMemo(() => replaceOpen && !limited
    ? replaceRegexMatches(source, replacement, matches) : undefined, [limited, matches, replaceOpen, replacement, source])
  const session = useMemo(() => ({
    digest: JSON.stringify({
      pattern,
      sourceLength: source.length,
      sourceHash: contentFingerprint(source),
      replacement,
      engine,
      options,
      matches: matches.length,
      error: Boolean(error)
    }),
    summary: t('session.summary', { flags: regexFlags(options), count: matches.length, error: error ? t('session.error') : '' })
  }), [engine, error, matches.length, options, pattern, replacement, source, t])
  const sessionReady = draftReady && !busy && (tab !== 'test' || hasRun)
  const { reportError } = useToolSessionReport('regex', session.digest, session.summary, sessionReady)
  const recordOperation = useOperationHistory('regex')
  const editorRef = useRef<DiffEditorHandle>(null)
  const matchListRef = useRef<HTMLDivElement>(null)
  const debounceTimer = useRef<number | undefined>(undefined)
  const activeRun = useRef<AbortController | null>(null)
  const ranges = useMemo(() => regexEditorRanges(source, matches), [source, matches])
  const decorations = useMemo<DiffEditorDecoration[]>(() => ranges.filter(range => range.to > range.from).map(range => ({
    ...range,
    type: 'mark',
    className: 'regex-match-highlight'
  })), [ranges])
  const runAutomatically = useEffectEvent(() => { void run(false) })
  useLayoutEffect(() => {
    setMatches([])
    setHasRun(false)
    setSelected(-1)
    setError('')
    setLimited(false)
    const pending = draftReady && tab === 'test'
    setBusy(pending)
    if (pending) debounceTimer.current = window.setTimeout(runAutomatically, 300)
    return () => {
      window.clearTimeout(debounceTimer.current)
      activeRun.current?.abort()
    }
  }, [draftReady, engine, options, pattern, source, tab])

  function restoreTest(pattern: string, source: string, metadata: Record<string, unknown>): void {
    const restored = normalizeRegexDraft({ ...metadata, pattern, source })
    update(current => ({
      ...restored,
      options: metadata.options && typeof metadata.options === 'object' ? restored.options : current.options,
      replacement: typeof metadata.replacement === 'string' ? restored.replacement : current.replacement
    }))
    setTab('test')
  }

  useOperationRestore('regex', (entry) => {
    const metadata = parseOperationMetadata(entry)
    restoreTest(typeof metadata.pattern === 'string' ? metadata.pattern : pattern, entry.inputText, { engine, ...metadata })
  }, draftReady)
  const query = patternFilter.trim().toLowerCase()
  const filteredPatterns = query ? searchableRegexes.filter((item) =>
    `${t(`common.${item.id}`)} ${item.pattern}`.toLowerCase().includes(query)
  ) : commonRegexes

  async function run(saveHistory = true): Promise<void> {
    window.clearTimeout(debounceTimer.current)
    activeRun.current?.abort()
    const controller = new AbortController()
    activeRun.current = controller
    const { signal } = controller
    setBusy(true)
    setMatches([])
    setSelected(-1)
    setLimited(false)
    setError('')
    try {
      if (pattern.length > 16_000 || source.length > 1_000_000) throw new Error('REGEX_INPUT_LIMIT')
      let result: RegexMatch[]
      let reachedLimit = false
      if (engine === 'java') {
        const javaResult = await javaRegexApi.match({ pattern, source, options }, signal)
        result = javaResult.matches.map((match) => ({
          index: match.index,
          end: match.index + match.value.length,
          value: match.value,
          groups: match.groups,
          namedGroups: {}
        }))
        reachedLimit = javaResult.limited
      } else {
        const scriptResult = await matchJavaScriptRegex(pattern, source, options, signal)
        result = scriptResult.matches
        reachedLimit = scriptResult.limited
      }
      if (signal.aborted) return
      setMatches(result)
      setLimited(reachedLimit)
      setHasRun(true)
      if (saveHistory) {
        const outputText = reachedLimit ? source : replaceRegexMatches(source, replacement, result) ?? source
        recordOperation(t('action.run'), `/${pattern}/${regexFlags(options)} · ${result.length}`, 'success', {
          inputText: source,
          outputText,
          metadata: { pattern, replacement, options, engine }
        })
        void localDataApi.saveFuncHistory({
          funcType: 'regex',
          summary: t('result.matches', { count: String(result.length) }),
          inputText: pattern,
          outputText: source,
          extraData: JSON.stringify({ options, engine, replacement, matchCount: result.length })
        }).catch(() => undefined)
      }
    } catch (cause) {
      if (signal.aborted) return
      const message = cause instanceof Error ? cause.message : String(cause)
      if (message.includes('REGEX_CANCELLED')) return
      const display = message.includes('REGEX_TIMEOUT') ? t('match.timeout')
        : message.includes('JAVA_REGEX_UNAVAILABLE') || message.includes('JDK 11+ is required') ? t('engine.hint')
        : message.includes('REGEX_OUTPUT_LIMIT') ? t('match.outputLimit')
        : message.includes('REGEX_INPUT_LIMIT') ? t('match.inputLimit')
        : t('result.invalid', { error: message })
      setError(display)
      setHasRun(true)
      if (saveHistory) {
        recordOperation(t('action.run'), `/${pattern}/${regexFlags(options)} · ${display}`, 'error', {
          inputText: source,
          metadata: { pattern, replacement, options, engine }
        })
      }
    } finally {
      if (activeRun.current === controller) {
        activeRun.current = null
        if (!signal.aborted) setBusy(false)
      }
    }
  }

  function focusMatch(index: number): void {
    if (!matches.length) return
    const next = (index + matches.length) % matches.length
    const { from, to } = ranges[next]
    setSelected(next)
    editorRef.current?.selectRange(from, to)
    matchListRef.current?.children.item(next)?.scrollIntoView({ block: 'nearest' })
  }

  function setOption(key: keyof RegexOptions, checked: boolean): void {
    update(current => ({ ...current, options: { ...current.options, [key]: checked } }))
  }

  async function copyPattern(): Promise<void> {
    try {
      await clipboardApi.writeText(pattern)
      toast({ tone: 'success', message: t('action.copied') })
    } catch {
      toast({ tone: 'error', message: t('error.clipboard') })
    }
  }

  return (
    <main className="conversion-workbench expression-workbench regex-workbench">
      <h1 className="visually-hidden">{t('field.pattern')}</h1>
      <ConversionToolbar<RegexTab> label={t('field.pattern')} panelId={panelId} active={tab} onChange={setTab}
        labels={{ test: t('tab.test'), common: t('tab.common') }}
        historyLabel={t('action.history')} onHistory={() => setHistoryOpen(true)}
        leadingAction={<>
          {tab === 'common' && <label className="regex-common__search compound-field">
            <Search size={14} />
            <input type="search" value={patternFilter} aria-label={t('search.placeholder')}
              placeholder={t('search.placeholder')} onChange={(event) => setPatternFilter(event.target.value)} />
          </label>}
          <button className="toolbar-button" type="button" aria-label={t('favorite.title')} title={t('favorite.title')} onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true })
            setFavoritesOpen(true)
          }}><Star size={14} /><span>{t('favorite.title')}</span></button>
        </>} />

      {tab === 'test' ? (
        <section className="regex-test" role="tabpanel" id={panelId} aria-labelledby={`${panelId}-test`}>
          <div className="regex-controls">
            <label htmlFor="regex-pattern">{t('field.pattern')}</label>
            <form className="regex-expression" onSubmit={(event) => {
              event.preventDefault()
              void run()
            }}>
              <div className="regex-pattern-field">
                <input id="regex-pattern" value={pattern} spellCheck={false} onChange={(event) => setField('pattern', event.target.value)} />
                <div className="regex-pattern-actions">
                  <button className="toolbar-button" type="button" aria-label={t('action.copy')} title={t('action.copy')}
                    onClick={() => void copyPattern()}><Copy size={14} /></button>
                  <button className="toolbar-button" type="button" aria-label={t('action.clear')} title={t('action.clear')}
                    onClick={() => update(current => ({ ...current, pattern: '', source: '' }))}><Eraser size={14} /></button>
                </div>
              </div>
              <button className="primary-button" type="submit">
                <Play size={14} />{t('action.run')}
              </button>
            </form>
            <div className="regex-engine">
              <label htmlFor="regex-engine">{t('engine.label')}</label>
              <select id="regex-engine" value={engine} onChange={(event) => setField('engine', event.target.value as RegexEngine)}>
                <option value="java">{t('engine.java')}</option>
                <option value="javascript">{t('engine.javascript')}</option>
              </select>
            </div>
            {engine === 'java' && <p className="regex-hint">
              {t('engine.hint')} <button type="button" onClick={() => {
                void settingsApi.openWindow('runtime').catch((cause: unknown) =>
                  toast({ tone: 'error', message: errorMessage(cause, 'regex.settings') }))
              }}>{t('engine.settings')}</button>
            </p>}
            <div className="regex-flags" role="group" aria-label={t('aria.flags')}>
              <Flag label={t('flag.global')} checked={options.global} onChange={(value) => setOption('global', value)} />
              <Flag label={t('flag.ignoreCase')} checked={options.ignoreCase} onChange={(value) => setOption('ignoreCase', value)} />
              <Flag label={t('flag.multiline')} checked={options.multiline} onChange={(value) => setOption('multiline', value)} />
              <Flag label={t('flag.dotAll')} checked={options.dotAll} onChange={(value) => setOption('dotAll', value)} />
              {engine === 'javascript' && <Flag label="u · Unicode" checked={options.unicode} onChange={(value) => setOption('unicode', value)} />}
            </div>
          </div>
          <ResizableColumns id="regex-test" className="regex-grid" defaultSizes={[710, 290]} minPaneWidths={[320, 220]}>
            <section className="regex-source">
              <header>
                <span title={t('pane.characters', { count: source.length })}>{t('pane.source')}</span>
                <button className="toolbar-button" type="button" onClick={(event) => {
                  event.currentTarget.focus({ preventScroll: true })
                  setReplaceOpen(true)
                }}><Replace size={14} />{t('action.replace')}</button>
              </header>
              <DiffCodeEditor
                ref={editorRef}
                ariaLabel={t('aria.source')}
                className="regex-source-editor text-code-editor conversion-editor"
                lineWrapping
                decorations={decorations}
                readOnly={false}
                value={source}
                onChange={value => setField('source', value)}
              />
            </section>
            <section className="regex-results">
              <header className="regex-results__header">
                <div role="status" className={error ? 'regex-results__status regex-results__status--error' : 'regex-results__status'}>
                  <span>{error || (busy ? t('match.working') : hasRun ? t('result.matches', { count: matches.length }) : t('result.waiting'))}</span>
                </div>
                <div className="regex-navigation">
                  <button className="toolbar-button" type="button" disabled={!matches.length}
                    onClick={() => focusMatch(selected < 0 ? matches.length - 1 : selected - 1)}>{t('match.previous')}</button>
                  <button className="toolbar-button" type="button" disabled={!matches.length}
                    onClick={() => focusMatch(selected + 1)}>{t('match.next')}</button>
                </div>
              </header>
              {limited && <p className="regex-results__limit" role="status">{t('match.limited')}</p>}
              <div className="regex-match-list" ref={matchListRef}>
                {hasRun && !error && !busy && matches.length === 0 && <p className="regex-empty">{t('result.empty')}</p>}
                {!hasRun && !busy && <p className="regex-empty">{t('result.instructions')}</p>}
                {matches.map((match, index) => (
                  <button type="button" aria-label={'#' + (index + 1) + ': ' + (match.value || '∅')}
                    aria-pressed={selected === index} key={[match.index, match.end, index].join(':')} onClick={() => focusMatch(index)}>
                    <span>#{index + 1} · {match.index}</span>
                    <strong>{match.value || '∅'}</strong>
                    {match.groups.length > 0 && <code>{match.groups.join(' · ')}</code>}
                    {Object.entries(match.namedGroups).map(([name, group]) => (
                      <code key={name}>{'$<'}{name}{'>'} {group || '∅'}</code>
                    ))}
                  </button>
                ))}
              </div>
            </section>
          </ResizableColumns>
        </section>
      ) : (
        <section className="regex-common" role="tabpanel" id={panelId} aria-labelledby={`${panelId}-common`}>
          <div className="common-pattern-list">
            {filteredPatterns.map((item) => (
              <button type="button" key={item.id} onClick={() => {
                setField('pattern', item.pattern)
                setTab('test')
              }}>
                <strong>{t(`common.${item.id}`)}</strong>
                <code>{item.pattern}</code>
              </button>
            ))}
          </div>
        </section>
      )}

      <ManagedFavoritesDialog open={active && favoritesOpen} kind="regex" currentValue={pattern} onClose={() => setFavoritesOpen(false)} onApply={(nextPattern) => {
        setField('pattern', nextPattern)
        setTab('test')
      }} />
      <FuncHistoryDialog open={active && historyOpen} funcType="regex" onClose={() => setHistoryOpen(false)} onApply={(record) => {
        restoreTest(record.inputText, record.outputText, parseOperationMetadata({ metadataJson: record.extraData ?? '{}' }))
      }} />
      {active && replaceOpen && <ToolDialog title={t('action.replace')} closeLabel={t('action.close')} onClose={() => setReplaceOpen(false)} footer={
        <button className="primary-button" type="button" disabled={busy || !matches.length || replacementPreview === undefined} onClick={() => {
          if (replacementPreview === undefined) return
          setField('source', replacementPreview)
          setReplaceOpen(false)
        }}>{t('action.applyReplace')}</button>
      }>
        <div className="regex-replace">
          <label htmlFor="regex-replacement">{t('field.replace')}</label>
          <input id="regex-replacement" value={replacement} spellCheck={false} data-dialog-initial-focus
            onChange={(event) => setField('replacement', event.target.value)} />
          <p>{t('field.preview')}</p>
          {busy || error || replacementPreview === undefined
            ? <p className="regex-empty" role="status">{error || t(busy ? 'match.working' : limited ? 'match.limited' : 'replace.limit')}</p>
            : <pre aria-label={t('field.preview')}>{replacementPreview}</pre>}
        </div>
      </ToolDialog>}
      {reportError && <p className="tool-surface-report-error" role="alert">{t('report.error', { error: reportError })}</p>}
    </main>
  )
}

function matchJavaScriptRegex(
  pattern: string,
  source: string,
  options: RegexOptions,
  signal: AbortSignal
): Promise<{ matches: RegexMatch[]; limited: boolean }> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const task = new Worker(new URL('./regex.worker.ts', import.meta.url), { type: 'module' })
    const finish = () => {
      window.clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      task.terminate()
    }
    const cancel = () => {
      finish()
      reject(signal.reason)
    }
    const timer = window.setTimeout(() => {
      finish()
      reject(new Error('REGEX_TIMEOUT'))
    }, 2000)
    signal.addEventListener('abort', cancel, { once: true })
    task.onmessage = (event: MessageEvent<{ matches?: RegexMatch[]; limited?: boolean; error?: string }>) => {
      finish()
      if (event.data.error) reject(new Error(event.data.error))
      else resolve({ matches: event.data.matches ?? [], limited: Boolean(event.data.limited) })
    }
    task.onerror = (event) => {
      finish()
      reject(new Error(event.message || 'REGEX_WORKER'))
    }
    task.postMessage({ pattern, source, options })
  })
}

function Flag({ label, checked, onChange }: {
  label: string
  checked: boolean
  onChange(checked: boolean): void
}) {
  return (
    <label>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  )
}
