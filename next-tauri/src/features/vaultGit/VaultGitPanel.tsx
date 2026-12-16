import { CloudDownload, CloudUpload, GitBranch, GitCommitHorizontal, GitMerge, LoaderCircle, RefreshCw, ShieldCheck, Undo2 } from 'lucide-react'
import { useId, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import type { VaultGitHistoryEntry, VaultGitRepositoryStatus } from '../../platform/contracts/vault'
import { errorMessage } from '../../shared/errors'
import { GitDiffView } from './GitDiffView'
import type { useVaultGitPreview } from './useVaultGitPreview'
import { vaultGitMessages } from './vaultGitMessages'
import './vaultGit.css'

interface VaultGitPanelProps {
  status: VaultGitRepositoryStatus | null
  history: VaultGitHistoryEntry[]
  busy: boolean
  notice?: { text: string; failed: boolean }
  preview: ReturnType<typeof useVaultGitPreview>
  remote: string
  message: string
  onRemote(value: string): void
  onMessage(value: string): void
  onSaveRemote(): void
  onRefresh(): void
  onCancel?(): void
  onAction(action: 'init' | 'fetch' | 'pull' | 'push' | 'continueOperation'): void
  onAbort(): void
  onDiscard(path: string): void
  onResolve(path: string, strategy: 'ours' | 'theirs'): void
  onCommit(): void
}

export function VaultGitPanel({
  status, history, busy, notice, preview, remote, message, onRemote, onMessage,
  onSaveRemote, onRefresh, onCancel, onAction, onAbort, onDiscard, onResolve, onCommit
}: VaultGitPanelProps) {
  const { t, locale } = useLocalizedMessages(vaultGitMessages)
  const [tab, setTab] = useState<'changes' | 'history'>('changes')
  const remoteId = useId()
  const messageId = useId()
  const { selection } = preview
  const selectedChange = selection && 'path' in selection ? status?.changes.find(change => change.path === selection.path) : undefined
  const selectedCommit = selection && 'commit' in selection ? selection.commit : undefined
  const blocked = busy || preview.loading

  function selectTab(next: typeof tab) {
    setTab(next)
    preview.clear()
  }

  return (
    <section className="git-panel" aria-busy={blocked}>
      <header className="git-panel__status">
        <div>
          <GitBranch size={15} />
          <strong>{status?.repository ? t('branch', { branch: status.branch || 'HEAD' }) : t('noRepo')}</strong>
          {status?.repository && <span>{t('sync', { ahead: status.ahead, behind: status.behind })}</span>}
        </div>
        <div className="git-panel__actions">
          <button type="button" disabled={busy} onClick={onRefresh}><RefreshCw size={13} />{t('refresh')}</button>
          {!status?.repository && <button type="button" disabled={blocked || !status?.available} onClick={() => onAction('init')}><GitBranch size={13} />{t('init')}</button>}
          {status?.repository && <>
            <button type="button" disabled={blocked || !status.remote} onClick={() => onAction('fetch')}><CloudDownload size={13} />{t('fetch')}</button>
            <button type="button" disabled={blocked || !status.remote || status.merging} onClick={() => onAction('pull')}>{t('pull')}</button>
            <button type="button" disabled={blocked || !status.remote || status.merging} onClick={() => onAction('push')}><CloudUpload size={13} />{t('push')}</button>
            {(status.merging || status.conflicts > 0) && <button className="git-danger-button" type="button" disabled={blocked}
              onClick={event => { event.currentTarget.focus(); onAbort() }}><GitMerge size={13} />{t('abortMerge')}</button>}
            {status.merging && status.conflicts === 0 && <button type="button" disabled={blocked}
              onClick={() => onAction('continueOperation')}><GitMerge size={13} />{t('continueOperation')}</button>}
          </>}
          {onCancel && <button type="button" onClick={onCancel}><LoaderCircle className="spin" size={13} />{t('cancelAction')}</button>}
        </div>
      </header>
      {notice && <p className="git-panel__notice" role={notice.failed ? 'alert' : 'status'}>{notice.text}</p>}
      {status?.available === false ? <div className="git-panel__empty">{t('unavailable')}</div> : <>
        <div className="git-remote-row">
          <label htmlFor={remoteId}>{t('remote')}</label>
          <input id={remoteId} value={remote} disabled={busy} placeholder={t('remotePlaceholder')} onChange={event => onRemote(event.target.value)} />
          <button type="button" disabled={blocked || !status?.repository || (!remote.trim() && !status.remote)} onClick={onSaveRemote}>
            {remote.trim() ? t('saveRemote') : t('removeRemote')}
          </button>
        </div>
        <div className="git-workspace">
          <div className="git-browser">
            <div className="git-tabs" role="tablist">
              <button type="button" className="git-tab" role="tab" aria-selected={tab === 'changes'} disabled={busy}
                onClick={() => selectTab('changes')}>{t('changes')} {status?.changes.length ?? 0}</button>
              <button type="button" className="git-tab" role="tab" aria-selected={tab === 'history'} disabled={busy}
                onClick={() => selectTab('history')}>{t('history')}</button>
            </div>
            <div className="git-list">
              {tab === 'changes' ? (
                status?.changes.length ? status.changes.map(change => (
                  <button className="git-list-item" type="button" key={change.path} aria-pressed={selectedChange === change}
                    disabled={busy} onClick={() => void preview.select({ path: change.path })}>
                    <code>{change.status}</code><span title={change.path}>{change.path}</span>{change.conflict && <em>{t('conflict')}</em>}
                  </button>
                )) : <div className="git-list-empty">{t('emptyChanges')}</div>
              ) : (
                history.length ? history.map(commit => (
                  <button className="git-list-item" type="button" key={commit.hash} aria-pressed={selectedCommit === commit.hash}
                    disabled={busy} onClick={() => void preview.select({ commit: commit.hash })}>
                    <code>{commit.shortHash}</code><span><strong>{commit.message}</strong>
                      <small>{commit.author} · {new Date(commit.date).toLocaleString(locale)}</small></span>
                  </button>
                )) : <div className="git-list-empty">{t('emptyHistory')}</div>
              )}
            </div>
            {status?.repository && tab === 'changes' && selectedChange && (
              <div className="git-change-actions">
                <button type="button" disabled={blocked} onClick={event => { event.currentTarget.focus(); onDiscard(selectedChange.path) }}>
                  <Undo2 size={13} />{t('discard')}
                </button>
                {selectedChange.conflict && <>
                  <button type="button" disabled={blocked} onClick={() => onResolve(selectedChange.path, 'ours')}><ShieldCheck size={13} />{t('useOurs')}</button>
                  <button type="button" disabled={blocked} onClick={() => onResolve(selectedChange.path, 'theirs')}><ShieldCheck size={13} />{t('useTheirs')}</button>
                </>}
              </div>
            )}
            {status?.repository && tab === 'changes' && (
              <div className="git-commit-row">
                <label htmlFor={messageId}>{t('commitMessage')}</label>
                <input id={messageId} value={message} disabled={busy} onChange={event => onMessage(event.target.value)} />
                <button type="button" disabled={blocked || status.merging || status.conflicts > 0 || !status.changes.length || !message.trim()} onClick={onCommit}>
                  <GitCommitHorizontal size={13} />{t('commit')}
                </button>
              </div>
            )}
          </div>
          <GitDiffView files={preview.files} selectedPath={preview.file} onSelectPath={preview.setFile}
            error={preview.error ? errorMessage(preview.error) : undefined}
            labels={{
              title: t('diff'), before: t('diffBefore'), after: t('diffAfter'),
              empty: t(preview.loading ? 'loading' : 'noDiff'), binary: t('diffBinary'),
              tooLarge: t('diffTooLarge'), file: t('diffFile')
            }} />
        </div>
      </>}
    </section>
  )
}
