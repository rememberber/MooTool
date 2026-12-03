import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { useEffect, useRef } from 'react'

export type ImportedFileTool = 'json' | 'quick-note'
export type CommandResultImport =
  | { kind: 'json'; content: string }
  | { kind: 'quick-note'; title: string; content: string; syntax: 'text/plain' | 'text/markdown' | 'text/html' }

const importedEvent = 'mootool://external-file-imported'
const previewImports = new Map<ImportedFileTool, string>()

export function externalFilesReady(): Promise<void> {
  return invoke('external_files_ready')
}

export function importCommandResult(input: CommandResultImport): Promise<void> {
  return invoke('import_command_result', { input })
}

export function queuePreviewFileImport(tool: ImportedFileTool, relativePath: string): void {
  previewImports.set(tool, relativePath)
  window.dispatchEvent(new CustomEvent(importedEvent, { detail: tool }))
}

export function useExternalFileImport(tool: ImportedFileTool, open: (path: string) => Promise<void>, onError: (error: unknown) => void): void {
  const handlers = useRef({ open, onError })
  handlers.current = { open, onError }

  useEffect(() => {
    let disposed = false
    let stop: (() => void) | undefined
    let pending = Promise.resolve()
    const receive = () => {
      pending = pending.then(async () => {
        if (disposed) return
        if (window.__TAURI_INTERNALS__) {
          const path = await invoke<string | null>('take_external_file_import')
          if (path && !disposed) await handlers.current.open(path)
        } else {
          const path = previewImports.get(tool)
          if (!path) return
          previewImports.delete(tool)
          await handlers.current.open(path)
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
  }, [tool])
}
