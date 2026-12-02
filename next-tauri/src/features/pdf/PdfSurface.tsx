import { CircleHelp, FilePlus2, GripVertical, Merge, Play, Split, Trash2 } from 'lucide-react'
import { PDFDocument } from 'pdf-lib'
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { pdfFilesApi } from '../../platform/api/pdfFilesApi'
import type { PdfExportSession } from '../../platform/contracts/pdfFiles'
import { useDesktopDialog } from '../../shared/DesktopDialogProvider'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { useOperationHistory } from '../history/useOperationHistory'
import { PdfPageRangeError, parsePageSelection, selectSplitPages, splitOutputName, type PdfSplitRule } from './pageRanges'
import { pdfMessages } from './pdfMessages'
import './pdfWorkspace.css'

type Tab = 'split' | 'merge'
type TaskStatus = 'ready' | 'running' | 'done' | 'error' | 'cancelled'
interface PdfTask {
  id: string
  name: string
  sizeBytes: number
  pageCount: number
  bytes: Uint8Array
  selected: boolean
  pageRange: string
  status: TaskStatus
}
interface SplitTask extends PdfTask { rule: PdfSplitRule; customRule: string }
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
  const input = useRef<HTMLInputElement>(null)
  const activeJob = useRef<AbortController | null>(null)
  const splitTab = useRef<HTMLButtonElement>(null)
  const mergeTab = useRef<HTMLButtonElement>(null)
  const [tab, setTab] = useState<Tab>('split')
  const [splitTasks, setSplitTasks] = useState<SplitTask[]>([])
  const [mergeTasks, setMergeTasks] = useState<PdfTask[]>([])
  const [helpOpen, setHelpOpen] = useState(false)
  const [progress, setProgress] = useState<Progress>()
  const [cancelling, setCancelling] = useState(false)
  const [summary, setSummary] = useState<Summary>()
  const [outputs, setOutputs] = useState<string[]>([])
  const busy = progress !== undefined
  const currentTasks = tab === 'split' ? splitTasks : mergeTasks
  const { reportError } = useToolSessionReport('pdf',
    JSON.stringify({ tab, split: splitTasks.map(taskDigest), merge: mergeTasks.map(taskDigest), busy }),
    t('session.summary', { mode: t(`session.${tab}`), count: currentTasks.length, busy: busy ? t('session.busy') : '' })
  )
  const recordOperation = useOperationHistory('pdf')

  useEffect(() => () => activeJob.current?.abort(), [])

  function startJob(initial: Progress): AbortSignal {
    const job = new AbortController()
    activeJob.current = job
    setProgress(initial)
    setSummary(undefined)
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
      : cause instanceof Error ? cause.message : String(cause)
    setSummary({ kind: 'error', text })
    return text
  }

  async function addFiles(files: File[]) {
    if (!files.length || activeJob.current) return
    const known = new Set(currentTasks.map((task) => JSON.stringify([task.name, task.sizeBytes])))
    const additions: File[] = []
    for (const file of files) {
      if (currentTasks.length + additions.length === 20) break
      const key = JSON.stringify([file.name, file.size])
      if (known.has(key)) continue
      known.add(key)
      additions.push(file)
    }
    if (!additions.length) return

    const total = additions.length
    const signal = startJob({ phase: 'reading', completed: 0, total })
    try {
      if ([...currentTasks.map((task) => task.sizeBytes), ...additions.map((file) => file.size)]
        .reduce((sum, size) => sum + size, 0) > 500 * 1024 * 1024) {
        throw new Error(t('error.queueLimit'))
      }
      const inspected: PdfTask[] = []
      for (const [index, file] of additions.entries()) {
        await yieldToUi()
        signal.throwIfAborted()
        inspected.push(await inspectFile(file, t, signal))
        setProgress({ phase: 'reading', completed: index + 1, total })
      }
      signal.throwIfAborted()
      if (tab === 'split') setSplitTasks((current) => [...current, ...inspected.map((task): SplitTask => ({ ...task, rule: 'odd', customRule: '' }))])
      else setMergeTasks((current) => [...current, ...inspected])
    } catch (cause) {
      if (signal.aborted) setSummary({ kind: 'cancelled', text: t('status.cancelled') })
      else fail(cause)
    } finally {
      finishJob()
    }
  }

  async function exportSelected() {
    if (activeJob.current) return
    const selected = currentTasks.filter((task) => task.selected)
    if (selected.length < (tab === 'split' ? 1 : 2)) {
      setSummary({ kind: 'error', text: t(tab === 'split' ? 'error.selectSplit' : 'error.selectMerge') })
      return
    }
    const signal = startJob({ phase: tab === 'split' ? 'confirming' : 'choosing' })
    let session: PdfExportSession | null = null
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
      setProgress({ phase: 'choosing' })
      const names = tab === 'split'
        ? selected.map((task) => splitOutputName(task.name))
        : ['merge.pdf']
      session = await pdfFilesApi.begin(names)
      signal.throwIfAborted()
      if (!session) {
        setSummary({ kind: 'cancelled', text: t('status.cancelled') })
        return
      }
      setOutputs([])
      setStatus('running')

      const total = selected.length
      let output = await PDFDocument.create()
      let pageCount = 0
      setProgress({ phase: 'processing', completed: 0, total })
      for (const [index, task] of selected.entries()) {
        await yieldToUi()
        signal.throwIfAborted()
        const source = await PDFDocument.load(task.bytes)
        const pages = isSplitTask(task)
          ? selectSplitPages(task.pageRange, task.rule, task.customRule, task.pageCount)
          : parsePageSelection(task.pageRange, task.pageCount)
        await appendPages(output, source, pages, signal)
        pageCount += pages.length
        if (tab === 'split') {
          await session.write(index, await output.save(), () => signal.throwIfAborted())
          if (index + 1 < total) output = await PDFDocument.create()
        }
        setProgress({ phase: 'processing', completed: index + 1, total })
      }
      if (tab === 'merge') await session.write(0, await output.save(), () => signal.throwIfAborted())
      signal.throwIfAborted()
      setProgress({ phase: 'saving', completed: 0, total: names.length })
      await yieldToUi()
      signal.throwIfAborted()
      setOutputs(await session.finish())
      setStatus('done')
      setSummary({ kind: 'done', text: t(`notice.${tab}Done`, { pages: pageCount }) })
      recordOperation(operation, t('operation.summary', { count: selected.length, pages: pageCount }), 'success')
    } catch (cause) {
      await session?.cancel().catch(() => undefined)
      if (signal.aborted) {
        if (session) setStatus('cancelled')
        setSummary({ kind: 'cancelled', text: t('status.cancelled') })
        recordOperation(operation, t('operation.cancelled'), 'info')
      } else {
        setStatus('error')
        recordOperation(operation, fail(cause), 'error')
      }
    } finally {
      finishJob()
    }
  }

  function cancel() {
    activeJob.current?.abort()
    setCancelling(true)
  }

  return (
    <main className="utility-workbench pdf-workbench">
      <h1 className="visually-hidden">{t('title')}</h1>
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
        <button className="pdf-help-button toolbar-button" type="button" aria-label={t('action.help')} onClick={() => setHelpOpen(true)}><CircleHelp size={16} /></button>
      </div>
      <div className="pdf-toolbar">
        <input ref={input} hidden multiple type="file" accept="application/pdf,.pdf" onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ''
          void addFiles(files)
        }} />
        <button className="secondary-button" type="button" disabled={busy || currentTasks.length >= 20} onClick={() => input.current?.click()}>
          <FilePlus2 size={14} />{t(tab === 'split' ? 'action.addSplit' : 'action.addMerge')}
        </button>
        <button className="primary-command" type="button" disabled={busy} onClick={() => void exportSelected()}>
          {tab === 'split' ? <Split size={14} /> : <Merge size={14} />}
          {t(busy ? 'action.processing' : tab === 'split' ? 'action.startSplit' : 'action.startMerge')}
        </button>
      </div>
      {progress && 'completed' in progress && (
        <div className="pdf-output-strip pdf-output-strip--progress" role="status">
          <span>{t(`phase.${progress.phase}`)}</span>
          <progress aria-label={t(`phase.${progress.phase}`)} value={progress.phase === 'saving' ? undefined : progress.completed} max={Math.max(1, progress.total)} />
          {progress.phase !== 'saving' && <span>{progress.completed}/{progress.total}</span>}
          <button className="secondary-button" type="button" disabled={cancelling || progress.phase === 'saving'} onClick={cancel}>
            {t(cancelling ? 'action.cancelling' : 'action.cancel')}
          </button>
        </div>
      )}
      <div className="pdf-table-wrap" id="pdf-task-panel" role="tabpanel" aria-labelledby={`pdf-tab-${tab}`} inert={busy}>
        {tab === 'split' ? <SplitTable tasks={splitTasks} setTasks={setSplitTasks} t={t} /> : <MergeTable tasks={mergeTasks} setTasks={setMergeTasks} t={t} />}
      </div>
      {summary && <p className={`pdf-operation-summary pdf-status--${summary.kind}`} role={summary.kind === 'error' ? 'alert' : 'status'}>{summary.text}</p>}
      <div className="pdf-output-strip pdf-output-strip--results">
        <span>{t('output.title')}</span>
        {!outputs.length && <em>—</em>}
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
                void clipboardApi.writeText(path).then(() => setSummary({ kind: 'done', text: t('output.copied') })).catch(fail)
              }}>{t('output.copy')}</button>
            </div>
          </div>
        ))}
      </div>
      {helpOpen && <PdfHelp tab={tab} t={t} onClose={() => setHelpOpen(false)} />}
      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
    </main>
  )
}

