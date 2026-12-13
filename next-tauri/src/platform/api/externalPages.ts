import { invoke } from '@tauri-apps/api/core'
import externalPages from '../contracts/externalPages.json'

export type ExternalPageId = keyof typeof externalPages

export async function openExternalPage(pageId: ExternalPageId): Promise<void> {
  if (window.__TAURI_INTERNALS__) return invoke('open_external_page', { pageId })
  window.open(externalPages[pageId], '_blank', 'noopener,noreferrer')
}
