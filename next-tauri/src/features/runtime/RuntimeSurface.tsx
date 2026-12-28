import { Tooltip } from '../../shared/components/Tooltip'
import { CheckCircle2, CircleAlert, Eraser, FolderOpen, History, LoaderCircle, Play, Settings, SlidersHorizontal, Square, WandSparkles } from 'lucide-react'
import { useEffect, useEffectEvent, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { codeRuntimeApi } from '../../platform/api/codeRuntimeApi'
import { useWorkspaceData } from '../settings/useWorkspaceData'
import { settingsApi } from '../../platform/api/settingsApi'
import type { CodeRunResult, CodeRuntimeId, CodeRuntimeStatus } from '../../platform/contracts/codeRuntime'
import type { OperationHistory } from '../../platform/contracts/history'
import {
  normalizeRuntimeOption, runtimeArgumentsLimit, runtimeDirectoryLimit, runtimeDraftLimit,
  runtimePrefix, type RuntimeRunOption
} from '../../platform/contracts/settings'
import { CodeEditor } from '../../shared/CodeEditor'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { useToast } from '../../shared/ToastProvider'
import { ToolDialog } from '../../shared/ToolDialog'
import { PaneLayoutButton } from '../../shared/components/PaneLayoutButton'
import { errorMessage } from '../../shared/errors'
import { contentFingerprint } from '../../shared/fingerprint'
import { FuncHistoryDialog } from '../history/FuncHistoryDialog'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import { useOperationHistory } from '../history/useOperationHistory'
import { useSettings } from '../settings/SettingsProvider'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { runtimeMessages } from './runtimeMessages'
import { formatRuntimeSource, parseRuntimeArguments, RuntimeToolError, validateRuntimeInput } from './runtimeTools'
import './runtimeWorkspace.css'

const runtimeIds = ['java', 'groovy', 'python', 'node'] as const
const primaryTabs = ['java', 'python', 'node'] as const
const javaModes = ['java', 'groovy'] as const
type PrimaryTab = (typeof primaryTabs)[number]
type JavaMode = (typeof javaModes)[number]
const languages = { java: 'java', groovy: 'java', python: 'python', node: 'javascript' } as const
const outputSeparator = '\n\u0000stderr\u0000\n'
const samples: Record<CodeRuntimeId, string> = {
  java: `public class Main {
    public static void main(String[] args) {
        System.out.println("Hello from MooTool");
    }
}`,
  groovy: `def tools = ['Java', 'Python', 'Node.js']
tools.eachWithIndex { tool, index ->
    println "\${index + 1}. \${tool}"
}`,
  python: `tools = ["Java", "Python", "Node.js"]
for index, tool in enumerate(tools, start=1):
    print(f"{index}. {tool}")`,
  node: `const tools = ['Java', 'Python', 'Node.js']
tools.forEach((tool, index) => {
  console.log(\`\${index + 1}. \${tool}\`)
})`
}

export function RuntimeSurface({ active = true }: { active?: boolean }) {
  const { t } = useLocalizedMessages(runtimeMessages)
  const { ready } = useSettings()
  return ready ? <RuntimeWorkbench active={active} /> : <div className="tool-webview-placeholder">{t('host.loading')}</div>
}

type RuntimeEdit = Partial<RuntimeRunOption> & { code?: string }
type RuntimeEdits = Partial<Record<CodeRuntimeId, RuntimeEdit>>

function RuntimeWorkbench({ active }: { active: boolean }) {
  const localDataApi = useWorkspaceData()
  const { t } = useLocalizedMessages(runtimeMessages)
  const { settings, save, ready } = useSettings()
  const [primaryTab, setPrimaryTab] = useState<PrimaryTab>('java')
  const [javaMode, setJavaMode] = useState<JavaMode>('java')
  const [edits, setEdits] = useState<RuntimeEdits>({})
  // Empty and oversized drafts differ from the saved representation. Keep
  // them visible for this session, without resubmitting them on every save.
  const [localDrafts, setLocalDrafts] = useState<Partial<Record<CodeRuntimeId, string>>>({})
  const sourceVersion = useRef(0)
  const [stacked, setStacked] = useState(false)
  const [statuses, setStatuses] = useState<CodeRuntimeStatus[]>([])
  const [detecting, setDetecting] = useState(true)
  const [output, setOutput] = useState({ stdout: '', stderr: '' })
  const [running, setRunning] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [result, setResult] = useState<CodeRunResult>()
  const toast = useToast()
  const [dialog, setDialog] = useState<'history' | 'options'>()
  const [pendingRestore, setPendingRestore] = useState<OperationHistory>()
  const activeRun = useRef<string | undefined>(undefined)
  const detection = useRef(0)
  const { javaPath, groovyPath, pythonPath, nodePath } = settings.runtime
  const runtime = primaryTab === 'java' ? javaMode : primaryTab
  const stored = settings.runtime.drafts[runtime]
  const local = localDrafts[runtime]
  const code = edits[runtime]?.code ?? (local !== undefined && runtimePrefix(local, runtimeDraftLimit) === stored
    ? local : !stored || stored === legacySamples[runtime] ? samples[runtime] : stored)
  const option = {
    arguments: edits[runtime]?.arguments ?? settings.runtime.options[runtime].arguments,
    workingDirectory: edits[runtime]?.workingDirectory ?? settings.runtime.options[runtime].workingDirectory
  }
  const status = statuses.find((item) => item.id === runtime)
  const availableCount = statuses.filter((item) => item.available).length
  const unavailable = !detecting && status?.available === false
  const runningLabel = stopping ? t('notice.stopping') : t('output.running', { runtime: runtimeName(runtime) })
  const outputState = running
    ? { label: runningLabel, tone: 'idle' }
    : result?.truncated
      ? { label: t('notice.truncated'), tone: 'error' }
      : result?.timedOut
        ? { label: t('notice.timeout'), tone: 'error' }
        : result?.cancelled
          ? { label: t('notice.cancelled'), tone: 'error' }
          : result
            ? { label: t(result.exitCode === 0 ? 'output.success' : 'output.failed'), tone: result.exitCode === 0 ? 'success' : 'error' }
            : { label: t('output.ready'), tone: 'idle' }

  const oversized = code.length > runtimeDraftLimit
  useEffect(() => {
    if (oversized) toast({ tone: 'error', message: t('notice.draftLimit') })
  }, [oversized, runtime, t, toast])

  const session = useMemo(() => ({
    digest: JSON.stringify({ runtime, codeHash: contentFingerprint(code), running, exitCode: result?.exitCode }),
    summary: `${runtimeName(runtime)} · ${running ? t('session.running') : result
      ? t('session.exit', { code: result.exitCode ?? '-' })
      : t(status?.available ? 'session.available' : 'session.missing')}`
  }), [code, result, running, runtime, status, t])
  const { reportError } = useToolSessionReport('runtime', session.digest, session.summary)
  const recordOperation = useOperationHistory('runtime')

  useEffect(() => { sourceVersion.current += 1 }, [runtime, code])

  function patchRuntime(id: CodeRuntimeId, patch: RuntimeEdit) {
    if (patch.code !== undefined) {
      sourceVersion.current += 1
      const text = patch.code
      setLocalDrafts(current => ({ ...current, [id]: !text || text.length > runtimeDraftLimit ? text : undefined }))
    }
    setEdits(current => ({ ...current, [id]: { ...current[id], ...patch } }))
  }

  const previousEdits = useRef<typeof edits | undefined>(undefined)
  useEffect(() => {
    const changed = previousEdits.current !== edits
    previousEdits.current = edits
    if (!changed || !ready || settings.privacy.privateMode || !Object.keys(edits).length) return
    const timer = window.setTimeout(() => {
      // Merge only edited fields into the newest settings, including changes
      // from another window that arrived during the debounce interval.
      void save(current => {
        if (current.privacy.privateMode) return current
        const drafts = { ...current.runtime.drafts }
        const options = { ...current.runtime.options }
        for (const id of runtimeIds) {
          const patch = edits[id]
          if (!patch) continue
          const { code, ...fields } = patch
          if (code !== undefined) drafts[id] = runtimePrefix(code, runtimeDraftLimit)
          options[id] = { ...options[id], ...fields }
        }
        return { ...current, runtime: { ...current.runtime, drafts, options } }
      }).then(saved => {
        if (saved.privacy.privateMode) return
        // A second edit may have arrived before the first save completed.
        setEdits(current => {
          if (current === edits) return {}
          const pending = { ...current }
          for (const id of runtimeIds) {
            const saved = edits[id]
            if (!saved || !current[id]) continue
            const next = { ...current[id] }
            for (const key of ['code', 'arguments', 'workingDirectory'] as const) {
              if (next[key] === saved[key]) delete next[key]
            }
            if (Object.keys(next).length) pending[id] = next
            else delete pending[id]
          }
          return pending
        })
      }).catch((cause: unknown) => toast({ tone: 'error', message: errorMessage(cause, 'runtime.save') }))
    }, 500)
    return () => window.clearTimeout(timer)
  }, [edits, save, toast, ready, settings.privacy.privateMode])

  useOperationRestore('runtime', setPendingRestore)
  useEffect(() => {
    if (!pendingRestore || running) return
    setPendingRestore(undefined)
    const metadata = parseOperationMetadata(pendingRestore)
    const nextRuntime = runtimeIds.find((id) => id === metadata.runtime)
    if (!nextRuntime) return
    setPrimaryTab(nextRuntime === 'groovy' ? 'java' : nextRuntime)
    if (nextRuntime === 'java' || nextRuntime === 'groovy') setJavaMode(nextRuntime)
    patchRuntime(nextRuntime, { code: pendingRestore.inputText, ...normalizeRuntimeOption(metadata) })
    const separator = pendingRestore.outputText.indexOf(outputSeparator)
    setOutput(separator < 0 ? { stdout: pendingRestore.outputText, stderr: '' } : {
      stdout: pendingRestore.outputText.slice(0, separator), stderr: pendingRestore.outputText.slice(separator + outputSeparator.length)
    })
    setResult(undefined)
  }, [pendingRestore, running])

  useEffect(() => {
    setStatuses([])
    void detect()
    return () => { detection.current += 1 }
  }, [javaPath, groovyPath, pythonPath, nodePath])

  const runFromShortcut = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (dialog || event.isComposing || event.repeat || event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.key !== 'Enter') return
    if (document.querySelector('dialog[open], [role="dialog"], [role="menu"]')) return
    event.preventDefault()
    void run()
  })
  useEffect(() => {
    if (!active) return
    const listener = (event: globalThis.KeyboardEvent) => runFromShortcut(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [active])

  async function detect() {
    const request = ++detection.current
    setDetecting(true)
    try {
      const loaded = await codeRuntimeApi.detect()
      if (request === detection.current) setStatuses(loaded)
    } catch (cause) {
      if (request === detection.current) toast({ tone: 'error', message: errorMessage(cause, 'runtime.detect') })
    } finally {
      if (request === detection.current) setDetecting(false)
    }
  }

  async function run() {
    if (activeRun.current || detecting || dialog || !code.trim()) return
    if (unavailable) {
      toast({ tone: 'error', message: t('notice.configure', { runtime: runtimeName(runtime) }) })
      return
    }
    let args: string[]
    try {
      validateRuntimeInput(code, option.workingDirectory)
      args = parseRuntimeArguments(option.arguments)
    } catch (cause) {
      const message = cause instanceof RuntimeToolError ? t(`error.${cause.code}`) : errorMessage(cause, 'runtime.arguments')
      toast({ tone: 'error', message })
      return
    }

    const id = 'run-' + crypto.randomUUID()
    activeRun.current = id
    setRunning(true)
    clearOutput()
    try {
      const completed = await codeRuntimeApi.run({
        requestId: id, runtime, code, timeoutMs: settings.network.requestTimeoutMs,
        arguments: args, workingDirectory: option.workingDirectory
      }, ({ stream, text, requestId }) => {
        if (activeRun.current === id && (!requestId || requestId === id)) setOutput((current) => ({ ...current, [stream]: current[stream] + text }))
      })
      if (activeRun.current !== id) return
      setResult(completed)
      setOutput({ stdout: completed.stdout, stderr: completed.stderr })
      const succeeded = completed.exitCode === 0 && !completed.timedOut && !completed.cancelled && !completed.truncated
      recordOperation(t('operation.run'), `${runtimeName(runtime)} · exit ${completed.exitCode ?? '-'} · ${completed.durationMs} ms`, succeeded ? 'success' : 'error', {
        inputText: code,
        outputText: `${completed.stdout}${outputSeparator}${completed.stderr}`,
        metadata: { runtime, ...option, exitCode: completed.exitCode, durationMs: completed.durationMs }
      })
      void localDataApi.saveFuncHistory({
        funcType: `runtime-${runtime}`, summary: `${runtimeName(runtime)} · ${completed.exitCode ?? '-'}`,
        inputText: code, outputText: [completed.stdout, completed.stderr].filter(Boolean).join('\n'), extraData: JSON.stringify(option)
      }).catch((cause: unknown) => toast({ tone: 'error', message: errorMessage(cause, 'runtime.history') }))
    } catch (cause) {
      if (activeRun.current !== id) return
      const message = errorMessage(cause, 'runtime.run')
      toast({ tone: 'error', message })
      recordOperation(t('operation.run'), `${runtimeName(runtime)} · ${message}`, 'error', { inputText: code, metadata: { runtime, ...option } })
    } finally {
      if (activeRun.current === id) {
        activeRun.current = undefined
        setRunning(false)
        setStopping(false)
      }
    }
  }

  async function stop() {
    const request = activeRun.current
    if (!request || stopping) return
    setStopping(true)
    try {
      const cancelled = await codeRuntimeApi.cancel(request)
      if (!cancelled && activeRun.current === request) setStopping(false)
    } catch (cause) {
      if (activeRun.current !== request) return
      setStopping(false)
      toast({ tone: 'error', message: errorMessage(cause, 'runtime.stop') })
    }
  }

  function clearOutput() {
    setOutput({ stdout: '', stderr: '' })
    setResult(undefined)
  }

  function selectRuntime(next: CodeRuntimeId): void {
    if (next === runtime || activeRun.current) return
    setPrimaryTab(next === 'groovy' ? 'java' : next)
    if (next === 'groovy' || next === 'java') setJavaMode(next)
    clearOutput()
  }

  function selectPrimaryTab(next: PrimaryTab): void {
    selectRuntime(next === 'java' ? javaMode : next)
  }

  function changeTabWithKeyboard<T extends string>(event: KeyboardEvent<HTMLDivElement>, list: readonly T[], selected: T, change: (value: T) => void): void {
    if (running) return
    const index = list.indexOf(selected)
    const next = event.key === 'Home' ? list[0] : event.key === 'End' ? list.at(-1)
      : event.key === 'ArrowLeft' ? list[(index + list.length - 1) % list.length]
        : event.key === 'ArrowRight' ? list[(index + 1) % list.length] : undefined
    if (!next) return
    event.preventDefault()
    change(next)
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-runtime-tab="${next}"]`)?.focus()
  }

  async function formatSource() {
    if (activeRun.current || !code.trim()) return
    try {
      const version = sourceVersion.current
      const formatted = await formatRuntimeSource(code, runtime)
      if (version === sourceVersion.current) patchRuntime(runtime, { code: formatted })
    } catch (cause) {
      toast({ tone: 'error', message: errorMessage(cause, 'runtime.format') })
    }
  }

  async function chooseWorkingDirectory() {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog')
      const path = await open({ directory: true, multiple: false, defaultPath: option.workingDirectory || undefined, title: t('action.chooseDirectory') })
      if (typeof path !== 'string') return
      if (path.length > runtimeDirectoryLimit) {
        toast({ tone: 'error', message: t('error.directoryLimit') })
        return
      }
      patchRuntime(runtime, { workingDirectory: path })
    } catch (cause) {
      toast({ tone: 'error', message: errorMessage(cause, 'runtime.chooseDirectory') })
    }
  }

  function openDialog(event: MouseEvent<HTMLButtonElement>, next: 'options' | 'history') {
    event.currentTarget.focus({ preventScroll: true })
    setDialog(next)
  }

  return (
    <main className="runtime-workbench">
      <h1 className="visually-hidden">{t('title')}</h1>
      <header className="runtime-tabbar">
        <div className="runtime-tabs" role="tablist" aria-label={t('title')} onKeyDown={(event) => changeTabWithKeyboard(event, primaryTabs, primaryTab, selectPrimaryTab)}>
          {primaryTabs.map((tab) => <button key={tab} type="button" role="tab" data-runtime-tab={tab} disabled={running}
            aria-selected={primaryTab === tab} tabIndex={primaryTab === tab ? 0 : -1} onClick={() => selectPrimaryTab(tab)}>{tab === 'java' ? 'Java / Groovy' : runtimeName(tab)}</button>)}
        </div>
        <span className="runtime-drag-zone" data-tauri-drag-region aria-hidden="true" />
        <span className="runtime-detection status-pill" data-available={availableCount > 0} role="status">
          {detecting ? <LoaderCircle className="spin" size={14} /> : availableCount ? <CheckCircle2 size={14} /> : <CircleAlert size={14} />}
          {detecting ? t('notice.detecting') : t('notice.detected', { count: availableCount })}
        </span>
        <Tooltip content={t('action.detect')} side="bottom">
          <button className="runtime-detect-button" type="button" disabled={running || detecting}
            aria-label={t('action.detect')} onClick={() => void detect()}><Settings size={16} /></button>
        </Tooltip>
      </header>

      <div className="runtime-toolbar">
        {primaryTab === 'java' && <div className="utility-segments runtime-java-mode" role="tablist" aria-label={t('mode.java')}
          onKeyDown={(event) => changeTabWithKeyboard(event, javaModes, javaMode, selectRuntime)}>
          {javaModes.map((mode) => <button key={mode} className={`utility-segment segmented__item${javaMode === mode ? ' utility-segment--active segmented__item--active' : ''}`}
            type="button" role="tab" data-runtime-tab={mode} aria-selected={javaMode === mode} tabIndex={javaMode === mode ? 0 : -1}
            disabled={running} onClick={() => selectRuntime(mode)}>{runtimeName(mode)}</button>)}
        </div>}
        <button className="tool-dialog-command" type="button" disabled={running || !code.trim()} onClick={() => void formatSource()}><WandSparkles size={14} />{t('action.format')}</button>
        <button className="tool-dialog-command tool-dialog-command--primary primary-execution-button" type="button" disabled={running || detecting || unavailable || !code.trim()} onClick={() => void run()}><Play size={14} />{t('action.run')}</button>
        <button className="tool-dialog-command" type="button" disabled={!running || stopping} onClick={() => void stop()}><Square size={13} />{t('action.stop')}</button>
        <button className="tool-dialog-command" type="button" onClick={clearOutput}><Eraser size={14} />{t('action.clear')}</button>
        <button className="tool-dialog-command" type="button" disabled={running} onClick={(event) => openDialog(event, 'history')}><History size={14} />{t('action.history')}</button>
        <button className="tool-dialog-command" type="button" disabled={running} onClick={(event) => openDialog(event, 'options')}><SlidersHorizontal size={14} />{t('action.options')}</button>
        <PaneLayoutButton stacked={stacked} onChange={setStacked} iconOnly />
        <span className="runtime-toolbar-spacer" />
        <code className="runtime-command-path" title={status?.version}>{status?.available ? status.command : unavailable ? t('error.runtimeMissing', { runtime: runtimeName(runtime) }) : ''}</code>
      </div>

      {unavailable && <div className="runtime-missing-banner">
        <CircleAlert size={15} />
        <span>{t('notice.configure', { runtime: runtimeName(runtime) })}</span>
        <button className="tool-dialog-command" type="button" onClick={() => {
          void settingsApi.openWindow('runtime').catch((cause: unknown) => toast({ tone: 'error', message: errorMessage(cause, 'runtime.settings') }))
        }}>{t('action.openSettings')}</button>
      </div>}

      <ResizableColumns id="runtime-editor-output" stacked={stacked} legacyId="runtime-source" className="code-runtime-layout runtime-workspace" defaultSizes={[1, 1]} minPaneWidths={[300, 300]}>
        <section className="runtime-pane runtime-code-pane">
          <header>{t('pane.editor')}<span>{runtimeName(runtime)}</span></header>
          <div className="runtime-editor-wrap" onKeyDown={(event) => {
            if (!(event.metaKey || event.ctrlKey) || !event.shiftKey || event.key.toLowerCase() !== 'f') return
            event.preventDefault()
            void formatSource()
          }}>
            <CodeEditor key={runtime} ariaLabel={t('aria.source')} value={code} onChange={(value) => patchRuntime(runtime, { code: value })}
              language={languages[runtime]} className="runtime-code-editor text-code-editor" lineWrapping={false} />
          </div>
        </section>
        <section className="runtime-pane runtime-output-pane" aria-label={t('pane.output')}>
          <header>{t('pane.output')}<span data-tone={outputState.tone} className="runtime-output-state" role="status">{outputState.label}</span></header>
          <div className="runtime-output-scroll">
            {output.stdout && <pre className="runtime-stdout">{output.stdout}</pre>}
            {output.stderr && <pre className="runtime-stderr">{output.stderr}</pre>}
            {running && <div className="runtime-running"><LoaderCircle className="spin" size={14} />{runningLabel}</div>}
            {!running && !output.stdout && !output.stderr && <p className="runtime-output-empty">{t('output.ready')}</p>}
          </div>
          {result && <footer className="runtime-result-footer">
            <span title={result.command}>{t('output.command')}: <code>{result.command}</code></span>
            <span>{t('output.exit', { code: result.exitCode ?? '-' })}</span>
            <span>{t('output.duration', { duration: result.durationMs })}</span>
          </footer>}
        </section>
      </ResizableColumns>

      {active && reportError && <div className="tool-surface-report-error" role="alert">{t('report.error', { error: reportError })}</div>}
      <FuncHistoryDialog key={runtime} open={active && dialog === 'history'} funcType={`runtime-${runtime}`} onClose={() => setDialog(undefined)} onApply={(record) => {
        patchRuntime(runtime, { code: record.outputText || record.inputText })
      }} />
      {active && dialog === 'options' && <ToolDialog width={640} title={`${t('action.options')} · ${runtimeName(runtime)}`}
        closeLabel={t('action.close')} onClose={() => setDialog(undefined)} footer={
          <button className="tool-dialog-command tool-dialog-command--primary" type="button" onClick={() => setDialog(undefined)}>{t('action.close')}</button>
        }>
        <div className="runtime-options-form">
          <label><span>{t('field.arguments')}</span><input data-dialog-initial-focus maxLength={runtimeArgumentsLimit} value={option.arguments} placeholder={'--name "Moo Tool"'}
            onChange={(event) => patchRuntime(runtime, { arguments: event.target.value })} /></label>
          <div>
            <label><span>{t('field.workingDirectory')}</span><input maxLength={runtimeDirectoryLimit} value={option.workingDirectory} placeholder={t('placeholder.workingDirectory')}
              onChange={(event) => patchRuntime(runtime, { workingDirectory: event.target.value })} /></label>
            <button className="icon-button" type="button" disabled={!window.__TAURI_INTERNALS__} aria-label={t('action.chooseDirectory')}
              title={t('action.chooseDirectory')} onClick={() => void chooseWorkingDirectory()}><FolderOpen size={15} /></button>
          </div>
        </div>
      </ToolDialog>}
    </main>
  )
}

const legacySamples: Record<CodeRuntimeId, string> = {
  java: 'public class Main {\n  public static void main(String[] args) {\n    System.out.println("Hello from MooTool Tauri");\n  }\n}',
  groovy: `['Java', 'Python', 'Node.js'].eachWithIndex { item, i -> println "\${i + 1}. \${item}" }`,
  python: 'tools = ["Java", "Python", "Node.js"]\nfor index, tool in enumerate(tools, 1):\n    print(f"{index}. {tool}")',
  node: "const tools = ['Java', 'Python', 'Node.js']\ntools.forEach((tool, index) => console.log(\`\${index + 1}. \${tool}\`))"
}

function runtimeName(value: CodeRuntimeId): string {
  return { java: 'Java', groovy: 'Groovy', python: 'Python', node: 'Node.js' }[value]
}
