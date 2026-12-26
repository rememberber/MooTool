import { PaneLayoutButton } from '../../shared/components/PaneLayoutButton'
import { ArrowDownAZ, ArrowDownZA, ArrowLeftRight, ChevronDown, ChevronUp, Copy, History, Play, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { useWorkspaceData } from '../settings/useWorkspaceData'
import { DiffCodeEditor, type DiffEditorDecoration, type DiffEditorHandle, type DiffEditorScroll } from '../../shared/DiffCodeEditor'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { errorMessage } from '../../shared/errors'
import { useToast } from '../../shared/ToastProvider'
import { FuncHistoryDialog } from '../history/FuncHistoryDialog'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import { useOperationHistory } from '../history/useOperationHistory'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { prepareDiffInput, type DiffSortDirection } from './diffInput'
import {
  compareText,
  type DiffResult,
  type DiffSegment,
  type UnifiedDiffView,
  type UnifiedSpanType
} from './diffSegments'
import { describeTextDiffSession } from './textDiffSession'
import { textDiffMessages } from './textDiffMessages'
import { runTextDiff, type TextDiffInput } from './textDiffTask'

type DiffMode = 'side' | 'unified'
type HighlightMode = 'both' | 'characters' | 'lines'
type PasteSort = DiffSortDirection | 'off'
type StatusState =
  | { kind: 'ready' | 'enterText' | 'complete' | 'cleared' | 'swapped' | 'copied' | 'noCopy' | 'cancelled' }
  | { kind: 'navigation'; current: number; total: number }

const textDiffDraftKey = 'mootool:text-diff:draft'
const emptyResult = compareText('', '', false)

export function TextDiffSurface({ active = true }: { active?: boolean }) {
  const localDataApi = useWorkspaceData()
  const { t } = useLocalizedMessages(textDiffMessages)
  const toast = useToast()
  const recordOperation = useOperationHistory('text-diff')
  const [initialDraft] = useState(readTextDiffDraft)
  const [input, setInput] = useState<TextDiffInput>(() => ({
    left: initialDraft.left, right: initialDraft.right, ignoreWhitespace: false
  }))
  const latestInput = useRef(input)
  const { left, right, ignoreWhitespace } = input
  const [stacked, setStacked] = useState(false)
  const [mode, setMode] = useState<DiffMode>('side')
  const [highlightMode, setHighlightMode] = useState<HighlightMode>('both')
  const [formatJsonOnPaste, setFormatJsonOnPaste] = useState(initialDraft.formatJsonOnPaste)
  const [pasteSort, setPasteSort] = useState<PasteSort>(initialDraft.pasteSort)
  const [completed, setCompleted] = useState<{ input: TextDiffInput; result: DiffResult }>()
  const [status, setStatus] = useState<StatusState>({ kind: 'ready' })
  const [historyOpen, setHistoryOpen] = useState(false)
  const [calculating, setCalculating] = useState(false)
  const leftEditorRef = useRef<DiffEditorHandle>(null)
  const rightEditorRef = useRef<DiffEditorHandle>(null)
  const syncingScroll = useRef(false)
  const navigationIndex = useRef(-1)
  const timerRef = useRef<number | undefined>(undefined)
  const controllerRef = useRef<AbortController | null>(null)
  const highlightModeRef = useRef(highlightMode)
  highlightModeRef.current = highlightMode
  const result = completed?.input === input ? completed.result : emptyResult
  const visibleSegments = useMemo(
    () => highlightMode === 'characters' ? result.segments.filter((segment) => !segment.wholeLine) : result.segments,
    [highlightMode, result.segments]
  )
  const leftDecorations = useMemo(
    () => createSideDecorations(result.leftText, visibleSegments, 'left', highlightMode),
    [highlightMode, result.leftText, visibleSegments]
  )
  const rightDecorations = useMemo(
    () => createSideDecorations(result.rightText, visibleSegments, 'right', highlightMode),
    [highlightMode, result.rightText, visibleSegments]
  )
  const unifiedDecorations = useMemo(
    () => createUnifiedDecorations(result.unifiedView, highlightMode),
    [highlightMode, result.unifiedView]
  )
  const session = useMemo(() => describeTextDiffSession({
    left,
    right,
    ignoreWhitespace,
    added: result.added,
    removed: result.removed,
    changed: result.changed
  }), [ignoreWhitespace, left, result.added, result.changed, result.removed, right])
  const { reportError } = useToolSessionReport('text-diff', session.digest, t('summary.line', {
    added: String(result.added),
    removed: String(result.removed),
    changed: String(result.changed)
  }))

  const stopComparison = useCallback(() => {
    window.clearTimeout(timerRef.current)
    controllerRef.current?.abort()
    controllerRef.current = null
  }, [])

  const compareNow = useCallback(async (saveHistory: boolean) => {
    stopComparison()
    const request = latestInput.current
    if (!request.left && !request.right) {
      setStatus({ kind: 'enterText' })
      setCalculating(false)
      return
    }

    const controller = new AbortController()
    controllerRef.current = controller
    const metadata = { ignoreWhitespace: request.ignoreWhitespace, highlightMode: highlightModeRef.current }
    setCalculating(true)
    try {
      // CodeMirror normalizes CRLF in the editor. Preserve the original text in history and drafts.
      const next = await runTextDiff({
        left: request.left.replace(/\r\n?/g, '\n'),
        right: request.right.replace(/\r\n?/g, '\n'),
        ignoreWhitespace: request.ignoreWhitespace
      }, controller.signal)
      if (controller.signal.aborted || latestInput.current !== request) return
      setCompleted({ input: request, result: next })
      navigationIndex.current = -1
      setStatus({ kind: 'complete' })
      if (!saveHistory || (!request.left.trim() && !request.right.trim())) return
      const summary = t('summary.line', { added: next.added, removed: next.removed, changed: next.changed })
      recordOperation(t('action.compare'), summary, 'success', { inputText: request.left, outputText: request.right, metadata })
      void localDataApi.saveFuncHistory({
        funcType: 'textDiff', summary, inputText: request.left, outputText: request.right, extraData: JSON.stringify(metadata)
      }).catch(() => undefined)
    } catch (error) {
      if (!controller.signal.aborted) {
        toast({ tone: 'error', message: t('error.processing', { message: errorMessage(error) }) })
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
        setCalculating(false)
      }
    }
  }, [recordOperation, stopComparison, t, toast])

  useEffect(() => {
    setCalculating(false)
    if (active) timerRef.current = window.setTimeout(() => { void compareNow(false) }, 160)
    return stopComparison
  }, [active, compareNow, input, stopComparison])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(textDiffDraftKey, JSON.stringify({ left, right, formatJsonOnPaste, pasteSort }))
      } catch {
        // Draft persistence is best effort when storage is unavailable.
      }
    }, 250)
    return () => window.clearTimeout(timer)
  }, [left, right, formatJsonOnPaste, pasteSort])

  function changeInput(changes: Partial<TextDiffInput>): void {
    const current = latestInput.current
    const next = { ...current, ...changes }
    if (next.left === current.left && next.right === current.right && next.ignoreWhitespace === current.ignoreWhitespace) return
    stopComparison()
    latestInput.current = next
    setInput(next)
    setCompleted(undefined)
    navigationIndex.current = -1
    setStatus({ kind: next.left || next.right ? 'ready' : 'enterText' })
  }

  function restoreRecord(left: string, right: string, metadataText: string): void {
    const metadata = parseOperationMetadata({ metadataJson: metadataText })
    const changes: Partial<TextDiffInput> = { left, right }
    if (typeof metadata.ignoreWhitespace === 'boolean') changes.ignoreWhitespace = metadata.ignoreWhitespace
    changeInput(changes)
    if (metadata.highlightMode === 'both' || metadata.highlightMode === 'characters' || metadata.highlightMode === 'lines') {
      setHighlightMode(metadata.highlightMode)
      navigationIndex.current = -1
    }
  }

  useOperationRestore('text-diff', (entry) => restoreRecord(entry.inputText, entry.outputText, entry.metadataJson))

  function syncEditorScroll(scroll: DiffEditorScroll, target: DiffEditorHandle | null): void {
    if (!target || syncingScroll.current) return
    syncingScroll.current = true
    target.syncScroll(scroll.scrollTop, scroll.scrollLeft)
    window.requestAnimationFrame(() => { syncingScroll.current = false })
  }

  function clear(): void {
    changeInput({ left: '', right: '' })
    setStatus({ kind: 'cleared' })
  }

  function swap(): void {
    changeInput({ left: right, right: left })
    setStatus({ kind: 'swapped' })
  }

  function cancel(): void {
    stopComparison()
    setCalculating(false)
    setStatus({ kind: 'cancelled' })
  }

  async function copyDiff(): Promise<void> {
    if (!result.unified) {
      setStatus({ kind: 'noCopy' })
      return
    }
    try {
      await clipboardApi.writeText(result.unified)
      if (latestInput.current !== input) return
      toast({ tone: 'success', message: t('action.copied') })
      setStatus({ kind: 'copied' })
    } catch {
      if (latestInput.current === input) toast({ tone: 'error', message: t('error.clipboard') })
    }
  }

  function navigateDifference(step: number): void {
    if (visibleSegments.length === 0) return
    const current = navigationIndex.current < 0 && step < 0 ? 0 : navigationIndex.current
    const nextNavigation = (current + step + visibleSegments.length) % visibleSegments.length
    const segment = visibleSegments[nextNavigation]
    navigationIndex.current = nextNavigation
    window.requestAnimationFrame(() => {
      if (latestInput.current !== input || navigationIndex.current !== nextNavigation) return
      focusSegment(leftEditorRef.current, result.leftText, segment.leftStart, segment.leftEnd)
      focusSegment(rightEditorRef.current, result.rightText, segment.rightStart, segment.rightEnd)
    })
    setStatus({ kind: 'navigation', current: nextNavigation + 1, total: visibleSegments.length })
  }

  function sortInput(side: 'left' | 'right', direction: DiffSortDirection): void {
    changeInput({ [side]: prepareDiffInput(latestInput.current[side], direction, false) })
  }

  const preparePaste = formatJsonOnPaste || pasteSort !== 'off'
    ? (value: string) => prepareDiffInput(value, pasteSort === 'off' ? null : pasteSort, formatJsonOnPaste)
    : undefined
  const statusLabel = calculating ? t('status.processing') : statusText(status, highlightMode, visibleSegments.length, t)
  const sortAscending = t('action.sortAscending')
  const sortDescending = t('action.sortDescending')
  function editorPane(side: 'left' | 'right') {
    const isLeft = side === 'left'
    const label = t(isLeft ? 'pane.original' : 'pane.right')
    const value = input[side]
    return (
      <div className="diff-editor-pane">
        <div className="diff-editor-pane__header" role="group" aria-label={label}>
          <span>{label}</span>
          <button className="icon-ghost" type="button" disabled={!value} aria-label={sortAscending} title={sortAscending}
            onClick={() => sortInput(side, 'ascending')}><ArrowDownAZ size={15} /></button>
          <button className="icon-ghost" type="button" disabled={!value} aria-label={sortDescending} title={sortDescending}
            onClick={() => sortInput(side, 'descending')}><ArrowDownZA size={15} /></button>
        </div>
        <DiffCodeEditor
          ref={isLeft ? leftEditorRef : rightEditorRef}
          ariaLabel={label}
          className="text-code-editor diff-editor"
          decorations={isLeft ? leftDecorations : rightDecorations}
          readOnly={false}
          value={value}
          onChange={(value) => changeInput({ [side]: value })}
          onScroll={(scroll) => syncEditorScroll(scroll, isLeft ? rightEditorRef.current : leftEditorRef.current)}
          preparePaste={preparePaste}
        />
      </div>
    )
  }

  const editors = (
    <ResizableColumns id="text-diff" stacked={stacked} className="diff-editor-grid" defaultSizes={[1, 1]} minPaneWidths={[240, 240]}>
      {editorPane('left')}
      {editorPane('right')}
    </ResizableColumns>
  )

  return (
    <main className="text-diff-workbench">
      <h1 className="visually-hidden">{t('title')}</h1>
      <div className="local-tool-shell diff-workspace">
        <div className="diff-toolbar">
          <div className="diff-toolbar__commands">
            <button className="primary-execution-button" type="button" onClick={() => void compareNow(true)}><Play size={14} />{t('action.compare')}</button>
            {calculating && <button type="button" onClick={cancel}>{t('action.cancel')}</button>}
            <button type="button" onClick={clear}><Trash2 size={14} />{t('action.clearShort')}</button>
            <button type="button" onClick={swap}><ArrowLeftRight size={14} />{t('action.swap')}</button>
            <button type="button" onClick={() => void copyDiff()}><Copy size={14} />{t('action.copy')}</button>
          </div>
          <div className="diff-toolbar__navigation">
            <button type="button" disabled={visibleSegments.length === 0} onClick={() => navigateDifference(-1)}>
              <ChevronUp size={14} />{t('action.previousDifference')}
            </button>
            <button type="button" disabled={visibleSegments.length === 0} onClick={() => navigateDifference(1)}>
              <ChevronDown size={14} />{t('action.nextDifference')}
            </button>
          </div>
          <div className="diff-toolbar__options">
            <label>
              <input type="checkbox" checked={ignoreWhitespace} onChange={(event) => changeInput({ ignoreWhitespace: event.target.checked })} />
              {t('option.whitespaceDiff')}
            </label>
            <select aria-label={t('highlight.mode')} value={highlightMode} onChange={(event) => {
              setHighlightMode(event.target.value as HighlightMode)
              navigationIndex.current = -1
              setStatus(left || right ? { kind: 'complete' } : { kind: 'enterText' })
            }}>
              <option value="both">{t('highlight.both')}</option>
              <option value="characters">{t('highlight.characters')}</option>
              <option value="lines">{t('highlight.lines')}</option>
            </select>
            <select aria-label={t('display.mode')} value={mode} onChange={(event) => setMode(event.target.value as DiffMode)}>
              <option value="side">{t('display.side')}</option>
              <option value="unified">{t('display.unified')}</option>
            </select>
            <PaneLayoutButton stacked={stacked} onChange={setStacked} iconOnly />
            <label>
              <input type="checkbox" checked={formatJsonOnPaste} onChange={(event) => setFormatJsonOnPaste(event.target.checked)} />
              {t('option.formatJsonOnPaste')}
            </label>
            <select aria-label={t('option.pasteSort')} value={pasteSort} onChange={(event) => setPasteSort(event.target.value as PasteSort)}>
              <option value="off">{t('option.pasteSortOff')}</option>
              <option value="ascending">{t('option.pasteSortAscending')}</option>
              <option value="descending">{t('option.pasteSortDescending')}</option>
            </select>
          </div>
          <div className="diff-toolbar__tail">
            <span className="diff-toolbar__drag-zone" data-tauri-drag-region aria-hidden="true" />
            <span className="diff-status" aria-live="polite" title={statusLabel}>{statusLabel}</span>
            <button type="button" onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true })
              setHistoryOpen(true)
            }}><History size={14} />{t('action.history')}</button>
          </div>
        </div>
        <div className={mode === 'unified' ? 'diff-content diff-content--unified' : 'diff-content'}>
          {editors}
          {mode === 'unified' && (
            <div className="diff-unified-pane">
              <span>{t('unified.panel')}</span>
              <DiffCodeEditor
                ariaLabel={t('unified.panel')}
                className="text-code-editor unified-diff"
                decorations={unifiedDecorations}
                readOnly
                value={result.unified}
              />
            </div>
          )}
        </div>
      </div>
      {active && reportError && <p className="tool-surface-report-error" role="alert">{t('report.error', { error: reportError })}</p>}
      <FuncHistoryDialog open={active && historyOpen}
        funcType="textDiff"
        onClose={() => setHistoryOpen(false)}
        onApply={(record) => restoreRecord(record.inputText, record.outputText, record.extraData ?? '')}
      />
    </main>
  )
}

