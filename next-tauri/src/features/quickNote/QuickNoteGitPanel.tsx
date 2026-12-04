import { PaneLayoutButton } from '../../shared/components/PaneLayoutButton'
import { CloudDownload, CloudUpload, GitBranch, GitCommitHorizontal, RefreshCw, Undo2 } from 'lucide-react'
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { quickNoteGitApi } from '../../platform/api/quickNoteGitApi'
import type { QuickNoteGitAction, QuickNoteGitCommit, QuickNoteGitDiffFile, QuickNoteGitDiffResult, QuickNoteGitStatus } from '../../platform/contracts/quickNoteGit'
import { DiffCodeEditor, type DiffEditorHandle, type DiffEditorScroll } from '../../shared/DiffCodeEditor'
import { ToolDialog } from '../../shared/ToolDialog'
import { toProductError } from '../../shared/errors'
import { useSettings } from '../settings/SettingsProvider'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { gitDiffDecorations, gitDiffLanguage } from './gitDiffDecorations'
import { quickNoteMessages } from './quickNoteMessages'

type GitConfirmation = { action: 'abort-merge' } | { action: 'discard'; path: string }
const changesWorkingTree = new Set<QuickNoteGitAction>(['pull', 'discard', 'abort-merge', 'resolve-conflict', 'continue-operation'])

