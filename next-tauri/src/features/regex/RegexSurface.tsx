import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Eraser,
  History,
  Star,
  Play,
  Replace,
  Search,
  TriangleAlert
} from 'lucide-react'
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { localDataApi } from '../../platform/api/localDataApi'
import { javaRegexApi } from '../../platform/api/javaRegexApi'
import { settingsApi } from '../../platform/api/settingsApi'
import { DiffCodeEditor, type DiffEditorDecoration, type DiffEditorHandle } from '../../shared/DiffCodeEditor'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { ToolDialog } from '../../shared/ToolDialog'
import { errorMessage } from '../../shared/errors'
import { contentFingerprint } from '../../shared/fingerprint'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { ManagedFavoritesDialog } from '../favorites/ManagedFavoritesDialog'
import { useOperationHistory } from '../history/useOperationHistory'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import {
  commonRegexes,
  normalizeRegexDraft,
  regexFlags,
  replaceRegexMatches,
  type RegexEngine,
  type RegexMatch,
  type RegexOptions
} from './regexTools'
import { regexMessages } from './regexMessages'
import { FuncHistoryDialog } from '../history/FuncHistoryDialog'
import { readStoredToolDraft, writeStoredToolDraft } from '../toolDraft'
import './regexWorkspace.css'

type RegexTab = 'test' | 'common'

const regexDraftKey = 'mootool.regex.draft'
function readRegexDraft() {
  try {
    return normalizeRegexDraft(JSON.parse(window.localStorage.getItem(regexDraftKey) ?? 'null'))
  } catch {
    return normalizeRegexDraft(null)
  }
}

