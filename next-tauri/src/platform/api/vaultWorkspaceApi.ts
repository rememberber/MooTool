import { invoke } from '@tauri-apps/api/core'

// Native commands infer the vault kind from the caller and validate the root.
// Keep the local selection usable if the vault was switched or the file moved.
export const vaultWorkspaceApi = {
  async read(rootDirectory: string): Promise<string | null> {
    if (!window.__TAURI_INTERNALS__) return null
    return invoke<string | null>('vault_active_file', { rootDirectory }).catch(() => null)
  },
  async remember(rootDirectory: string, relativePath: string): Promise<void> {
    if (!window.__TAURI_INTERNALS__) return
    await invoke('vault_active_file', { rootDirectory, relativePath }).catch(() => undefined)
  }
}
