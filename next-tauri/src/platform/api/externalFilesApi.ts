import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { useEffect, useRef } from 'react'
import type { AppSettings } from '../contracts/settings'
import { quickNoteWorkspaceKey } from '../../shared/vaultWorkspaceSelection'
import { uniqueSnippetPath } from '../../features/search/commandPaletteState'

export const previewOpenToolEvent = 'mootool-preview-open-tool'
export const toolTextLimit = 1_000_000

export type ImportedFileTool = 'json' | 'quick-note'
export type CommandResultImport =
  | { kind: 'json'; content: string }
  | { kind: 'quick-note'; title: string; content: string; syntax: 'text/plain' | 'text/markdown' | 'text/html' }

export interface ImportedFile {
  selectOnly?: boolean
  rootDirectory: string
  relativePath: string
}

const importedEvent = 'mootool://external-file-imported'
const previewImports = new Map<ImportedFileTool, ImportedFile[]>()

export function externalFilesReady(): Promise<void> {
  return invoke('external_files_ready')
}

export async function importWorkspaceText(
  input: CommandResultImport,
  settings: AppSettings,
  source: 'command' | 'tool',
  current = () => true
): Promise<void> {
  if (input.content.length > toolTextLimit || (source === 'tool' && !input.content.trim())) throw new Error('importFailed')
  if (window.__TAURI_INTERNALS__) {
    return invoke(source === 'command' ? 'import_command_result' : 'send_tool_text', { input })
  }

  let rootDirectory: string
  let relativePath: string
  if (input.kind === 'json') {
    JSON.parse(input.content)
    const { vaultApi } = await import('./vaultApi')
    const snapshot = await vaultApi.snapshot()
    if (!current()) return
    if (!snapshot.rootPath) throw new Error('importFailed')
    rootDirectory = snapshot.rootPath
    const saved = await vaultApi.save({
      rootDirectory,
      relativePath: uniqueSnippetPath(snapshot.files.map(file => file.relativePath)),
      content: input.content,
      expectedFingerprint: null
    })
    relativePath = saved.relativePath
  } else {
    const { localDataApi } = await import('./localDataApi')
    if (!current()) return
    rootDirectory = quickNoteWorkspaceKey(settings)
    const { editor } = settings
    const created = await localDataApi.createNote({
      title: input.title,
      parentPath: '',
      fontName: editor.quickNoteFontName,
      fontSize: editor.quickNoteFontSize,
      lineWrap: editor.softWrap
    })
    const saved = await localDataApi.saveNote({ ...created, content: input.content, syntax: input.syntax }, rootDirectory)
    relativePath = saved.relativePath
  }
  if (!current()) return
  queuePreviewFileImport(input.kind, { rootDirectory, relativePath })
  if (source === 'tool') window.dispatchEvent(new CustomEvent(previewOpenToolEvent, { detail: input.kind }))
}

export function queuePreviewFileImport(tool: ImportedFileTool, file: ImportedFile): void {
  const files = previewImports.get(tool) ?? []
  files.push(file)
  previewImports.set(tool, files)
  window.dispatchEvent(new CustomEvent(importedEvent, { detail: tool }))
}

export function useExternalFileImport(tool: ImportedFileTool, ready: boolean, open: (file: ImportedFile) => Promise<void>, onError: (error: unknown) => void): void {
  const handlers = useRef({ open, onError })
  handlers.current = { open, onError }

  useEffect(() => {
    if (!ready) return
    let disposed = false
    let stop: (() => void) | undefined
    let pending = Promise.resolve()
    const receive = () => {
      pending = pending.then(async () => {
        if (disposed) return
        const files = window.__TAURI_INTERNALS__
          ? await invoke<ImportedFile[]>('take_external_file_import')
          : previewImports.get(tool) ?? []
        previewImports.delete(tool)
        for (const file of files) {
          if (disposed) return
          try {
            await handlers.current.open(file)
          } catch (error) {
            if (!disposed) handlers.current.onError(error)
          }
        }
      }).catch((error: unknown) => {
        if (!disposed) handlers.current.onError(error)
      })
    }
    if (!window.__TAURI_INTERNALS__) {
      const listener = (event: Event) => { if ((event as CustomEvent).detail === tool) receive() }
      window.addEventListener(importedEvent, listener)
      receive()
      return () => {
        disposed = true
        window.removeEventListener(importedEvent, listener)
      }
    }
    void getCurrentWebview().listen(importedEvent, receive).then((unlisten) => {
      if (disposed) { unlisten(); return }
      stop = unlisten
      receive()
    }).catch((error: unknown) => {
      if (!disposed) handlers.current.onError(error)
    })
    return () => {
      disposed = true
      stop?.()
    }
  }, [tool, ready])
}
