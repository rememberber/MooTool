import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useEffect, useRef } from 'react'

export function externalFilesReady(): Promise<void> {
  return invoke('external_files_ready')
}

export function useExternalFileImport(open: (path: string) => Promise<void>, onError: (error: unknown) => void): void {
  const handlers = useRef({ open, onError })
  handlers.current = { open, onError }

  useEffect(() => {
    if (!window.__TAURI_INTERNALS__) return
    let disposed = false
    let stop: (() => void) | undefined
    let pending = Promise.resolve()
    const receive = () => {
      pending = pending.then(async () => {
        if (disposed) return
        const path = await invoke<string | null>('take_external_file_import')
        if (path) await handlers.current.open(path)
      }).catch((error: unknown) => {
        if (!disposed) handlers.current.onError(error)
      })
    }
    void listen('mootool://external-file-imported', receive).then((unlisten) => {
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
  }, [])
}
