import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type {
  DesktopApi,
  DesktopCloseDecision,
  DesktopCloseRequest,
  UnlistenDesktop,
  WorkspaceShortcut
} from '../contracts/desktop'

export const CLOSE_REQUESTED_EVENT = 'mootool://close-requested'
export const OPEN_COMMAND_PALETTE_EVENT = 'mootool://open-command-palette'
const ACTIVE_WORKSPACE_TOOL_KEY = 'mootool-next-tauri:active-workspace-tool'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>
type Listen = (
  event: string,
  handler: (event: { payload: DesktopCloseRequest }) => void
) => Promise<UnlistenDesktop>

export function openWorkspaceShortcut(shortcut: WorkspaceShortcut): Promise<void> {
  return invoke<void>('open_workspace_shortcut', { shortcut })
}

export function createDesktopApi(
  invokeCommand: Invoke = invoke,
  listenEvent: Listen = listen
): DesktopApi {
  return {
    getActiveWorkspaceTool: () => invokeCommand<string>('get_active_workspace_tool'),
    setActiveWorkspaceTool: (toolId) => invokeCommand<void>('set_active_workspace_tool', { toolId }),
    resolveCloseRequest: (decision: DesktopCloseDecision) => invokeCommand<void>(
      'resolve_close_request',
      { decision }
    ),
    subscribeCloseRequested: (listener) => listenEvent(
      CLOSE_REQUESTED_EVENT,
      (event) => listener(event.payload)
    )
  }
}

const browserDesktopApi: DesktopApi = {
  getActiveWorkspaceTool: async () => window.localStorage.getItem(ACTIVE_WORKSPACE_TOOL_KEY) ?? 'home',
  setActiveWorkspaceTool: async (toolId) => window.localStorage.setItem(ACTIVE_WORKSPACE_TOOL_KEY, toolId),
  resolveCloseRequest: async (decision) => {
    if (decision === 'quit') window.close()
  },
  subscribeCloseRequested: async () => () => undefined
}

export const desktopApi: DesktopApi = typeof window !== 'undefined' && window.__TAURI_INTERNALS__
  ? createDesktopApi()
  : browserDesktopApi
