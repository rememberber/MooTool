import { useEffect, useEffectEvent, useState } from 'react'
import { useVaultGitPreview } from '../vaultGit/useVaultGitPreview'
import { VaultGitPanel } from '../vaultGit/VaultGitPanel'
import { quickNoteGitApi } from '../../platform/api/quickNoteGitApi'
import type { QuickNoteGitAction, QuickNoteGitCommit, QuickNoteGitStatus } from '../../platform/contracts/quickNoteGit'
import { ToolDialog } from '../../shared/ToolDialog'
import { toProductError } from '../../shared/errors'
import { quickNoteWorkspaceKey } from '../../shared/vaultWorkspaceSelection'
import { useSettings } from '../settings/SettingsProvider'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { quickNoteMessages } from './quickNoteMessages'

type GitConfirmation = { action: 'abort-merge' } | { action: 'discard'; path: string }
const changesWorkingTree = new Set<QuickNoteGitAction>(['pull', 'discard', 'abort-merge', 'resolve-conflict', 'continue-operation'])

export function QuickNoteGitPanel({ onClose, prepareWorkspace, onWorkingTreeChange }: {
  onClose(): void
  prepareWorkspace(): Promise<boolean>
  onWorkingTreeChange(): Promise<void>
}) {
  const { t } = useLocalizedMessages(quickNoteMessages)
  const { settings, save } = useSettings()
  const [status, setStatus] = useState<QuickNoteGitStatus | null>(null)
  const [history, setHistory] = useState<QuickNoteGitCommit[]>([])
  const workspace = quickNoteWorkspaceKey(settings)
  const preview = useVaultGitPreview(input => quickNoteGitApi.diff(input, workspace))
  const [remote, setRemote] = useState('')
  const [message, setMessage] = useState(() => t('git.defaultMessage'))
  const [busy, setBusy] = useState(true)
  const [runningAction, setRunningAction] = useState(false)
  const [notice, setNotice] = useState<{ text: string; failed: boolean }>()
  const [confirmation, setConfirmation] = useState<GitConfirmation>()

  async function load(configuredRemote?: string): Promise<void> {
    const [nextStatus, nextHistory] = await Promise.all([quickNoteGitApi.status(workspace), quickNoteGitApi.history(workspace)])
    setStatus(nextStatus)
    setHistory(nextHistory)
    setRemote(configuredRemote ?? (nextStatus.remote || settings.vault.gitRemote))
  }

  async function refresh(): Promise<void> {
    preview.clear()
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
      const result = await quickNoteGitApi.action({ action, ...extra }, workspace)
      if (refreshNotes) {
        preview.clear()
        await onWorkingTreeChange()
      } else if (result.success && action === 'commit') preview.clear()
      const configuredRemote = result.success && action === 'configure-remote' ? extra.remote?.trim() ?? '' : undefined
      if (configuredRemote !== undefined) {
        await save(current => quickNoteWorkspaceKey(current) === workspace
          ? { ...current, vault: { ...current.vault, gitRemote: configuredRemote } }
          : current)
      }
      await load(configuredRemote)
      setNotice({ text: result.message, failed: !result.success })
    } catch (cause) {
      reportError(cause)
    } finally {
      setBusy(false)
      setRunningAction(false)
    }
  }

  const confirmationTitle = confirmation?.action === 'discard' ? t('git.discard') : t('git.abortMerge')
  return (
    <ToolDialog title={t('git.title')} closeLabel={t('git.close')} onClose={close} width={900} footer={
      <button className="tool-dialog-command" type="button" disabled={runningAction} onClick={close}>{t('git.close')}</button>
    }>
      <VaultGitPanel
        status={status}
        history={history}
        busy={busy}
        preview={preview}
        notice={notice}
        remote={remote}
        message={message}
        onRemote={setRemote}
        onMessage={setMessage}
        onRefresh={refresh}
        onSaveRemote={() => void run('configure-remote', { remote: remote.trim() })}
        onAction={action => void run(action === 'continueOperation' ? 'continue-operation' : action)}
        onAbort={() => setConfirmation({ action: 'abort-merge' })}
        onDiscard={path => setConfirmation({ action: 'discard', path })}
        onResolve={(path, strategy) => void run('resolve-conflict', { path, strategy })}
        onCommit={() => void run('commit', { message })}
      />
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
