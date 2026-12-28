import { invoke } from '../../platform/api/toolCacheGuard'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { useEffect, useRef } from 'react'
import type { OperationHistory } from '../../platform/contracts/history'
import { errorMessage } from '../../shared/errors'

const RESTORE_EVENT = 'mootool-operation-restore'
const NATIVE_RESTORE_EVENT = 'mootool://tool-operation-restore'
let pending: OperationHistory | undefined

export async function queueOperationRestore(entry: OperationHistory): Promise<void> {
  if (window.__TAURI_INTERNALS__) {
    await invoke('queue_tool_operation_restore', { entry })
    return
  }
  pending = entry
  window.dispatchEvent(new CustomEvent<OperationHistory>(RESTORE_EVENT, { detail: entry }))
}

export function useOperationRestore(toolId: string, restore: (entry: OperationHistory) => void, ready = true): void {
  const restoreRef = useRef(restore)
  restoreRef.current = restore
  useEffect(() => {
    if (!ready) return
    const apply = (entry: OperationHistory | undefined) => {
      if (!entry || entry.toolId !== toolId || (!entry.inputText && !entry.outputText && entry.metadataJson === '{}')) return
      restoreRef.current(entry)
      if (pending?.id === entry.id) pending = undefined
    }
    if (window.__TAURI_INTERNALS__) {
      let disposed = false
      let unsubscribe: (() => void) | undefined
      let reads = Promise.resolve()
      const receive = () => {
        reads = reads.then(async () => {
          if (disposed) return
          const entry = await invoke<OperationHistory | null>('take_tool_operation_restore')
          if (!disposed && entry) apply(entry)
        }).catch((error: unknown) => { errorMessage(error, 'history.restore') })
      }
      void getCurrentWebview().listen(NATIVE_RESTORE_EVENT, receive).then((stop) => {
        if (disposed) stop()
        else {
          unsubscribe = stop
          receive()
        }
      }).catch((error: unknown) => { errorMessage(error, 'history.restore.listen') })
      return () => {
        disposed = true
        unsubscribe?.()
      }
    }
    const listener = (event: Event) => apply((event as CustomEvent<OperationHistory>).detail)
    window.addEventListener(RESTORE_EVENT, listener)
    apply(pending)
    return () => window.removeEventListener(RESTORE_EVENT, listener)
  }, [toolId, ready])
}

export function parseOperationMetadata(entry: Pick<OperationHistory, 'metadataJson'>): Record<string, unknown> {
  try {
    const value = JSON.parse(entry.metadataJson) as unknown
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
  } catch {
    return {}
  }
}
