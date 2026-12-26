import { invoke } from '@tauri-apps/api/core'
import { workspaceInvoke } from './dataWorkspace'
import { listen } from '@tauri-apps/api/event'
import type { HistoryApi, OperationHistory } from '../contracts/history'

const HISTORY_KEY = 'mootool-next-tauri:operation-history:v1'

function createHistoryApi(workspace: string): HistoryApi {
  if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) {
    return createBrowserHistoryApi(workspace ? HISTORY_KEY + ':' + workspace : HISTORY_KEY)
  }
  const send = workspace ? workspaceInvoke(workspace) : invoke
  return {
    record: (entry, historyLimit) => send<OperationHistory>('record_operation_history', { entry, historyLimit }),
    list: (limit) => send<OperationHistory[]>('list_operation_history', { limit }),
    delete: (id) => send<boolean>('delete_operation_history', { id }),
    clear: () => send<number>('clear_operation_history'),
    subscribe: async (listener) => listen('mootool://operation-history-changed', listener)
  }
}

export const historyApi = createHistoryApi('')

export function workspaceHistoryApi(key: string): HistoryApi {
  return key ? createHistoryApi(key) : historyApi
}

function createBrowserHistoryApi(key: string): HistoryApi {
  const notify = () => window.dispatchEvent(new Event('mootool-preview-history'))
  return {
    record: async (entry, historyLimit) => {
      write(key, [entry, ...read(key).filter((item) => item.id !== entry.id)].slice(0, historyLimit))
      notify()
      return entry
    },
    list: async (limit) => read(key).slice(0, limit),
    delete: async (id) => {
      const current = read(key)
      const next = current.filter((item) => item.id !== id)
      write(key, next)
      notify()
      return current.length !== next.length
    },
    clear: async () => {
      const count = read(key).length
      write(key, [])
      notify()
      return count
    },
    subscribe: async (listener) => {
      window.addEventListener('mootool-preview-history', listener)
      return () => window.removeEventListener('mootool-preview-history', listener)
    }
  }
}

function read(key: string): OperationHistory[] {
  try {
    const raw = window.localStorage.getItem(key)
    const values = raw ? JSON.parse(raw) as Partial<OperationHistory>[] : []
    return values.map(normalizeEntry).sort((left, right) => right.createdAt - left.createdAt)
  } catch {
    return []
  }
}

function normalizeEntry(value: Partial<OperationHistory>): OperationHistory {
  return {
    id: value.id ?? crypto.randomUUID(),
    toolId: value.toolId ?? 'system-data',
    action: value.action ?? 'Unknown',
    summary: value.summary ?? '',
    status: value.status ?? 'info',
    inputText: value.inputText ?? '',
    outputText: value.outputText ?? '',
    metadataJson: value.metadataJson ?? '{}',
    createdAt: value.createdAt ?? 0
  }
}

function write(key: string, values: OperationHistory[]) {
  window.localStorage.setItem(key, JSON.stringify(values))
}