export function QuickNoteGitPanel({ onClose, prepareWorkspace, onWorkingTreeChange }: {
  onClose(): void
  prepareWorkspace(): Promise<boolean>
  onWorkingTreeChange(): Promise<void>
}) {
  const { t } = useLocalizedMessages(quickNoteMessages)
  const { settings } = useSettings()
  const [status, setStatus] = useState<QuickNoteGitStatus | null>(null)
  const [history, setHistory] = useState<QuickNoteGitCommit[]>([])
  const [tab, setTab] = useState<'changes' | 'history'>('changes')
  const [selected, setSelected] = useState('')
  const [diff, setDiff] = useState<QuickNoteGitDiffResult>({ files: [] })
  const [remote, setRemote] = useState('')
  const [message, setMessage] = useState(() => t('git.defaultMessage'))
  const [busy, setBusy] = useState(true)
  const [runningAction, setRunningAction] = useState(false)
  const [notice, setNotice] = useState<{ text: string; failed: boolean }>()
  const [confirmation, setConfirmation] = useState<GitConfirmation>()

  async function load(): Promise<void> {
    const [nextStatus, nextHistory] = await Promise.all([quickNoteGitApi.status(), quickNoteGitApi.history()])
    setStatus(nextStatus)
    setHistory(nextHistory)
    setRemote(nextStatus.remote || settings.vault.gitRemote)
  }

  async function refresh(): Promise<void> {
    setBusy(true)
    try {
      const prepared = await prepareWorkspace()
      await load()
      setNotice(prepared ? undefined : { text: t('git.saveBlocked'), failed: true })
    } catch (cause) {
      reportError(cause)
    } finally {
      setBusy(false)
    }
  }

  const loadOnOpen = useEffectEvent(refresh)
  useEffect(() => { void loadOnOpen() }, [])

  function reportError(cause: unknown): void {
    setNotice({ text: toProductError(cause).message, failed: true })
  }

  function close(): void {
    if (!runningAction) onClose()
  }

  function clearDiff(): void {
    setSelected('')
    setDiff({ files: [] })
  }

  async function run(action: QuickNoteGitAction, extra: { message?: string; remote?: string; path?: string; strategy?: 'ours' | 'theirs' } = {}): Promise<void> {
    if (busy) return
    setBusy(true)
    setRunningAction(true)
    setNotice(undefined)
    try {
      const refreshNotes = changesWorkingTree.has(action)
      if ((refreshNotes || action === 'init' || action === 'commit') && !await prepareWorkspace()) {
        setNotice({ text: t('git.saveBlocked'), failed: true })
        return
      }
      const result = await quickNoteGitApi.action({ action, ...extra })
      if (refreshNotes) {
        clearDiff()
        await onWorkingTreeChange()
      } else if (result.success && action === 'commit') clearDiff()
      await load()
      setNotice({ text: result.message, failed: !result.success })
    } catch (cause) {
      reportError(cause)
    } finally {
      setBusy(false)
      setRunningAction(false)
    }
  }

  async function showDiff(path: string): Promise<void> {
    setSelected(path)
    setBusy(true)
    try { setDiff(await quickNoteGitApi.diff({ path })) } catch (cause) { reportError(cause); setDiff({ files: [] }) } finally { setBusy(false) }
  }

  async function showCommit(commit: QuickNoteGitCommit): Promise<void> {
    setSelected(commit.hash)
    setBusy(true)
    try { setDiff(await quickNoteGitApi.diff({ commit: commit.hash })) } catch (cause) { reportError(cause); setDiff({ files: [] }) } finally { setBusy(false) }
  }

  const selectedChange = status?.changes.find((change) => change.path === selected)
  const confirmationTitle = confirmation?.action === 'discard' ? t('git.discard') : t('git.abortMerge')
  return (
    <ToolDialog title={t('git.title')} closeLabel={t('git.close')} onClose={close} width={960} footer={
      <button className="tool-dialog-command" type="button" disabled={runningAction} onClick={close}>{t('git.close')}</button>
    }>
      <section className="quick-note-git quick-note-git--modal" aria-busy={busy}>
        <header className="quick-note-git__status">
          <div>
            <GitBranch size={15} />
            <strong>{status?.repository ? t('git.branch', { branch: status.branch }) : t('git.noRepo')}</strong>
            {status?.repository && <span>{t('git.sync', { ahead: String(status.ahead), behind: String(status.behind) })}</span>}
          </div>
          <div>
            <button className="tool-dialog-command" type="button" disabled={busy} onClick={() => void refresh()}><RefreshCw size={13} />{t('git.refresh')}</button>
            {!status?.repository && <button type="button" disabled={busy || status?.available === false} onClick={() => void run('init')}><GitBranch size={13} />{t('git.init')}</button>}
            {status?.repository && <button type="button" disabled={busy || !status.remote} onClick={() => void run('fetch')}><CloudDownload size={13} />{t('git.fetch')}</button>}
            {status?.repository && <button type="button" disabled={busy || !status.remote || status.merging} onClick={() => void run('pull')}>{t('git.pull')}</button>}
            {status?.repository && <button type="button" disabled={busy || !status.remote || status.merging} onClick={() => void run('push')}><CloudUpload size={13} />{t('git.push')}</button>}
            {status?.repository && (status.merging || status.conflicts > 0) && <button type="button" disabled={busy} onClick={(event) => {
              event.currentTarget.focus()
              setConfirmation({ action: 'abort-merge' })
            }}>{t('git.abortMerge')}</button>}
            {status?.repository && status.merging && status.conflicts === 0 && <button type="button" disabled={busy} onClick={() => void run('continue-operation')}>{t('git.continueOperation')}</button>}
          </div>
        </header>
        {notice && <p className="quick-note-git__notice" role={notice.failed ? 'alert' : 'status'}>{notice.text}</p>}
        {status?.available === false ? <div className="quick-note-git__empty">{t('git.unavailable')}</div> : (
          <>
            <div className="quick-note-git__remote">
              <label htmlFor="quick-note-git-remote">{t('git.remote')}</label>
              <input id="quick-note-git-remote" value={remote} placeholder={t('git.remotePlaceholder')} onChange={(event) => setRemote(event.target.value)} />
              <button type="button" disabled={busy || !status?.repository} onClick={() => void run('configure-remote', { remote })}>{remote.trim() ? t('git.saveRemote') : t('git.removeRemote')}</button>
            </div>
            <div className="quick-note-git__workspace">
              <div>
                <div className="quick-note-git__tabs" role="tablist">
                  <button className={tab === 'changes' ? 'utility-segment utility-segment--active' : 'utility-segment'} type="button" role="tab" aria-selected={tab === 'changes'} disabled={busy} onClick={() => { setTab('changes'); clearDiff() }}>{t('git.changes', { count: status?.changes.length ?? 0 })}</button>
                  <button className={tab === 'history' ? 'utility-segment utility-segment--active' : 'utility-segment'} type="button" role="tab" aria-selected={tab === 'history'} disabled={busy} onClick={() => { setTab('history'); clearDiff() }}>{t('git.history')}</button>
                </div>
                <div className="quick-note-git__list">
                  {tab === 'changes' ? (
                    status?.changes.length ? status.changes.map((change) => (
                      <button className={selected === change.path ? 'quick-note-git__item quick-note-git__item--selected' : 'quick-note-git__item'} type="button" disabled={busy} key={`${change.status}-${change.path}`} onClick={() => void showDiff(change.path)}>
                        <code>{change.status}</code><span>{change.path}</span>{change.conflict && <em>{t('git.conflict')}</em>}
                      </button>
                    )) : <div className="quick-note-git__empty">{t('git.emptyChanges')}</div>
                  ) : (
                    history.length ? history.map((commit) => (
                      <button className={selected === commit.hash ? 'quick-note-git__item quick-note-git__item--selected' : 'quick-note-git__item'} type="button" disabled={busy} key={commit.hash} onClick={() => void showCommit(commit)}>
                        <code>{commit.shortHash}</code><span><strong>{commit.message}</strong><small>{commit.author} · {new Date(commit.date).toLocaleString()}</small></span>
                      </button>
                    )) : <div className="quick-note-git__empty">{t('git.emptyHistory')}</div>
                  )}
                </div>
                {status?.repository && tab === 'changes' && selectedChange && (
                  <div className="quick-note-git__change-actions">
                    <button type="button" disabled={busy} onClick={(event) => {
                      event.currentTarget.focus()
                      setConfirmation({ action: 'discard', path: selectedChange.path })
                    }}><Undo2 size={13} />{t('git.discard')}</button>
                    {selectedChange.conflict && <>
                      <button type="button" disabled={busy} onClick={() => void run('resolve-conflict', { path: selectedChange.path, strategy: 'ours' })}>{t('git.useOurs')}</button>
                      <button type="button" disabled={busy} onClick={() => void run('resolve-conflict', { path: selectedChange.path, strategy: 'theirs' })}>{t('git.useTheirs')}</button>
                    </>}
                  </div>
                )}
                {status?.repository && tab === 'changes' && (
                  <div className="quick-note-git__commit">
                    <input aria-label={t('git.commitMessage')} value={message} onChange={(event) => setMessage(event.target.value)} />
                    <button type="button" disabled={busy || status.merging || status.conflicts > 0 || !status.changes.length || !message.trim()} onClick={() => void run('commit', { message })}><GitCommitHorizontal size={13} />{t('git.commit')}</button>
                  </div>
                )}
              </div>
              <GitDiffView
                files={diff.files}
                selectedPath={selected}
                onSelectPath={setSelected}
                labels={{
                  title: t('git.diff'),
                  before: t('git.diffBefore'),
                  after: t('git.diffAfter'),
                  empty: t('git.noDiff'),
                  binary: t('git.diffBinary'),
                  tooLarge: t('git.diffTooLarge'),
                  file: t('git.diffFile')
                }}
              />
            </div>
          </>
        )}
      </section>
      {confirmation && <ToolDialog width={420} title={confirmationTitle} closeLabel={t('git.close')}
        onClose={() => setConfirmation(undefined)} footer={
          <>
            <button className="tool-dialog-command" type="button" data-dialog-initial-focus onClick={() => setConfirmation(undefined)}>
              {t('note.createCancel')}
            </button>
            <button className="tool-dialog-command tool-dialog-command--danger" type="button" onClick={() => {
              setConfirmation(undefined)
              void (confirmation.action === 'discard' ? run('discard', { path: confirmation.path }) : run('abort-merge'))
            }}>{confirmationTitle}</button>
          </>
        }>
        <p className="tool-dialog-message">{confirmation.action === 'discard'
          ? t('git.confirmDiscard', { path: confirmation.path }) : t('git.confirmAbort')}</p>
      </ToolDialog>}
    </ToolDialog>
  )
}