function createSideDecorations(
  text: string,
  segments: DiffSegment[],
  side: 'left' | 'right',
  highlightMode: HighlightMode
): DiffEditorDecoration[] {
  const decorations: DiffEditorDecoration[] = []
  for (const segment of segments) {
    const from = side === 'left' ? segment.leftStart : segment.rightStart
    const to = side === 'left' ? segment.leftEnd : segment.rightEnd
    if (from < 0 || to < 0) continue
    const name = segment.type === 'insert' ? 'added' : segment.type === 'delete' ? 'removed' : 'changed'
    if (highlightMode !== 'characters' && to > from) {
      decorations.push({ type: 'line', from: lineStartAt(text, from), className: `cm-diff-line-${name}` })
    }
    if (highlightMode !== 'lines' && to > from) {
      decorations.push({ type: 'mark', from, to, className: `cm-diff-character-${name}` })
    }
  }
  return decorations
}

function createUnifiedDecorations(unifiedView: UnifiedDiffView, highlightMode: HighlightMode): DiffEditorDecoration[] {
  const decorations: DiffEditorDecoration[] = unifiedView.lineSpans.map((span) => ({
    type: 'line',
    from: lineStartAt(unifiedView.text, span.start),
    className: unifiedLineClass(span.type)
  }))
  if (highlightMode !== 'lines') {
    decorations.push(...unifiedView.characterSpans.map((span) => ({
      type: 'mark' as const,
      from: span.start,
      to: span.end,
      className: unifiedCharacterClass(span.type)
    })))
  }
  return decorations
}