export function RegexSurface() {
  const { t } = useLocalizedMessages(regexMessages)
  const initialDraft = useMemo(readRegexDraft, [])
  const [tab, setTab] = useState<RegexTab>('test')
  const [pattern, setPatternState] = useState(initialDraft.pattern)
  const [source, setSourceState] = useState(initialDraft.source)
  const [replacement, setReplacementState] = useState(initialDraft.replacement)
  const [options, setOptionsState] = useState(initialDraft.options)
  const [engine, setEngineState] = useState<RegexEngine>(initialDraft.engine)
  const [draftReady, setDraftReady] = useState(false)
  const draftRevision = useRef(0)
  function setPattern(value: string): void {
    draftRevision.current += 1
    setPatternState(value)
  }
  function setSource(value: string): void {
    draftRevision.current += 1
    setSourceState(value)
  }
  function setReplacement(value: string): void {
    draftRevision.current += 1
    setReplacementState(value)
  }
  function setOptions(value: SetStateAction<RegexOptions>): void {
    draftRevision.current += 1
    setOptionsState(value)
  }
  function setEngine(value: RegexEngine): void {
    draftRevision.current += 1
    setEngineState(value)
  }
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
  const [copied, setCopied] = useState(false)
  const [actionError, setActionError] = useState('')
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
  const sessionReady = draftReady && !busy && (tab !== 'test' || !pattern || hasRun)
  const { reportError } = useToolSessionReport('regex', session.digest, session.summary, sessionReady)
  const recordOperation = useOperationHistory('regex')
  const editorRef = useRef<DiffEditorHandle>(null)
  const matchListRef = useRef<HTMLDivElement>(null)
  const debounceTimer = useRef<number | undefined>(undefined)
  const activeRun = useRef<AbortController | null>(null)
  const copyTimer = useRef<number | undefined>(undefined)
  const decorations = useMemo<DiffEditorDecoration[]>(() => matches.filter((match) => match.value.length).map((match) => ({
    from: match.index,
    to: match.index + match.value.length,
    type: 'mark',
    className: 'regex-match-highlight'
  })), [matches])
  useEffect(() => {
    let alive = true
    void readStoredToolDraft('regex').then((raw) => {
      if (!alive || draftRevision.current !== 0 || raw === null) return
      try {
        const next = normalizeRegexDraft(JSON.parse(raw))
        setPatternState(next.pattern)
        setSourceState(next.source)
        setReplacementState(next.replacement)
        setOptionsState(next.options)
        setEngineState(next.engine)
      } catch {
        // Keep the current draft when the stored document is not JSON.
      }
    }).finally(() => {
      if (alive) setDraftReady(true)
    })
    return () => { alive = false }
  }, [])
  useEffect(() => {
    if (!draftReady) return
    const timer = window.setTimeout(() => {
      writeStoredToolDraft('regex', JSON.stringify({ pattern, source, replacement, options, engine }))
    }, 250)
    return () => window.clearTimeout(timer)
  }, [draftReady, engine, options, pattern, replacement, source])
  const runAutomatically = useEffectEvent(() => { void run(false) })
  useLayoutEffect(() => {
    setMatches([])
    setHasRun(false)
    setSelected(-1)
    setError('')
    setLimited(false)
    const pending = draftReady && tab === 'test' && Boolean(pattern)
    setBusy(pending)
    if (pending) debounceTimer.current = window.setTimeout(runAutomatically, 300)
    return () => {
      window.clearTimeout(debounceTimer.current)
      activeRun.current?.abort()
    }
  }, [draftReady, engine, options, pattern, source, tab])
  useEffect(() => () => window.clearTimeout(copyTimer.current), [])

  function restoreTest(pattern: string, source: string, metadata: Record<string, unknown>): void {
    const draft = normalizeRegexDraft({ ...metadata, pattern, source })
    setPattern(draft.pattern)
    setSource(draft.source)
    setEngine(draft.engine)
    if (metadata.options && typeof metadata.options === 'object') setOptions(draft.options)
    if (typeof metadata.replacement === 'string') setReplacement(draft.replacement)
    setTab('test')
  }

  useOperationRestore('regex', (entry) => {
    const metadata = parseOperationMetadata(entry)
    restoreTest(typeof metadata.pattern === 'string' ? metadata.pattern : pattern, entry.inputText, { engine, ...metadata })
  })
  const filteredPatterns = commonRegexes.filter((item) => (
    !patternFilter.trim()
    || `${t(`common.${item.id}`)} ${item.pattern}`.toLowerCase().includes(patternFilter.trim().toLowerCase())
  ))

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
    const match = matches[next]
    setSelected(next)
    editorRef.current?.selectRange(match.index, match.end)
    matchListRef.current?.children.item(next)?.scrollIntoView({ block: 'nearest' })
  }

  function setOption(key: keyof RegexOptions, checked: boolean): void {
    setOptions((current) => ({ ...current, [key]: checked }))
  }

  async function copyPattern(): Promise<void> {
    try {
      await clipboardApi.writeText(pattern)
      setCopied(true)
      setActionError('')
      window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => setCopied(false), 1200)
    } catch {
      setActionError(t('error.clipboard'))
    }
  }

  return (
    <main className="regex-workbench">
      <h1 className="visually-hidden">Regex</h1>
      <header className="regex-tabs">
        <div className="utility-segments" role="tablist">
          <button className={tab === 'test' ? 'utility-segment utility-segment--active' : 'utility-segment'}
            type="button" role="tab" aria-selected={tab === 'test'} onClick={() => setTab('test')}>
            {t('tab.test')}
          </button>
          <button className={tab === 'common' ? 'utility-segment utility-segment--active' : 'utility-segment'}
            type="button" role="tab" aria-selected={tab === 'common'} onClick={() => setTab('common')}>
            {t('tab.common')}
          </button>
        </div>
        <span className="regex-tabs__drag" data-tauri-drag-region aria-hidden="true" />
        <button className="toolbar-button" type="button" onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true })
          setFavoritesOpen(true)
        }}><Star size={14} />{t('favorite.title')}</button>
        <button className="toolbar-button" type="button" onClick={() => setHistoryOpen(true)}><History size={14} />{t('action.history')}</button>
      </header>

      {tab === 'test' ? (
        <section className="regex-test">
          <div className="regex-controls">
            <label htmlFor="regex-pattern">{t('field.pattern')}</label>
            <form className="regex-expression" onSubmit={(event) => {
              event.preventDefault()
              void run()
            }}>
              <input
                id="regex-pattern"
                value={pattern}
                spellCheck={false}
                onChange={(event) => setPattern(event.target.value)}
              />
              <button className="toolbar-button regex-icon" type="button"
                aria-label={t(copied ? 'action.copied' : 'action.copy')}
                title={t(copied ? 'action.copied' : 'action.copy')} onClick={() => void copyPattern()}>
                {copied ? <CheckCircle2 size={14} /> : <Copy size={14} />}
              </button>
              <button className="toolbar-button regex-icon" type="button"
                aria-label={t('action.clear')} title={t('action.clear')} onClick={() => {
                  setPattern('')
                  setSource('')
                }}><Eraser size={14} /></button>
              <button className="primary-button" type="submit">
                <Play size={14} />{t('action.run')}
              </button>
            </form>
            <div className="regex-engine">
              <label htmlFor="regex-engine">{t('engine.label')}</label>
              <select id="regex-engine" value={engine} onChange={(event) => setEngine(event.target.value as RegexEngine)}>
                <option value="java">{t('engine.java')}</option>
                <option value="javascript">{t('engine.javascript')}</option>
              </select>
              {engine === 'java' && <>
                <span>{t('engine.hint')}</span>
                <button className="toolbar-button" type="button" onClick={() => {
                  setActionError('')
                  void settingsApi.openWindow('runtime').catch((cause: unknown) => setActionError(errorMessage(cause, 'regex.settings')))
                }}>{t('engine.settings')}</button>
              </>}
            </div>
            <div className="regex-flags" role="group" aria-label={t('aria.flags')}>
              <Flag label={t('flag.global')} checked={options.global} onChange={(value) => setOption('global', value)} />
              <Flag label={t('flag.ignoreCase')} checked={options.ignoreCase} onChange={(value) => setOption('ignoreCase', value)} />
              <Flag label={t('flag.multiline')} checked={options.multiline} onChange={(value) => setOption('multiline', value)} />
              <Flag label={t('flag.dotAll')} checked={options.dotAll} onChange={(value) => setOption('dotAll', value)} />
              {engine === 'javascript' && <Flag label="u · Unicode" checked={options.unicode} onChange={(value) => setOption('unicode', value)} />}
            </div>
          </div>
          <ResizableColumns id="regex-test" className="regex-grid" initialPrimary={710} defaultSizes={[710, 290]} minPrimary={320} minSecondary={220} overlayDivider>
            <section className="regex-source">
              <header>
                <span>{t('pane.source')} <small>{t('pane.characters', { count: source.length })}</small></span>
                <button className="toolbar-button" type="button" onClick={(event) => {
                  event.currentTarget.focus({ preventScroll: true })
                  setReplaceOpen(true)
                }}><Replace size={14} />{t('action.replace')}</button>
              </header>
              <DiffCodeEditor
                ref={editorRef}
                ariaLabel={t('aria.source')}
                className="regex-source-editor"
                lineWrapping
                decorations={decorations}
                readOnly={false}
                value={source}
                onChange={setSource}
              />
            </section>
            <section className="regex-results">
              <header className="regex-results__header">
                <div role="status" className={error ? 'regex-results__status regex-results__status--error' : 'regex-results__status'}>
                  {error ? <TriangleAlert size={13} /> : hasRun && !busy ? <CheckCircle2 size={13} /> : null}
                  <span>{error || (busy ? t('match.working') : hasRun ? t('result.matches', { count: matches.length }) : t('result.waiting'))}</span>
                </div>
                <div className="regex-navigation">
                  <button className="toolbar-button regex-icon" type="button" aria-label={t('match.previous')}
                    title={t('match.previous')} disabled={!matches.length}
                    onClick={() => focusMatch(selected < 0 ? matches.length - 1 : selected - 1)}><ChevronUp size={14} /></button>
                  <button className="toolbar-button regex-icon" type="button" aria-label={t('match.next')}
                    title={t('match.next')} disabled={!matches.length} onClick={() => focusMatch(selected + 1)}><ChevronDown size={14} /></button>
                </div>
              </header>
              {limited && <p className="regex-results__limit" role="status">{t('match.limited')}</p>}
              <div className="regex-match-list" ref={matchListRef}>
                {hasRun && !error && !busy && matches.length === 0 && <p className="regex-empty">{t('result.empty')}</p>}
                {!hasRun && !busy && <p className="regex-empty">{t('result.instructions')}</p>}
                {matches.map((match, index) => (
                  <button type="button" aria-pressed={selected === index} key={[match.index, match.end, index].join(':')} onClick={() => focusMatch(index)}>
                    <span>#{index + 1} · {match.index}–{match.end}</span>
                    <strong>{match.value || '∅'}</strong>
                    {match.groups.length > 0 && (
                      <span className="regex-groups">
                        {match.groups.map((group, groupIndex) => (
                          <code key={groupIndex}>{'$'}{groupIndex + 1} {group || '∅'}</code>
                        ))}
                        {Object.entries(match.namedGroups).map(([name, group]) => (
                          <code key={name}>{'$<'}{name}{'>'} {group || '∅'}</code>
                        ))}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </section>
          </ResizableColumns>
        </section>
      ) : (
        <section className="regex-common">
          <label className="regex-common__search">
            <Search size={14} />
            <input
              value={patternFilter}
              aria-label={t('search.placeholder')}
              placeholder={t('search.placeholder')}
              onChange={(event) => setPatternFilter(event.target.value)}
            />
          </label>
          <div className="regex-common__grid">
            {filteredPatterns.map((item) => (
              <button type="button" key={item.id} onClick={() => {
                setPattern(item.pattern)
                setTab('test')
              }}>
                <strong>{t(`common.${item.id}`)}</strong>
                <code>{item.pattern}</code>
              </button>
            ))}
          </div>
        </section>
      )}

      <ManagedFavoritesDialog open={favoritesOpen} kind="regex" currentValue={pattern} onClose={() => setFavoritesOpen(false)} onApply={(nextPattern) => {
        setPattern(nextPattern)
        setTab('test')
      }} />
      {historyOpen && <FuncHistoryDialog funcType="regex" onClose={() => setHistoryOpen(false)} onApply={(record) => {
        restoreTest(record.inputText, record.outputText, parseOperationMetadata({ metadataJson: record.extraData ?? '{}' }))
        setHistoryOpen(false)
      }} />}
      {replaceOpen && <ToolDialog title={t('action.replace')} closeLabel={t('action.close')} onClose={() => setReplaceOpen(false)} footer={
        <button className="primary-button" type="button" disabled={busy || !matches.length || replacementPreview === undefined} onClick={() => {
          if (replacementPreview === undefined) return
          setSource(replacementPreview)
          setReplaceOpen(false)
        }}>{t('action.applyReplace')}</button>
      }>
        <div className="regex-replace">
          <label htmlFor="regex-replacement">{t('field.replace')}</label>
          <input id="regex-replacement" value={replacement} spellCheck={false} data-dialog-initial-focus
            onChange={(event) => setReplacement(event.target.value)} />
          <p>{t('field.preview')}</p>
          {busy || error || replacementPreview === undefined
            ? <p className="regex-empty" role="status">{error || t(busy ? 'match.working' : limited ? 'match.limited' : 'replace.limit')}</p>
            : <pre aria-label={t('field.preview')}>{replacementPreview}</pre>}
        </div>
      </ToolDialog>}
      {(actionError || reportError) && <p className="tool-surface-report-error" role="alert">{actionError || t('report.error', { error: reportError })}</p>}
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
