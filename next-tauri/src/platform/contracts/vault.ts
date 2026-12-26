export interface VaultSelections {
  json?: string
  quickNote?: string
}

export interface VaultFileEntry {
  relativePath: string
  sizeBytes: number
  modifiedAt: number
}

export interface VaultDocument {
  relativePath: string
  content: string
  fingerprint: string
  modifiedAt: number
}

export interface VaultSaveRequest {
  rootDirectory?: string
  relativePath: string
  content: string
  expectedFingerprint: string | null
}

export interface VaultTrashResult {
  relativePath: string
  recoveryPath: string
}

export interface VaultGitRepositoryStatus {
  available: boolean
  repository: boolean
  branch: string
  ahead: number
  behind: number
  remote: string
  merging: boolean
  conflicts: number
  operation: 'none' | 'merge' | 'rebase'
  changes: VaultGitChange[]
}

export interface VaultGitStatus extends VaultGitRepositoryStatus {
  dirty: boolean
  changedFiles: number
}

export interface VaultGitChange {
  path: string
  originalPath?: string
  status: string
  conflict: boolean
}

export interface VaultGitHistoryEntry {
  hash: string
  shortHash: string
  author: string
  date: string | number
  message: string
}

export interface VaultGitCommit {
  hash: string
  author: string
  timestamp: number
  subject: string
}

export interface VaultGitDetails {
  diff: string
  commits: VaultGitCommit[]
}

export interface VaultGitDiffInput {
  path?: string
  commit?: string
}

export interface VaultGitDiffFile {
  path: string
  originalPath?: string
  status: string
  before: string
  after: string
  preview: 'text' | 'binary' | 'too-large'
}

export interface VaultGitDiffResult {
  files: VaultGitDiffFile[]
}

export interface VaultSnapshot {
  rootPath: string | null
  files: VaultFileEntry[]
  directories: string[]
  git: VaultGitStatus
}

export type VaultGitOperation = 'init' | 'fetch' | 'pull' | 'commit' | 'push' | 'discard' | 'abortMerge' | 'resolveConflict' | 'continueOperation'

export interface VaultGitRequest {
  requestId: string
  rootDirectory: string
  operation: VaultGitOperation
  message?: string
  editorDirty: boolean
  path?: string
  strategy?: 'ours' | 'theirs'
}

export interface VaultGitResult {
  operation: VaultGitOperation
  success: boolean
  exitCode: number | null
  stdout: string
  stderr: string
}

export interface VaultChangedEvent {
  reason: string
}

export interface VaultApi {
  chooseRootDirectory(): Promise<string | null>
  snapshot(): Promise<VaultSnapshot>
  configure(rootDirectory: string): Promise<VaultSnapshot>
  disconnect(): Promise<void>
  read(relativePath: string, rootDirectory?: string): Promise<VaultDocument>
  ensureWorkspaceDocument(rootDirectory: string): Promise<VaultDocument | null>
  save(request: VaultSaveRequest): Promise<VaultDocument>
  createDirectory(relativePath: string, rootDirectory: string): Promise<string>
  move(relativePath: string, destinationPath: string, expectedFingerprint: string | null, rootDirectory: string): Promise<string>
  duplicate(relativePath: string, destinationPath: string, expectedFingerprint: string, rootDirectory: string): Promise<VaultDocument>
  deleteEntry(relativePath: string, expectedFingerprint: string | null, rootDirectory: string): Promise<VaultTrashResult>
  gitStatus(rootDirectory: string): Promise<VaultGitStatus>
  gitDetails(rootDirectory: string, relativePath?: string): Promise<VaultGitDetails>
  gitDiff(input: VaultGitDiffInput, rootDirectory: string): Promise<VaultGitDiffResult>
  exportFiles(relativePaths: string[], rootDirectory: string): Promise<number | null>
  revealRoot(rootDirectory: string): Promise<void>
  revealEntry(relativePath: string, rootDirectory: string): Promise<void>
  configureGitRemote(remote: string, rootDirectory: string): Promise<VaultGitStatus>
  runGit(request: VaultGitRequest): Promise<VaultGitResult>
  cancelGit(requestId: string): Promise<boolean>
  subscribe(listener: (event: VaultChangedEvent) => void): Promise<() => void>
}