function unifiedLineClass(type: UnifiedSpanType): string {
  if (type === 'add-line') return 'cm-diff-line-added'
  if (type === 'delete-line') return 'cm-diff-line-removed'
  if (type === 'hunk-line') return 'cm-diff-line-changed'
  return 'cm-diff-line-header'
}

function unifiedCharacterClass(type: UnifiedSpanType): string {
  if (type === 'add-character') return 'cm-diff-character-added'
  if (type === 'delete-character') return 'cm-diff-character-removed'
  return 'cm-diff-character-changed'
}

function focusSegment(editor: DiffEditorHandle | null, text: string, start: number, end: number): void {
  if (!editor || start < 0 || end < 0) return
  const middle = Math.floor((start + end) / 2)
  const lineStart = lineStartAt(text, middle)
  editor.selectRange(lineStart, lineStart)
}

function lineStartAt(text: string, offset: number): number {
  const position = Math.max(0, Math.min(offset, text.length))
  if (position === 0) return 0
  return text.lastIndexOf('\n', position - 1) + 1
}

function statusText(
  status: StatusState,
  highlightMode: HighlightMode,
  differenceCount: number,
  t: (key: 'status.navigation' | 'status.characterComplete' | 'status.complete' | 'status.ready' | 'status.enterText' | 'status.cleared' | 'status.swapped' | 'status.copied' | 'status.noCopy' | 'status.cancelled', values?: Record<string, string | number>) => string
): string {
  if (status.kind === 'navigation') return t('status.navigation', { current: String(status.current), total: String(status.total) })
  if (status.kind === 'complete') {
    return highlightMode === 'characters'
      ? t('status.characterComplete', { count: String(differenceCount) })
      : t('status.complete', { count: String(differenceCount) })
  }
  const statusKeys = {
    ready: 'status.ready',
    enterText: 'status.enterText',
    cleared: 'status.cleared',
    swapped: 'status.swapped',
    copied: 'status.copied',
    noCopy: 'status.noCopy',
    cancelled: 'status.cancelled'
  } as const
  return t(statusKeys[status.kind])
}

function readTextDiffDraft(): { left: string; right: string; formatJsonOnPaste: boolean; pasteSort: PasteSort } {
  const fallback = {
    left: 'MooTool\nquiet desktop tools\nold line\n',
    right: 'MooTool\nquiet desktop toolkit\nnew line\n',
    formatJsonOnPaste: true,
    pasteSort: 'off' as const
  }
  try {
    const value = JSON.parse(window.localStorage.getItem(textDiffDraftKey) ?? '') as unknown
    if (!value || typeof value !== 'object') return fallback
    const draft = value as Record<string, unknown>
    return {
      left: typeof draft.left === 'string' ? draft.left : fallback.left,
      right: typeof draft.right === 'string' ? draft.right : fallback.right,
      formatJsonOnPaste: typeof draft.formatJsonOnPaste === 'boolean' ? draft.formatJsonOnPaste : fallback.formatJsonOnPaste,
      pasteSort: draft.pasteSort === 'ascending' || draft.pasteSort === 'descending' ? draft.pasteSort : fallback.pasteSort
    }
  } catch {
    return fallback
  }
}
