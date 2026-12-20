import { CircleHelp, FilePlus2, Merge, Play, Split, Trash2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { pdfFilesApi } from '../../platform/api/pdfFilesApi'
import type { NativePdfSource, PdfExportSession } from '../../platform/contracts/pdfFiles'
import { useDesktopDialog } from '../../shared/DesktopDialogProvider'
import { ToolDialog } from '../../shared/ToolDialog'
import { toProductError } from '../../shared/errors'
import { useToast } from '../../shared/ToastProvider'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { useOperationHistory } from '../history/useOperationHistory'
import { PdfPageRangeError, pdfPageRangeLimit, splitOutputName, type PdfSplitRule } from './pageRanges'
import { PdfProcessor } from './pdfProcessing'
import { pdfMessages } from './pdfMessages'
import './pdfWorkspace.css'

type Tab = 'split' | 'merge'
type TaskStatus = 'ready' | 'running' | 'done' | 'error' | 'cancelled'
type PdfSource = File | NativePdfSource
interface TaskFile {
  id: string
  name: string
  size: number
  pageCount: number
  source: PdfSource
  selected: boolean
  status: TaskStatus
}
interface SplitTask extends TaskFile { pageRange: string; rule: PdfSplitRule; customRule: string }
interface MergeTask extends TaskFile { pages: string }
type PdfTask = SplitTask | MergeTask
type Progress = { phase: 'confirming' | 'choosing' } | {
  phase: 'reading' | 'processing' | 'saving'
  completed: number
  total: number
}
type Summary = { kind: 'done' | 'cancelled' | 'error'; text: string }
type Translate = ReturnType<typeof useLocalizedMessages<typeof pdfMessages>>['t']

export function PdfSurface() {
  const { t } = useLocalizedMessages(pdfMessages)
  const dialog = useDesktopDialog()
  const showToast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const activeJob = useRef<AbortController | null>(null)
  const splitTab = useRef<HTMLButtonElement>(null)
  const mergeTab = useRef<HTMLButtonElement>(null)
  const outputStrip = useRef<HTMLDivElement>(null)
  const [tab, setTab] = useState<Tab>('split')
  const [splitTasks, setSplitTasks] = useState<SplitTask[]>([])
  const [mergeTasks, setMergeTasks] = useState<MergeTask[]>([])
  const [helpOpen, setHelpOpen] = useState(false)
  const [progress, setProgress] = useState<Progress>()
  const [cancelling, setCancelling] = useState(false)
  const [summary, setSummary] = useState<Summary>()
  const [outputs, setOutputs] = useState<string[]>([])
  const hasOutputs = outputs.length > 0
  const busy = progress !== undefined
  const exportButtonBusy = busy && progress.phase !== 'confirming'
  const currentTasks = tab === 'split' ? splitTasks : mergeTasks
  const { reportError } = useToolSessionReport('pdf',
    JSON.stringify({ tab, split: splitTasks.map(taskDigest), merge: mergeTasks.map(taskDigest), busy }),
    t('session.summary', { mode: t(`session.${tab}`), count: currentTasks.length, busy: busy ? t('session.busy') : '' })
  )
  const recordOperation = useOperationHistory('pdf')

  useEffect(() => () => activeJob.current?.abort(), [])

  useLayoutEffect(() => {
    const strip = outputStrip.current
    if (!hasOutputs || !strip) return
    const style = document.documentElement.style
    const updateInset = () => {
      const { height, top } = strip.getBoundingClientRect()
      const inset = height > 0 ? Math.max(0, window.innerHeight - top) : 0
      style.setProperty('--toast-bottom-inset', `${inset}px`)
    }
    const observer = new ResizeObserver(updateInset)
    updateInset()
    observer.observe(strip)
    window.addEventListener('resize', updateInset)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', updateInset)
      style.removeProperty('--toast-bottom-inset')
    }
  }, [hasOutputs])

  function startJob(initial: Progress): AbortSignal {
    const job = new AbortController()
    activeJob.current = job
    setProgress(initial)
    if (initial.phase !== 'confirming') setSummary(undefined)
    return job.signal
  }

  function finishJob() {
    activeJob.current = null
    setProgress(undefined)
    setCancelling(false)
  }

  function fail(cause: unknown) {
    const text = cause instanceof PdfPageRangeError
      ? t(`error.${cause.code}`, cause.values)
      : toProductError(cause).message
    showToast({ tone: 'error', message: t('notice.processingFailed', { message: text }) })
    return text
  }

  function failJob(cause: unknown) {
    setSummary({ kind: 'error', text: t('status.error') })
    return fail(cause)
  }

  async function addFiles(pickSources: () => Promise<PdfSource[]>) {
    if (activeJob.current) return
    const signal = startJob({ phase: 'choosing' })
    let processor: PdfProcessor | undefined
    try {
      const files = await pickSources()
      signal.throwIfAborted()
      const known = new Set(currentTasks.map((task) => sourceIdentity(task.source)))
      const additions: PdfSource[] = []
      for (const file of files) {
        if (currentTasks.length + additions.length >= 20) break
        const key = sourceIdentity(file)
        if (known.has(key)) continue
        known.add(key)
        additions.push(file)
      }
      const total = additions.length
      if (!total) return
      let queueBytes = currentTasks.reduce((sum, task) => sum + task.size, 0)
      if (queueBytes + additions.reduce((sum, file) => sum + file.size, 0) > 500 * 1024 * 1024) {
        throw new Error(t('error.queueLimit'))
      }
      setProgress({ phase: 'reading', completed: 0, total })
      processor = new PdfProcessor(signal)
      const inspected: TaskFile[] = []
      for (const [index, file] of additions.entries()) {
        signal.throwIfAborted()
        if (!file.name.toLowerCase().endsWith('.pdf')) throw new Error(t('error.pdfOnly', { file: file.name }))
        if (file.size === 0 || file.size > 200 * 1024 * 1024) throw new Error(t('error.fileLimit', { file: file.name }))
        const bytes = await readSource(file, signal)
        const size = bytes.byteLength
        queueBytes += size
        if (queueBytes > 500 * 1024 * 1024) throw new Error(t('error.queueLimit'))
        const pageCount = await processor.request({ kind: 'inspect', bytes })
        inspected.push({
          id: crypto.randomUUID(), name: file.name, size, pageCount, source: file,
          selected: true, status: 'ready'
        })
        setProgress({ phase: 'reading', completed: index + 1, total })
      }
      signal.throwIfAborted()
      if (tab === 'split') {
        const rows = inspected.map((file): SplitTask => ({
          ...file, pageRange: `1-${file.pageCount}`, rule: 'odd', customRule: ''
        }))
        setSplitTasks((current) => [...current, ...rows])
      } else {
        const rows = inspected.map((file) => ({ ...file, pages: `1-${file.pageCount}` }))
        setMergeTasks((current) => [...current, ...rows])
      }
    } catch (cause) {
      if (signal.aborted) setSummary({ kind: 'cancelled', text: t('status.cancelled') })
      else failJob(cause)
    } finally {
      processor?.close()
      finishJob()
    }
  }

  async function exportSelected() {
    if (activeJob.current) return
    const selected = currentTasks.filter((task) => task.selected)
    if (selected.length < (tab === 'split' ? 1 : 2)) {
      showToast({ tone: 'error', message: t(tab === 'split' ? 'error.selectSplit' : 'error.selectMerge') })
      return
    }
    const signal = startJob({ phase: tab === 'split' ? 'confirming' : 'choosing' })
    let session: PdfExportSession | null = null
    let processor: PdfProcessor | undefined
    const operation = t(`operation.${tab}`)
    const selectedIds = new Set(selected.map((task) => task.id))
    const updateStatus = <Task extends PdfTask,>(tasks: Task[], status: TaskStatus) => tasks.map((task) =>
      selectedIds.has(task.id) ? { ...task, status } : task)
    const setStatus = (status: TaskStatus) => {
      if (tab === 'split') setSplitTasks((tasks) => updateStatus(tasks, status))
      else setMergeTasks((tasks) => updateStatus(tasks, status))
    }
    try {
      if (tab === 'split' && !await dialog.confirm(t('action.confirmSplit'))) return
      signal.throwIfAborted()
      setSummary(undefined)
      setOutputs([])
      setStatus('running')
      setProgress({ phase: 'choosing' })
      const names = tab === 'split'
        ? selected.map((task) => splitOutputName(task.name))
        : ['merge.pdf']
      const splitSources = tab === 'split' && pdfFilesApi.chooseSources
        ? selected.flatMap(({ source }) => 'path' in source ? [source.path] : [])
        : undefined
      session = await pdfFilesApi.begin(names, splitSources)
      signal.throwIfAborted()
      if (!session) {
        setStatus('cancelled')
        setSummary({ kind: 'cancelled', text: t('status.cancelled') })
        return
      }
      const total = selected.length
      processor = new PdfProcessor(signal)
      let pageCount = 0
      setProgress({ phase: 'processing', completed: 0, total })
      for (const [index, task] of selected.entries()) {
        signal.throwIfAborted()
        pageCount += await processor.request({
          kind: 'append',
          bytes: await readSource(task.source, signal),
          selection: isSplitTask(task)
            ? { pageRange: task.pageRange, split: { rule: task.rule, customRule: task.customRule } }
            : { pageRange: task.pages }
        })
        if (tab === 'split') {
          const bytes = await processor.request({ kind: 'save' })
          await session.write(index, new Uint8Array(bytes), () => signal.throwIfAborted())
        }
        setProgress({ phase: 'processing', completed: index + 1, total })
      }
      if (tab === 'merge') {
        const bytes = await processor.request({ kind: 'save' })
        await session.write(0, new Uint8Array(bytes), () => signal.throwIfAborted())
      }
      signal.throwIfAborted()
      setProgress({ phase: 'saving', completed: 0, total: names.length })
      await yieldToUi()
      signal.throwIfAborted()
      const paths = await session.finish((progress) => {
        if (activeJob.current?.signal === signal) setProgress(progress)
      })
      setOutputs(paths)
      setStatus('done')
      const text = t(`notice.${tab}Done`, { pages: pageCount })
      setSummary({ kind: 'done', text })
      showToast({ tone: 'success', message: text })
      recordOperation(operation, t('operation.summary', { count: selected.length, pages: pageCount }), 'success')
    } catch (cause) {
      await session?.cancel().catch(() => undefined)
      if (signal.aborted) {
        setStatus('cancelled')
        setSummary({ kind: 'cancelled', text: t('status.cancelled') })
        recordOperation(operation, t('operation.cancelled'), 'info')
      } else {
        setStatus('error')
        recordOperation(operation, failJob(cause), 'error')
      }
    } finally {
      processor?.close()
      finishJob()
    }
  }

  function cancel() {
    activeJob.current?.abort()
    setCancelling(true)
  }

  return (
    <main className="utility-workbench pdf-workbench" aria-label={t('title')}>
      <h1 className="visually-hidden">{t('title')}</h1>
      <div className="pdf-workspace">
        <div className="pdf-tab-strip" data-tauri-drag-region>
          <div className="pdf-tabs" role="tablist" aria-label={t('title')} onKeyDown={(event) => {
            if (busy || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            const next = event.key === 'Home' || (event.key !== 'End' && tab === 'merge') ? 'split' : 'merge'
            setTab(next)
            const button = next === 'split' ? splitTab : mergeTab
            button.current?.focus()
          }}>
            {(['split', 'merge'] as const).map((mode) => (
              <button key={mode} id={`pdf-tab-${mode}`} ref={mode === 'split' ? splitTab : mergeTab} type="button" role="tab"
                aria-selected={tab === mode} aria-controls="pdf-task-panel" tabIndex={tab === mode ? 0 : -1} disabled={busy} onClick={() => setTab(mode)}>
                {t(`tab.${mode}`)}
              </button>
            ))}
          </div>
          <button className="pdf-help-button toolbar-button" type="button" aria-label={t('action.help')} onClick={event => { event.currentTarget.focus({ preventScroll: true }); setHelpOpen(true) }}><CircleHelp size={16} /></button>
        </div>
        <div className="pdf-toolbar">
          {!pdfFilesApi.chooseSources && <input ref={input} hidden multiple type="file" accept="application/pdf,.pdf" onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? [])
            event.currentTarget.value = ''
            if (files.length) void addFiles(async () => files)
          }} />}
          <button className="secondary-button" type="button" disabled={busy || currentTasks.length >= 20} onClick={() => {
            const chooseSources = pdfFilesApi.chooseSources
            if (chooseSources) void addFiles(chooseSources)
            else input.current?.click()
          }}>
            <FilePlus2 size={14} />{t(tab === 'split' ? 'action.addSplit' : 'action.addMerge')}
          </button>
          <button className="primary-command" type="button" disabled={exportButtonBusy} onClick={() => void exportSelected()}>
            {tab === 'split' ? <Split size={14} /> : <Merge size={14} />}
            {t(exportButtonBusy ? 'action.processing' : tab === 'split' ? 'action.startSplit' : 'action.startMerge')}
          </button>
        </div>
        {progress && progress.phase !== 'confirming' && (
          <div className="pdf-output-strip pdf-output-strip--progress" role="status">
            {'completed' in progress ? (
              <>
                <span>{t(`phase.${progress.phase}`)}</span>
                <progress aria-label={t(`phase.${progress.phase}`)} value={progress.completed} max={Math.max(1, progress.total)} />
                <span>{progress.completed}/{progress.total}</span>
              </>
            ) : <span>{t('action.processing')}</span>}
            <button className="secondary-button" type="button" disabled={cancelling || progress.phase === 'saving'} onClick={cancel}>
              {t(cancelling ? 'action.cancelling' : 'action.cancel')}
            </button>
          </div>
        )}
        <div className="pdf-table-wrap" id="pdf-task-panel" role="tabpanel" aria-labelledby={`pdf-tab-${tab}`} inert={busy}>
          {tab === 'split' ? <SplitTable tasks={splitTasks} setTasks={setSplitTasks} t={t} /> : <MergeTable tasks={mergeTasks} setTasks={setMergeTasks} t={t} />}
        </div>
        {summary && <p className={`pdf-operation-summary pdf-status--${summary.kind}`} role={summary.kind === 'error' ? 'alert' : 'status'}>{summary.text}</p>}
        <div className="pdf-output-strip pdf-output-strip--results" ref={outputStrip}>
          <span>{t('output.title')}</span>
          {!hasOutputs && <em>—</em>}
          {outputs.map((path, index) => (
            <div className="pdf-output-item" key={`${index}:${path}`}>
              <code title={path}>{path}</code>
              <div className="pdf-output-item__actions">
                {pdfFilesApi.actOnOutput && (['open', 'reveal'] as const).map((action) => (
                  <button className="secondary-button" type="button" disabled={busy} key={action} aria-label={`${t(`output.${action}`)} ${path}`} onClick={() => {
                    void pdfFilesApi.actOnOutput?.(path, action).catch(fail)
                  }}>{t(`output.${action}`)}</button>
                ))}
                <button className="secondary-button" type="button" disabled={busy} aria-label={`${t('output.copy')} ${path}`} onClick={() => {
                  void clipboardApi.writeText(path).then(() => showToast({ tone: 'success', message: t('output.copied') })).catch(fail)
                }}>{t('output.copy')}</button>
              </div>
            </div>
          ))}
        </div>
      </div>
      {helpOpen && <PdfHelp tab={tab} t={t} onClose={() => setHelpOpen(false)} />}
      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
    </main>
  )
}

