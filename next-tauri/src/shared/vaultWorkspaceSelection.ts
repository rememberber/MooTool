import { vaultWorkspaceApi } from '../platform/api/vaultWorkspaceApi'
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

export function cacheVaultSelection(kind: VaultKind, root: string, path: string): void {
  try { window.localStorage.setItem(selectionKey(kind, root), path) } catch { /* Storage can be unavailable in a preview WebView. */ }
}

export async function loadVaultSelection(kind: VaultKind, root: string): Promise<string | null> {
  // Fall back to pre-migration WebView state until a file is opened in this vault.
  const path = await vaultWorkspaceApi.read(root)
  return path ?? readVaultSelection(kind, root)
}

export function rememberVaultSelection(kind: VaultKind, root: string, path: string): void {
  cacheVaultSelection(kind, root, path)
  void vaultWorkspaceApi.remember(root, path)
}

export function relocateCachedSelection(kind: VaultKind, root: string, before: string, after: string): void {
  const previous = readVaultSelection(kind, root)
  if (previous && (previous === before || previous.startsWith(before + '/'))) {
    cacheVaultSelection(kind, root, after + previous.slice(before.length))
  }
}
