import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { errorMessage } from '../../shared/errors'
import type { ManagedToolId, ToolWebviewBounds, ToolWebviewPlacement, ToolWebviewSnapshot } from '../contracts/toolWebview'

interface ToolPlacementChange {
  toolId: ManagedToolId
  placement: ToolWebviewPlacement
}

type PlacementListener = (change: ToolPlacementChange) => void

function listenForPlacement() {
  const subscribers = new Set<PlacementListener>()
  const ready = getCurrentWebview().listen<ToolPlacementChange>('mootool://tool-webview-placement', ({ payload }) => {
    for (const notify of subscribers) notify(payload)
  })
  return { subscribers, ready }
}

// The sidebar and all tool sessions in this WebView share one native listener,
// including while Tauri is still registering it.
let placement: ReturnType<typeof listenForPlacement> | undefined

export async function subscribeToolPlacement(onChange: PlacementListener): Promise<() => void> {
  const subscription = placement ??= listenForPlacement()
  const notify: PlacementListener = change => onChange(change)
  subscription.subscribers.add(notify)
  try {
    const unlisten = await subscription.ready
    return () => {
      if (!subscription.subscribers.delete(notify) || subscription.subscribers.size > 0) return
      placement = undefined
      // Tauri types UnlistenFn as void, but its implementation returns a promise.
      void Promise.resolve().then(unlisten).catch(cause => errorMessage(cause, 'tool.placement.unlisten'))
    }
  } catch (cause) {
    subscription.subscribers.delete(notify)
    if (placement === subscription) placement = undefined
    throw cause
  }
}

export const shellToolWindows = {
  available: typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__),
  subscribe: subscribeToolPlacement,
  listDetached: () => invoke<ManagedToolId[]>('get_detached_tool_webviews'),
  detach: (toolId: ManagedToolId, bounds: ToolWebviewBounds) =>
    invoke<ToolWebviewSnapshot>('open_detached_tool_webview', { toolId, bounds }),
  dock: (toolId: ManagedToolId, bounds: ToolWebviewBounds, visible: boolean) =>
    invoke<ToolWebviewSnapshot>('dock_tool_webview', { toolId, bounds, visible }),
  focus: (toolId: ManagedToolId) => invoke<void>('focus_detached_tool_webview', { toolId })
}
