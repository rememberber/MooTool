import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultAppSettings } from '../../platform/contracts/settings'
import type { VaultGitStatus } from '../../platform/contracts/vault'
import { quickNoteGitApi } from '../../platform/api/quickNoteGitApi'
import { vaultApi } from '../../platform/api/vaultApi'
import { createVaultCheckpoints } from './vaultCheckpoints'

const preferences = () => ({ ...defaultAppSettings().vault, autoCommit: true, autoPullMinutes: 1, autoCommitIdleSeconds: 1 })
const clean: VaultGitStatus = {
  available: true, repository: true, branch: 'main', dirty: false, changedFiles: 0,
  changes: [], ahead: 0, behind: 0, remote: 'origin', merging: false, conflicts: 0, operation: 'none'
}
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('Vault editor Git scheduling', () => {
  it('drops a pending pull on a workspace switch and never overlaps polls', async () => {
    const status = vi.spyOn(quickNoteGitApi, 'status').mockResolvedValue(clean)
    const action = vi.spyOn(quickNoteGitApi, 'action').mockResolvedValue({ success: true, message: 'pulled' })
    const old = createVaultCheckpoints('quickNote', '/old', preferences, () => false)
    const checking = old.pull()
    await old.pull()
    expect(status).toHaveBeenCalledTimes(1)
    expect(status).toHaveBeenCalledWith('/old')
    await checking
    expect(action).toHaveBeenCalledWith({ action: 'pull' }, '/old')
    action.mockClear()
    const delayed = old.pull()
    old.stop()
    await delayed
    expect(action).not.toHaveBeenCalled()
  })

  it('rechecks unsaved changes after polling and skips dirty repositories', async () => {
    let blocked = false
    const status = vi.spyOn(vaultApi, 'gitStatus').mockResolvedValue(clean)
    const git = vi.spyOn(vaultApi, 'runGit').mockResolvedValue({ operation: 'pull', success: true, exitCode: 0, stdout: '', stderr: '' })
    const json = createVaultCheckpoints('json', '/json', preferences, () => blocked)
    const checking = json.pull()
    blocked = true
    await checking
    blocked = false
    status.mockResolvedValueOnce({ ...clean, dirty: true })
    await json.pull()
    expect(git).not.toHaveBeenCalled()
    await json.pull()
    expect(git).toHaveBeenCalledWith(expect.objectContaining({ operation: 'pull', rootDirectory: '/json' }))
  })

  it('binds init and commit to one JSON Vault and drops a queued push after switching', async () => {
    vi.useFakeTimers()
    const json = createVaultCheckpoints('json', '/json', preferences, () => false)
    const status = vi.spyOn(vaultApi, 'gitStatus')
      .mockResolvedValueOnce({ ...clean, repository: false })
      .mockResolvedValueOnce({ ...clean, dirty: true })
    const git = vi.spyOn(vaultApi, 'runGit').mockImplementation(async ({ operation }) => {
      if (operation === 'commit') json.stop()
      return { operation, success: true, exitCode: 0, stdout: '', stderr: '' }
    })
    json.scheduler.recordActivity('Edit')
    vi.advanceTimersByTime(1001)
    await expect(json.scheduler.evaluate()).resolves.toBe(false)
    expect(status.mock.calls).toEqual([['/json'], ['/json']])
    expect(git.mock.calls.map(([request]) => [request.rootDirectory, request.operation])).toEqual([
      ['/json', 'init'], ['/json', 'commit']
    ])
  })

  it('does not run an idle checkpoint in a newly selected note workspace', async () => {
    vi.useFakeTimers()
    const action = vi.spyOn(quickNoteGitApi, 'action').mockResolvedValue({ success: true, message: 'Done' })
    const old = createVaultCheckpoints('quickNote', '/one', preferences, () => false)
    old.start()
    old.scheduler.recordActivity('Old edit')
    old.stop()
    const next = createVaultCheckpoints('quickNote', '/two', preferences, () => false)
    next.start()
    await vi.advanceTimersByTimeAsync(5000)
    expect(action).not.toHaveBeenCalled()
    next.scheduler.recordActivity('New edit')
    await vi.advanceTimersByTimeAsync(5000)
    expect(action).toHaveBeenCalledExactlyOnceWith({ action: 'automatic-checkpoint', message: 'New edit' }, '/two')
    next.stop()
  })
})
