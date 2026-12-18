import type { AppSettings } from '../platform/contracts/settings'

export function quickNoteWorkspaceKey(settings: AppSettings): string {
  return settings.vault.quickNotePath.trim() || `${settings.data.directory.trim()}/quick-notes`
}

type VaultKind = 'json' | 'quickNote'

function selectionKey(kind: VaultKind, root: string): string {
  return `mootool-next-tauri:vault-selection:${JSON.stringify([kind, root])}`
}

export function readVaultSelection(kind: VaultKind, root: string): string | null {
  try { return window.localStorage.getItem(selectionKey(kind, root)) } catch { return null }
}

export function rememberVaultSelection(kind: VaultKind, root: string, path: string): void {
  try { window.localStorage.setItem(selectionKey(kind, root), path) } catch { /* Storage can be unavailable in a preview WebView. */ }
}