export function GitDiffView({ files, selectedPath, onSelectPath, labels }: {
  files: QuickNoteGitDiffFile[]
  selectedPath: string
  onSelectPath(path: string): void
  labels: { title: string; before: string; after: string; empty: string; binary: string; tooLarge: string; file: string }
}) {
  const [stacked, setStacked] = useState(false)
  const file = files.find((item) => item.path === selectedPath) ?? files[0]
  const decorations = useMemo(
    () => file?.preview === 'text' ? gitDiffDecorations(file.before, file.after) : { left: [], right: [] },
    [file]
  )
  const language = useMemo(() => gitDiffLanguage(file?.path ?? ''), [file?.path])
  const leftEditorRef = useRef<DiffEditorHandle>(null)
  const rightEditorRef = useRef<DiffEditorHandle>(null)
  const syncingScroll = useRef(false)

  function syncEditorScroll(scroll: DiffEditorScroll, target: DiffEditorHandle | null): void {
    if (!target || syncingScroll.current) return
    syncingScroll.current = true
    target.syncScroll(scroll.scrollTop, scroll.scrollLeft)
    window.requestAnimationFrame(() => { syncingScroll.current = false })
  }

  return (
    <section className="quick-note-git-diff">
      <header>
        <h3>{labels.title}</h3>
        {files.length > 1 ? (
          <select aria-label={labels.file} value={file?.path ?? ''} onChange={(event) => onSelectPath(event.target.value)}>
            {files.map((item) => <option key={`${item.status}-${item.originalPath ?? ''}-${item.path}`} value={item.path}>{diffFileLabel(item)}</option>)}
          </select>
        ) : file ? <code title={diffFileLabel(file)}>{diffFileLabel(file)}</code> : null}
        {file?.preview === 'text' && <PaneLayoutButton stacked={stacked} onChange={setStacked} iconOnly />}
      </header>
      {!file ? <div className="quick-note-git__empty">{labels.empty}</div> : file.preview !== 'text' ? (
        <div className="quick-note-git__empty">{file.preview === 'binary' ? labels.binary : labels.tooLarge}</div>
      ) : (
        <div className="quick-note-git-diff__columns" data-pane-layout={stacked ? 'stacked' : undefined}>
          <div className="quick-note-git-diff__pane">
            <span>{labels.before}</span>
            <DiffCodeEditor
              ref={leftEditorRef}
              ariaLabel={labels.before}
              decorations={decorations.left}
              extensions={language}
              languageKey={file.path}
              value={file.before}
              onScroll={(scroll) => syncEditorScroll(scroll, rightEditorRef.current)}
            />
          </div>
          <div className="quick-note-git-diff__pane">
            <span>{labels.after}</span>
            <DiffCodeEditor
              ref={rightEditorRef}
              ariaLabel={labels.after}
              decorations={decorations.right}
              extensions={language}
              languageKey={file.path}
              value={file.after}
              onScroll={(scroll) => syncEditorScroll(scroll, leftEditorRef.current)}
            />
          </div>
        </div>
      )}
    </section>
  )
}

function diffFileLabel(file: QuickNoteGitDiffFile): string {
  const path = file.originalPath ? `${file.originalPath} → ${file.path}` : file.path
  return `${file.status.trim() || 'M'}  ${path}`
}
