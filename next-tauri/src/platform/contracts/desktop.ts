export type DesktopCloseDecision = 'cancel' | 'hide' | 'quit'
export type WorkspaceShortcut = 'search' | 'settings'

export interface DesktopCloseRequest {
  canMinimizeToTray: boolean
}

export type UnlistenDesktop = () => void

export interface DesktopApi {
  getActiveWorkspaceTool(): Promise<string>
  setActiveWorkspaceTool(toolId: string): Promise<void>
  resolveCloseRequest(decision: DesktopCloseDecision): Promise<void>
  subscribeCloseRequested(
    listener: (request: DesktopCloseRequest) => void
  ): Promise<UnlistenDesktop>
}
