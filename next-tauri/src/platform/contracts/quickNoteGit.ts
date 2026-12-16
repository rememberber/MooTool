import type { VaultGitDiffFile, VaultGitHistoryEntry } from './vault'

export type {
  VaultGitChange as QuickNoteGitChange,
  VaultGitDiffFile as QuickNoteGitDiffFile,
  VaultGitDiffResult as QuickNoteGitDiffResult,
  VaultGitRepositoryStatus as QuickNoteGitStatus
} from './vault'

export type QuickNoteGitDiffPreview = VaultGitDiffFile['preview']

export interface QuickNoteGitCommit extends VaultGitHistoryEntry {
  date: string
}

export type QuickNoteGitAction = 'init' | 'configure-remote' | 'commit' | 'fetch' | 'pull' | 'push' | 'discard' | 'abort-merge' | 'resolve-conflict' | 'continue-operation' | 'automatic-checkpoint'

export interface QuickNoteGitActionResult {
  success: boolean
  message: string
}