function PdfHelp({ tab, t, onClose }: { tab: Tab; t: Translate; onClose: () => void }) {
  const title = t(`help.${tab}.title`)
  const lines = tab === 'split'
    ? (['split.1', 'split.2', 'split.3', pdfFilesApi.chooseSources ? 'split.nativeOutput' : 'split.4'] as const)
    : (['merge.1', 'merge.2', 'merge.3'] as const)
  return (
    <ToolDialog title={title} closeLabel={t('action.close')} width={620} onClose={onClose}>
      <div className="pdf-help">
        {lines.map((line) => <p className="tool-dialog-message" key={line}>{t(`help.${line}`)}</p>)}
      </div>
    </ToolDialog>
  )
}

function SplitTable({ tasks, setTasks, t }: { tasks: SplitTask[]; setTasks: Dispatch<SetStateAction<SplitTask[]>>; t: Translate }) {
  return (
    <table className="pdf-table">
      <thead><tr><th>#</th><th>{t('table.filename')}</th><th>{t('table.pageRange')}</th><th>{t('table.rule')}</th><th>{t('table.customRange')}</th><th>{t('table.status')}</th><th /></tr></thead>
      <tbody>
        {!tasks.length && <tr><td className="pdf-empty" colSpan={7}>{t('table.empty')}</td></tr>}
        {tasks.map((task) => (
          <tr key={task.id}>
            <td><input type="checkbox" aria-label={`${t('table.select')} ${task.name}`} checked={task.selected} onChange={(event) => updateTask(setTasks, task.id, { selected: event.target.checked })} /></td>
            <FileCell task={task} t={t} />
            <td><input aria-label={`${task.name} ${t('table.pageRange')}`} maxLength={pdfPageRangeLimit} value={task.pageRange} onChange={(event) => updateTask(setTasks, task.id, { pageRange: event.target.value })} /></td>
            <td>
              <select aria-label={`${task.name} ${t('table.rule')}`} value={task.rule} onChange={(event) => updateTask(setTasks, task.id, { rule: event.target.value as PdfSplitRule })}>
                <option value="odd">{t('rule.odd')}</option><option value="even">{t('rule.even')}</option><option value="custom">{t('rule.custom')}</option>
              </select>
            </td>
            <td><input aria-label={`${task.name} ${t('table.customRange')}`} disabled={task.rule !== 'custom'} maxLength={pdfPageRangeLimit} value={task.customRule} placeholder="1-5;8;10" onChange={(event) => updateTask(setTasks, task.id, { customRule: event.target.value })} /></td>
            <td><Status status={task.status} t={t} /></td>
            <td><button className="pdf-remove" type="button" aria-label={`${t('action.remove')} ${task.name}`} onClick={() => setTasks((items) => items.filter((item) => item.id !== task.id))}><Trash2 size={14} /></button></td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function MergeTable({ tasks, setTasks, t }: { tasks: MergeTask[]; setTasks: Dispatch<SetStateAction<MergeTask[]>>; t: Translate }) {
  function move(index: number, offset: number) {
    setTasks((items) => {
      const next = [...items]
      const target = index + offset
      ;[next[index], next[target]] = [next[target]!, next[index]!]
      return next
    })
  }

  return (
    <table className="pdf-table">
      <thead><tr><th>#</th><th>{t('table.filename')}</th><th>{t('table.mergeRange')}</th><th>{t('table.status')}</th><th /></tr></thead>
      <tbody>
        {!tasks.length && <tr><td className="pdf-empty" colSpan={5}>{t('table.empty')}</td></tr>}
        {tasks.map((task, index) => (
          <tr key={task.id}>
            <td><input type="checkbox" aria-label={`${t('table.select')} ${task.name}`} checked={task.selected} onChange={(event) => updateTask(setTasks, task.id, { selected: event.target.checked })} /></td>
            <FileCell task={task} t={t}>
              <span className="pdf-order">
                <button className="toolbar-button" aria-label={`${t('action.moveUp')} ${task.name}`} disabled={index === 0} type="button" onClick={() => move(index, -1)}>↑</button>
                <button className="toolbar-button" aria-label={`${t('action.moveDown')} ${task.name}`} disabled={index === tasks.length - 1} type="button" onClick={() => move(index, 1)}>↓</button>
              </span>
            </FileCell>
            <td><input aria-label={`${task.name} ${t('table.mergeRange')}`} maxLength={pdfPageRangeLimit} value={task.pages} onChange={(event) => updateTask(setTasks, task.id, { pages: event.target.value })} /></td>
            <td><Status status={task.status} t={t} /></td>
            <td><button className="pdf-remove" type="button" aria-label={`${t('action.remove')} ${task.name}`} onClick={() => setTasks((items) => items.filter((item) => item.id !== task.id))}><Trash2 size={14} /></button></td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function FileCell({ task, t, children }: { task: PdfTask; t: Translate; children?: React.ReactNode }) {
  return (
    <td>
      <div className="pdf-file-cell">
        <div><strong title={'path' in task.source ? task.source.path : task.name}>{task.name}</strong><small>{t('pages', { count: task.pageCount })} · {formatBytes(task.size)}</small></div>
        {children}
      </div>
    </td>
  )
}

function Status({ status, t }: { status: TaskStatus; t: Translate }) {
  return <span className={`pdf-status pdf-status--${status}`}>{status === 'running' && <Play size={12} />}{t(`status.${status}`)}</span>
}

function sourceIdentity(source: PdfSource): string {
  return 'path' in source ? source.path : JSON.stringify([source.name, source.size])
}

function readSource(source: PdfSource, signal: AbortSignal): Promise<ArrayBuffer> {
  if (!('path' in source)) return source.arrayBuffer()
  return pdfFilesApi.readSource!(source.path, signal)
}

function updateTask<T extends PdfTask>(setter: Dispatch<SetStateAction<T[]>>, id: string, patch: Partial<T>) {
  setter((items) => items.map((item) => item.id === id ? { ...item, ...patch } : item))
}

function isSplitTask(task: PdfTask): task is SplitTask {
  return 'rule' in task
}

function taskDigest(task: PdfTask) {
  return [task.name, task.size, task.pageCount, task.status, task.selected, isSplitTask(task) ? task.rule : null]
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0))
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}