function PdfHelp({ tab, t, onClose }: { tab: Tab; t: Translate; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  const title = t(`help.${tab}.title`)
  const lines = tab === 'split' ? (['split.1', 'split.2', 'split.3', 'split.4'] as const) : (['merge.1', 'merge.2', 'merge.3'] as const)
  return (
    <dialog className="shared-dialog pdf-help" ref={dialog} role="dialog" aria-label={title} onClose={onClose}>
      <h2>{title}</h2>
      {lines.map((line) => <p key={line}>{t(`help.${line}`)}</p>)}
      <footer>
        <button className="secondary-button" type="button" onClick={() => dialog.current?.close()}>{t('action.close')}</button>
      </footer>
    </dialog>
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
            <td><input aria-label={`${task.name} ${t('table.pageRange')}`} value={task.pageRange} onChange={(event) => updateTask(setTasks, task.id, { pageRange: event.target.value, status: 'ready' })} /></td>
            <td>
              <select aria-label={`${task.name} ${t('table.rule')}`} value={task.rule} onChange={(event) => updateTask(setTasks, task.id, { rule: event.target.value as PdfSplitRule, status: 'ready' })}>
                <option value="odd">{t('rule.odd')}</option><option value="even">{t('rule.even')}</option><option value="custom">{t('rule.custom')}</option>
              </select>
            </td>
            <td><input aria-label={`${task.name} ${t('table.customRange')}`} disabled={task.rule !== 'custom'} value={task.customRule} placeholder="1-5;8;10" onChange={(event) => updateTask(setTasks, task.id, { customRule: event.target.value, status: 'ready' })} /></td>
            <td><Status status={task.status} t={t} /></td>
            <td><button className="toolbar-button" type="button" aria-label={`${t('action.remove')} ${task.name}`} onClick={() => setTasks((items) => items.filter((item) => item.id !== task.id))}><Trash2 size={14} /></button></td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function MergeTable({ tasks, setTasks, t }: { tasks: PdfTask[]; setTasks: Dispatch<SetStateAction<PdfTask[]>>; t: Translate }) {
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
                <GripVertical size={13} />
                <button className="toolbar-button" aria-label={`${t('action.moveUp')} ${task.name}`} disabled={index === 0} type="button" onClick={() => move(index, -1)}>↑</button>
                <button className="toolbar-button" aria-label={`${t('action.moveDown')} ${task.name}`} disabled={index === tasks.length - 1} type="button" onClick={() => move(index, 1)}>↓</button>
              </span>
            </FileCell>
            <td><input aria-label={`${task.name} ${t('table.mergeRange')}`} value={task.pageRange} onChange={(event) => updateTask(setTasks, task.id, { pageRange: event.target.value, status: 'ready' })} /></td>
            <td><Status status={task.status} t={t} /></td>
            <td><button className="toolbar-button" type="button" aria-label={`${t('action.remove')} ${task.name}`} onClick={() => setTasks((items) => items.filter((item) => item.id !== task.id))}><Trash2 size={14} /></button></td>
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
        <div><strong title={task.name}>{task.name}</strong><small>{t('pages', { count: task.pageCount })} · {formatBytes(task.sizeBytes)}</small></div>
        {children}
      </div>
    </td>
  )
}

function Status({ status, t }: { status: TaskStatus; t: Translate }) {
  return <span className={`pdf-status pdf-status--${status}`}>{status === 'running' && <Play size={12} />}{t(`status.${status}`)}</span>
}

async function inspectFile(file: File, t: Translate, signal: AbortSignal): Promise<PdfTask> {
  if (!file.name.toLowerCase().endsWith('.pdf')) throw new Error(t('error.pdfOnly', { file: file.name }))
  if (file.size === 0 || file.size > 200 * 1024 * 1024) throw new Error(t('error.fileLimit', { file: file.name }))
  const bytes = new Uint8Array(await file.arrayBuffer())
  signal.throwIfAborted()
  const document = await PDFDocument.load(bytes)
  const pageCount = document.getPageCount()
  return {
    id: crypto.randomUUID(), name: file.name, sizeBytes: file.size, pageCount, bytes,
    selected: true, pageRange: `1-${pageCount}`, status: 'ready'
  }
}

async function appendPages(output: PDFDocument, source: PDFDocument, pages: number[], signal: AbortSignal) {
  for (let index = 0; index < pages.length; index += 10) {
    signal.throwIfAborted()
    const copied = await output.copyPages(source, pages.slice(index, index + 10).map((page) => page - 1))
    for (const page of copied) output.addPage(page)
    await yieldToUi()
  }
}

function updateTask<T extends PdfTask>(setter: Dispatch<SetStateAction<T[]>>, id: string, patch: Partial<T>) {
  setter((items) => items.map((item) => item.id === id ? { ...item, ...patch } : item))
}

function isSplitTask(task: PdfTask): task is SplitTask {
  return 'rule' in task
}

function taskDigest(task: PdfTask) {
  return [task.name, task.sizeBytes, task.pageCount, task.status]
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0))
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`
}
