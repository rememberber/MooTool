import { invoke } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import type { ManagedToolId, ToolWebviewBounds, ToolWebviewPlacement, ToolWebviewSnapshot } from '../contracts/toolWebview'

interface ToolPlacementChange {
  toolId: ManagedToolId
  placement: ToolWebviewPlacement
}

export function subscribeToolPlacement(onChange: (change: ToolPlacementChange) => void): Promise<() => void> {
  return getCurrentWebview().listen<ToolPlacementChange>('mootool://tool-webview-placement', ({ payload }) => onChange(payload))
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
