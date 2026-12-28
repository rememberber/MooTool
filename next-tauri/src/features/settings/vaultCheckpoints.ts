import { invoke } from '../../platform/api/toolCacheGuard'
import { listen } from '@tauri-apps/api/event'
import { useEffect, useMemo, useRef } from 'react'
import { quickNoteGitApi } from '../../platform/api/quickNoteGitApi'
import { vaultApi } from '../../platform/api/vaultApi'
import type { AppSettings } from '../../platform/contracts/settings'
import type { VaultGitStatus } from '../../platform/contracts/vault'
import { VaultGitCheckpointScheduler, type VaultGitCheckpointResult } from '../../shared/vaultGitCheckpointScheduler'

type VaultKind = 'quickNote' | 'json'
type Preferences = AppSettings['vault']

// One shell timer covers configured repositories before the editor WebViews
// have loaded. Rust checks ownership again after reading the Git status.
export function useUnopenedVaultPulls(settings: AppSettings, ready: boolean) {
  const revision = useRef(settings.revision)
  revision.current = settings.revision
  const minutes = settings.vault.autoPullMinutes
  useEffect(() => {
    if (!ready || !window.__TAURI_INTERNALS__ || !minutes) return
    let running = false
    const timer = window.setInterval(async () => {
      if (running) return
      running = true
      try {
        await invoke('pull_unopened_vaults', { revision: revision.current })
      } catch {
        // A transient error is retried at the next interval.
      } finally {
        running = false
      }
    }, minutes * 60_000)
    return () => window.clearInterval(timer)
  }, [minutes, ready, settings.data.directory, settings.vault.jsonPath, settings.vault.quickNotePath])
}

// Only the editor WebView knows whether its draft is safe to synchronize.
// Each workspace owns its pending activity and releases its timers on switch.
export function useVaultCheckpoints(kind: VaultKind, root: string | null | undefined, settings: Preferences, blocked: boolean) {
  const current = useRef({ root, settings, blocked })
  current.current = { root, settings, blocked }
  const controller = useMemo(() => {
    if (!root || !window.__TAURI_INTERNALS__) return
    return createVaultCheckpoints(kind, root, () => current.current.settings,
      () => current.current.root !== root || current.current.blocked)
  }, [kind, root])

  useEffect(() => {
    if (!controller) return
    const unsubscribe = listen<boolean>('mootool://application-active', ({ payload }) => {
      controller.scheduler.setWindowActive(payload)
    }).catch(() => undefined)
    controller.start()
    return () => {
      controller.stop()
      void unsubscribe.then(stop => stop?.())
    }
  }, [controller])

  const minutes = settings.autoPullMinutes
  useEffect(() => {
    if (!controller || !minutes) return
    const timer = window.setInterval(() => void controller.pull(), minutes * 60_000)
    return () => window.clearInterval(timer)
  }, [controller, minutes])

  return (message: string) => controller?.scheduler.recordActivity(message)
}

export function createVaultCheckpoints(kind: VaultKind, root: string, settings: () => Preferences, blocked: () => boolean) {
  let stopped = false
  let pulling = false
  let committing = false
  const paused = () => stopped || blocked()
  const canCommit = () => !paused() && settings().autoCommit
  const scheduler = new VaultGitCheckpointScheduler({
    enabled: canCommit,
    hasUnsavedEditorChanges: () => pulling || blocked(),
    idleMilliseconds: () => settings().autoCommitIdleSeconds * 1_000,
    inactiveMilliseconds: () => settings().autoCommitInactiveSeconds * 1_000,
    checkpoint: async message => {
      committing = true
      try {
        return kind === 'quickNote'
          ? await quickNoteGitApi.action({ action: 'automatic-checkpoint', message }, root)
          : await checkpointJson(root, message, canCommit)
      } finally {
        committing = false
      }
    }
  })

  async function pull(): Promise<void> {
    if (pulling || committing || paused() || !settings().autoPullMinutes) return
    pulling = true
    try {
      const status = kind === 'quickNote' ? await quickNoteGitApi.status(root) : await vaultApi.gitStatus(root)
      if (paused() || !settings().autoPullMinutes || !status.repository || !status.remote || status.merging
        || status.conflicts || status.changes.length || ('dirty' in status && status.dirty)) return
      if (kind === 'quickNote') await quickNoteGitApi.action({ action: 'pull' }, root)
      else await vaultApi.runGit({ requestId: crypto.randomUUID(), rootDirectory: root, operation: 'pull', editorDirty: false })
    } catch {
      // The next interval retries a transient Git failure.
    } finally {
      pulling = false
    }
  }

  return {
    scheduler, pull,
    start() { stopped = false; scheduler.start() },
    stop() { stopped = true; scheduler.stop() }
  }
}

async function checkpointJson(rootDirectory: string, message: string, canCommit: () => boolean): Promise<VaultGitCheckpointResult> {
  const request = () => ({ requestId: crypto.randomUUID(), rootDirectory, editorDirty: false })
  const paused = { success: false, message: 'Checkpoint paused' }
  let status: VaultGitStatus = await vaultApi.gitStatus(rootDirectory)
  if (!canCommit()) return paused
  if (!status.available) return { success: true, message: 'Git is unavailable' }
  if (!status.repository) {
    const initialized = await vaultApi.runGit({ ...request(), operation: 'init' })
    if (!initialized.success) return { success: false, message: initialized.stderr || initialized.stdout }
    if (!canCommit()) return paused
    status = await vaultApi.gitStatus(rootDirectory)
  }
  if (!canCommit()) return paused
  if (status.merging || status.conflicts > 0) return { success: true, message: 'Merge or rebase in progress' }
  let result = { success: true, message: 'No changes to commit' }
  if (status.dirty) {
    const committed = await vaultApi.runGit({ ...request(), operation: 'commit', message })
    if (!committed.success) return { success: false, message: committed.stderr || committed.stdout }
    result = { success: true, message: committed.stdout || 'Done' }
  }
  if (status.remote && (status.dirty || status.ahead > 0)) {
    if (!canCommit()) return paused
    const pushed = await vaultApi.runGit({ ...request(), operation: 'push' })
    return { success: pushed.success, message: pushed.stderr || pushed.stdout || result.message }
  }
  return result
}
