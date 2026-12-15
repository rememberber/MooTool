import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { open } from '@tauri-apps/plugin-dialog'
import { errorMessage } from '../../shared/errors'
import type { RenameFile, RenameOptions, RenamePreview, RenameResult, RenameStatus } from './batchRename'

export const batchRenameApi = {
  async select(title: string): Promise<RenameFile[] | null> {
    if (!window.__TAURI_INTERNALS__) throw new Error('batchRename.error.file')
    const picked = await open({ multiple: true, directory: false, title })
    const paths = picked == null ? [] : Array.isArray(picked) ? picked : [picked]
    return paths.length ? invoke('select_rename_files', { paths }) : null
  },
  preview(ids: string[], options: RenameOptions) {
    return invoke<RenamePreview>('preview_batch_rename', { ids, options })
  },
  execute(token: string) {
    return invoke<RenameResult>('execute_batch_rename', { token })
  },
  undo() {
    return invoke<RenameResult>('undo_batch_rename')
  },
  async status(): Promise<RenameStatus | null> {
    return window.__TAURI_INTERNALS__ ? invoke('get_batch_rename_status') : null
  },
  async subscribe(listener: (status: RenameStatus) => void) {
    if (!window.__TAURI_INTERNALS__) return () => {}
    const unlisten = await getCurrentWebview().listen<RenameStatus>(
      'mootool://batch-rename-status-changed', ({ payload }) => listener(payload)
    )
    return () => {
      void Promise.resolve().then(unlisten).catch(cause => errorMessage(cause, 'batchRename.status.unlisten'))
    }
  }
}
