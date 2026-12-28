import { invoke } from '../../platform/api/toolCacheGuard'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { open } from '@tauri-apps/plugin-dialog'
import { errorMessage } from '../../shared/errors'
import { maxRenamePresets, normalizeRenameOptions, normalizeRenamePresets, presetKey, validPresetName, type RenamePreset, type RenameFile, type RenameOptions, type RenamePreview, type RenameResult, type RenameStatus } from './batchRename'

const browserPresetsKey = 'mootool-next-tauri:batch-rename-presets'
function browserPresets(): RenamePreset[] {
  try { return normalizeRenamePresets(JSON.parse(localStorage.getItem(browserPresetsKey) || '[]')) }
  catch { return [] }
}
function saveBrowserPresets(presets: RenamePreset[]): RenamePreset[] {
  localStorage.setItem(browserPresetsKey, JSON.stringify(presets))
  return presets
}

export const batchRenameApi = {
  presets(): Promise<RenamePreset[]> {
    return window.__TAURI_INTERNALS__ ? invoke('get_batch_rename_presets') : Promise.resolve(browserPresets())
  },
  async savePreset(name: string, options: RenameOptions, overwrite: boolean): Promise<RenamePreset[]> {
    if (window.__TAURI_INTERNALS__) return invoke('save_batch_rename_preset', { name, options, overwrite })
    if (!validPresetName(name)) throw new Error('batchRename.error.presetName')
    const presets = browserPresets(), normalized = { name: name.trim(), options: normalizeRenameOptions(options) }
    const index = presets.findIndex(item => presetKey(item.name) === presetKey(name))
    if (index >= 0) {
      if (!overwrite) throw new Error('batchRename.error.presetExists')
      presets[index] = normalized
    } else {
      if (presets.length >= maxRenamePresets) throw new Error('batchRename.error.presetLimit')
      presets.push(normalized)
    }
    return saveBrowserPresets(presets)
  },
  async deletePreset(name: string): Promise<RenamePreset[]> {
    if (window.__TAURI_INTERNALS__) return invoke('delete_batch_rename_preset', { name })
    return saveBrowserPresets(browserPresets().filter(item => item.name !== name))
  },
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
