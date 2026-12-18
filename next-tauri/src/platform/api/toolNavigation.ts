import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { useEffect, useEffectEvent } from 'react'
import { toolDestinations, type ToolDestination, type ToolId } from '../../app/toolCatalog'
import { errorMessage } from '../../shared/errors'

const eventName = 'mootool://tool-destination'
const preview = new Map<ToolId, ToolDestination>()

export async function queueToolDestination(toolId: ToolId, destination: ToolDestination) {
  if (window.__TAURI_INTERNALS__) {
    await invoke('queue_tool_destination', { toolId, destination })
  } else {
    preview.set(toolId, destination)
    window.dispatchEvent(new Event(eventName))
  }
}

export function useToolDestination<T extends keyof typeof toolDestinations>(
  toolId: T,
  navigate: (destination: (typeof toolDestinations)[T][number]) => void
) {
  const apply = useEffectEvent(navigate)
  useEffect(() => {
    if (!window.__TAURI_INTERNALS__) {
      const receive = () => {
        const value = preview.get(toolId)
        preview.delete(toolId)
        if (value) apply(value)
      }
      window.addEventListener(eventName, receive)
      receive()
      return () => window.removeEventListener(eventName, receive)
    }

    let disposed = false
    let stop: (() => void) | undefined
    let reads = Promise.resolve()
    const report = (cause: unknown) => { errorMessage(cause, 'tool.navigation') }
    const receive = () => {
      reads = reads.then(async () => {
        if (disposed) return
        const value = await invoke<ToolDestination | null>('take_tool_destination')
        if (value && !disposed) apply(value)
      }).catch(report)
    }
    void getCurrentWebview().listen(eventName, receive).then(unlisten => {
      if (disposed) return unlisten()
      stop = unlisten
      receive()
    }).catch(report)
    return () => {
      disposed = true
      stop?.()
    }
  }, [toolId])
}
