import { textFileLimit } from '../contracts/userFiles'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import type {
  VaultApi,
  VaultChangedEvent,
  VaultDocument,
  VaultGitRequest,
  VaultGitDetails,
  VaultGitDiffInput,
  VaultGitDiffResult,
  VaultGitResult,
  VaultGitStatus,
  VaultSaveRequest,
  VaultSnapshot,
  VaultTrashResult
} from '../contracts/vault'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

export function createVaultApi(invokeCommand: Invoke = invoke): Omit<VaultApi, 'chooseRootDirectory' | 'subscribe'> {
  return {
    snapshot: () => invokeCommand<VaultSnapshot>('get_vault_snapshot'),
    configure: (rootDirectory) => invokeCommand<VaultSnapshot>('configure_vault', { rootDirectory }),
    disconnect: () => invokeCommand<void>('disconnect_vault'),
    read: (relativePath, rootDirectory) => invokeCommand<VaultDocument>('read_vault_document', {
      relativePath, ...(rootDirectory ? { rootDirectory } : {})
    }),
    ensureWorkspaceDocument: (rootDirectory) => invokeCommand<VaultDocument | null>('ensure_vault_workspace_document', { rootDirectory }),
    save: (request: VaultSaveRequest) => invokeCommand<VaultDocument>('save_vault_document', { request }),
    createDirectory: (relativePath, rootDirectory) => invokeCommand<string>('create_vault_directory', { relativePath, rootDirectory }),
    move: (relativePath, destinationPath, expectedFingerprint, rootDirectory) => invokeCommand<string>(
      'move_vault_entry',
      { relativePath, destinationPath, expectedFingerprint, rootDirectory }
    ),
    duplicate: (relativePath, destinationPath, expectedFingerprint, rootDirectory) => invokeCommand<VaultDocument>(
      'duplicate_vault_document',
      { relativePath, destinationPath, expectedFingerprint, rootDirectory }
    ),
    delete: (relativePath, expectedFingerprint) => invokeCommand<VaultTrashResult>(
      'delete_vault_document',
      { relativePath, expectedFingerprint }
    ),
    deleteEntry: (relativePath, expectedFingerprint, rootDirectory) => invokeCommand<VaultTrashResult>(
      'delete_vault_entry',
      { relativePath, expectedFingerprint, rootDirectory }
    ),
    gitStatus: () => invokeCommand<VaultGitStatus>('get_vault_git_status'),
    gitDetails: (relativePath) => invokeCommand<VaultGitDetails>('get_vault_git_details', { relativePath }),
    gitDiff: (input: VaultGitDiffInput) => invokeCommand<VaultGitDiffResult>('get_vault_git_diff', { input }),
    exportFiles: (directory, relativePaths) => invokeCommand<number>('export_vault_files', { directory, relativePaths }),
    revealRoot: () => invokeCommand<void>('reveal_vault_root'),
    revealEntry: (relativePath) => invokeCommand<void>('reveal_vault_entry', { relativePath }),
    configureGitRemote: (remote, rootDirectory) => invokeCommand<VaultGitStatus>('configure_vault_git_remote', {
      remote, ...(rootDirectory ? { rootDirectory } : {})
    }),
    runGit: (request: VaultGitRequest) => invokeCommand<VaultGitResult>('run_vault_git', { request }),
    cancelGit: (requestId) => invokeCommand<boolean>('cancel_vault_git', { requestId })
  }
}

const browserSnapshot: VaultSnapshot = {
  rootPath: null,
  files: [],
  directories: [],
  git: {
    available: false,
    repository: false,
    branch: '',
    dirty: false,
    changedFiles: 0,
    ahead: 0,
    behind: 0,
    remote: '',
    merging: false,
    conflicts: 0,
    operation: 'none',
    changes: []
  }
}

const desktop = createVaultApi()

export const vaultApi: VaultApi = typeof window !== 'undefined' && window.__TAURI_INTERNALS__
  ? {
      ...desktop,
      chooseRootDirectory: async () => normalizeSelection(await open({
        directory: true,
        multiple: false,
        title: '选择 MooTool Next Tauri JSON Vault'
      })),
      subscribe: async (listener) => listen<VaultChangedEvent>('mootool://vault-changed', (event) => listener(event.payload))
    }
  : {
      chooseRootDirectory: async () => null,
      snapshot: async () => browserSnapshot,
      configure: async () => { throw new Error('JSON Vault 需要在 Tauri 桌面应用中运行') },
      disconnect: async () => undefined,
      read: async () => { throw new Error('JSON Vault 需要在 Tauri 桌面应用中运行') },
      ensureWorkspaceDocument: async () => null,
      save: async () => { throw new Error('JSON Vault 需要在 Tauri 桌面应用中运行') },
      createDirectory: async () => { throw new Error('JSON Vault 需要在 Tauri 桌面应用中运行') },
      move: async () => { throw new Error('JSON Vault 需要在 Tauri 桌面应用中运行') },
      duplicate: async () => { throw new Error('JSON Vault 需要在 Tauri 桌面应用中运行') },
      delete: async () => { throw new Error('JSON Vault 需要在 Tauri 桌面应用中运行') },
      deleteEntry: async () => { throw new Error('JSON Vault 需要在 Tauri 桌面应用中运行') },
      gitStatus: async () => browserSnapshot.git,
      gitDetails: async () => ({ diff: '', commits: [] }),
      gitDiff: async () => ({ files: [] }),
      exportFiles: async () => { throw new Error('JSON Vault 需要在 Tauri 桌面应用中运行') },
      revealRoot: async () => { throw new Error('JSON Vault 需要在 Tauri 桌面应用中运行') },
      revealEntry: async () => { throw new Error('JSON Vault 需要在 Tauri 桌面应用中运行') },
      configureGitRemote: async () => { throw new Error('Vault Git 需要在 Tauri 桌面应用中运行') },
      runGit: async () => { throw new Error('Vault Git 需要在 Tauri 桌面应用中运行') },
      cancelGit: async () => false,
      subscribe: async () => () => undefined
    }

export async function searchVaultContents(snapshot: VaultSnapshot, keyword: string, signal: AbortSignal): Promise<Set<string>> {
  const rootDirectory = snapshot.rootPath
  if (!rootDirectory || !keyword || signal.aborted) return new Set()
  const paths = snapshot.files
    .filter(file => file.sizeBytes <= textFileLimit && !file.relativePath.toLocaleLowerCase().includes(keyword))
    .map(file => file.relativePath)
  if (window.__TAURI_INTERNALS__) {
    const search = (keyword: string, paths: string[]) =>
      invoke<string[]>('search_vault_contents', { rootDirectory, keyword, paths })
    const cancel = () => { void search('', []).catch(() => undefined) }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      return new Set(await search(keyword, paths))
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
  const matches = new Set<string>()
  for (const path of paths) {
    if (signal.aborted) break
    try {
      const document = await vaultApi.read(path, rootDirectory)
      if (document.content.toLocaleLowerCase().includes(keyword)) matches.add(path)
    } catch {
      // A file may disappear between the snapshot and the read.
    }
  }
  return matches
}

function normalizeSelection(value: string | string[] | null): string | null {
  return Array.isArray(value) ? value[0] ?? null : value
}
