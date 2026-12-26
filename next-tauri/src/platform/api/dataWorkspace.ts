import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

export interface DataWorkspace {
  key: string
  restored: boolean
}

export function getDataWorkspace(directory: string): Promise<DataWorkspace> {
  if (window.__TAURI_INTERNALS__) return invoke<DataWorkspace>('get_local_data_workspace')
  return Promise.resolve({ key: directory, restored: false })
}

export function onDatabaseRestored(refresh: () => void): Promise<() => void> {
  if (!window.__TAURI_INTERNALS__) return Promise.resolve(() => {})
  return listen<string>('mootool://local-data-changed', ({ payload }) => {
    if (payload === 'restore') refresh()
  })
}

// Capture the key when an editor opens, not when a deferred operation finishes.
export function workspaceInvoke(key: string, send = invoke) {
  return <T>(command: string, args?: Record<string, unknown>) => send<T>(command, { ...args, workspace: key })
}

export function draftKey(kind: string, workspace: string): string {
  return `mootool.${kind}.draft${workspace ? ':' + workspace : ''}`
}
