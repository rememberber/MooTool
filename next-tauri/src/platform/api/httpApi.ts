import { workspaceInvoke } from './dataWorkspace'
import { Channel } from '@tauri-apps/api/core'
import { invoke } from './toolCacheGuard'
import type {
  HttpApi,
  HttpProfile,
  HttpProgressEvent,
  HttpRequestHistory,
  HttpRequestSpec,
  HttpResponseData,
  SavedHttpRequest,
  SaveHttpRequestInput
} from '../contracts/http'
import { settingsApi } from './settingsApi'
import { sqliteDate } from '../../features/host/hostProfileStore'
import { sqliteContains } from '../../shared/sqliteLike'
import { httpFailureCode, normalizeHttpDraft, prepareHttpExchange } from '../../features/http/httpTools'

const browserControllers = new Map<string, AbortController>()
const SAVED_KEY = 'mootool-next-tauri:http-saved:v2'
const HISTORY_KEY = 'mootool-next-tauri:http-history:v2'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>
interface ProgressChannel { onmessage: (event: HttpProgressEvent) => void }

export function createHttpApi(
  invokeCommand: Invoke = invoke,
  createChannel: () => ProgressChannel = () => new Channel<HttpProgressEvent>()
): HttpApi {
  return {
    listProfiles: () => invokeCommand<HttpProfile[]>('list_http_profiles'),
    saveProfile: (profile) => invokeCommand<HttpProfile>('save_http_profile', { profile }),
    setSecret: (profileId, name, value) => invokeCommand<HttpProfile>('set_http_profile_secret', { profileId, name, value }),
    deleteProfile: (profileId) => invokeCommand<boolean>('delete_http_profile', { profileId }),
    execute: async (input, onProgress) => {
      const request = normalizeHttpDraft(input)
      const progress = createChannel()
      progress.onmessage = onProgress
      return invokeCommand<HttpResponseData>('execute_http_request', { request, progress })
    },
    cancel: (requestId) => invokeCommand<boolean>('cancel_http_request', { requestId }),
    listSaved: (query = '') => invokeCommand<SavedHttpRequest[]>('list_saved_http_requests', { query }),
    save: async (item) => invokeCommand<SavedHttpRequest>('save_http_request', { item: normalizeHttpDraft(item) }),
    deleteSaved: (id) => invokeCommand<boolean>('delete_saved_http_request', { id }),
    listHistory: (query = '') => invokeCommand<HttpRequestHistory[]>('list_http_request_history', { query }),
    deleteHistory: (id) => invokeCommand<boolean>('delete_http_request_history', { id }),
    clearHistory: () => invokeCommand<number>('clear_http_request_history')
  }
}

function browserHttpApi(workspace = ''): HttpApi {
  const savedKey = workspace ? SAVED_KEY + ':' + workspace : SAVED_KEY
  const historyKey = workspace ? HISTORY_KEY + ':' + workspace : HISTORY_KEY
  return {
    listProfiles: async () => [],
    saveProfile: async () => { throw new Error('OS protected storage unavailable') },
    setSecret: async () => { throw new Error('OS protected storage unavailable') },
    deleteProfile: async () => { throw new Error('OS protected storage unavailable') },
    execute: async (input, onProgress) => {
      const request = normalizeHttpDraft(input)
      const initialPrivacy = await browserPrivacy()
      if (request.profileId || JSON.stringify(request).includes('{{')) throw new Error('HTTP environment references require the desktop client')
      const controller = new AbortController()
      browserControllers.set(request.requestId, controller)
      const timeout = window.setTimeout(() => controller.abort(new Error('TIMEOUT')), request.timeoutMs)
      const started = performance.now()
      let result: HttpResponseData
      try {
        onProgress({ kind: 'started' })
        const prepared = prepareHttpExchange(request)
        const headers = new Headers()
        for (const entry of request.headers.filter((item) => item.enabled && item.name.trim())) {
          headers.set(entry.name.trim(), entry.value)
        }
        const cookies = request.cookies.filter((item) => item.enabled && item.name.trim())
          .map((item) => `${item.name.trim()}=${item.value}`).join('; ')
        if (cookies) headers.set('Cookie', cookies)
        if (prepared.body && prepared.contentType && !headers.has('Content-Type')) headers.set('Content-Type', prepared.contentType)
        const response = await fetch(prepared.url, {
          method: request.method,
          headers,
          body: prepared.body,
          redirect: 'manual', credentials: 'omit', referrerPolicy: 'no-referrer',
          signal: controller.signal
        })
        onProgress({ kind: 'headers', status: response.status })
        const declaredLength = Number(response.headers.get('content-length') || 0)
        if (declaredLength > 10 * 1024 * 1024) throw new Error('RESPONSE_TOO_LARGE')
        const bytes = new Uint8Array(await response.arrayBuffer())
        if (bytes.byteLength > 10 * 1024 * 1024) throw new Error('RESPONSE_TOO_LARGE')
        const charset = /charset=([^;]+)/i.exec(response.headers.get('content-type') ?? '')?.[1]?.trim().replace(/^['"]|['"]$/g, '') || 'utf-8'
        let rawBody: string
        try {
          rawBody = new TextDecoder(charset).decode(bytes)
        } catch {
          throw new Error('INVALID_REQUEST')
        }
        const bodyText = prettyJson(rawBody)
        onProgress({ kind: 'download', receivedBytes: bytes.byteLength })
        result = {
          status: response.status,
          statusText: response.statusText,
          finalUrl: response.url,
          headers: [...response.headers.entries()],
          bodyText,
          bodyBase64: '',
          contentType: response.headers.get('content-type') ?? '',
          sizeBytes: bytes.byteLength,
          truncated: false,
          durationMs: Math.round(performance.now() - started)
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const reason = controller.signal.reason instanceof Error ? controller.signal.reason.message : ''
        result = browserFailure(request, httpFailureCode(`${message} ${reason}`, controller.signal.aborted), started)
      } finally {
        window.clearTimeout(timeout)
        browserControllers.delete(request.requestId)
      }
      // Storage quota errors must not turn a completed exchange into a network failure.
      try {
        if (!request.privateMode && initialPrivacy !== undefined && initialPrivacy === await browserPrivacy()) recordBrowserHistory(request, result, historyKey)
      } catch (error) {
        console.warn('Unable to store HTTP history')
      }
      return result
    },
    cancel: async (requestId) => {
      const controller = browserControllers.get(requestId)
      controller?.abort()
      return Boolean(controller)
    },
    listSaved: async (query = '') => filterSaved(readList<SavedHttpRequest>(savedKey), query),
    save: async (_input: SaveHttpRequestInput) => {
      throw new Error('OS protected storage unavailable; no plaintext fallback')

    },
    deleteSaved: async (id) => deleteItem<SavedHttpRequest>(savedKey, id),
    listHistory: async (query = '') => filterHistory(readList<HttpRequestHistory>(historyKey).map(metadataHistory), query),
    deleteHistory: async (id) => deleteItem<HttpRequestHistory>(historyKey, id),
    clearHistory: async () => {
      const count = readList<HttpRequestHistory>(historyKey).length
      window.localStorage.removeItem(historyKey)
      return count
    }
  }
}

function readList<T>(key: string): T[] {
  try {
    const raw = window.localStorage.getItem(key)
    return raw ? JSON.parse(raw) as T[] : []
  } catch {
    return []
  }
}

function writeList<T>(key: string, values: T[]): void {
  window.localStorage.setItem(key, JSON.stringify(values))
}

function deleteItem<T extends { id: number }>(key: string, id: number): boolean {
  const values = readList<T>(key)
  const next = values.filter((item) => item.id !== id)
  writeList(key, next)
  return next.length !== values.length
}

function browserFailure(request: HttpRequestSpec, statusText: string, started: number): HttpResponseData {
  return {
    status: 0,
    finalUrl: request.url,
    headers: [],
    bodyText: '',
    bodyBase64: '',
    contentType: '',
    sizeBytes: 0,
    truncated: false,
    durationMs: Math.round(performance.now() - started),
    statusText
  }
}

function recordBrowserHistory(request: HttpRequestSpec, result: HttpResponseData, historyKey: string): void {
  const values = readList<HttpRequestHistory>(historyKey)
  const legacy = values.filter(item=>!item.metadataOnly)
  const recent = values.filter(item=>item.metadataOnly).slice(-499)
  const now = sqliteDate()
  writeList(historyKey, [...legacy, ...recent, {
    id: nextId(values),
    requestIdValue: request.savedId ?? null,
    title: '',
    name: '',
    method: request.method,
    url: safeOrigin(request.url),
    params: [], headers: [], cookies: [], body: '', bodyType: '', responseBody: '', responseHeaders: '', responseCookies: '',
    status: safeStatus(result.status, result.statusText),
    metadataOnly: true,
    costTime: result.durationMs,
    createTime: now,
    modifiedTime: now
  }].sort((left, right) => left.id - right.id))
}

export function safeOrigin(value:string):string {
  try { const url = new URL(value.includes('://') ? value : 'http://' + value); return ['http:', 'https:'].includes(url.protocol) ? url.origin : '' } catch { return '' }
}
function metadataHistory(item:HttpRequestHistory):HttpRequestHistory {
  return { ...item, title:'', name:'', url:safeOrigin(item.url), params:[], headers:[], cookies:[], body:'', bodyType:'', responseBody:'',responseHeaders:'',responseCookies:'',status:safeStatus(Number(item.status.split(/\s/)[0])||0,item.status.split(/\s/)[1]) }
}
function safeStatus(code:number,reason?:string):string {
  return code===0 && reason && ['TIMEOUT','ABORTED','NETWORK','INVALID_REQUEST','RESPONSE_TOO_LARGE'].includes(reason)?`0 ${reason}`:String(code)
}
async function browserPrivacy():Promise<number|undefined> {
  try { const settings = await settingsApi.get(); return (settings as unknown as { privacy?: { privateMode?: boolean } }).privacy?.privateMode === false ? settings.revision : undefined } catch { return undefined }
}
function prettyJson(value: string): string {
  try {
    return JSON.stringify(JSON.parse(value), null, 2)
  } catch {
    return value
  }
}

function nextId(values: Array<{ id: number }>): number {
  return values.reduce((highest, item) => Math.max(highest, item.id), 0) + 1
}

function filterSaved(values: SavedHttpRequest[], query: string): SavedHttpRequest[] {
  const matches = sqliteContains(query.trim())
  return values
    .filter((item) => matches(item.name))
    .sort((left, right) => right.modifiedTime.localeCompare(left.modifiedTime) || right.id - left.id)
}

function filterHistory(values: HttpRequestHistory[], query: string): HttpRequestHistory[] {
  const matches = sqliteContains(query.trim())
  return values
    .filter((item) => matches(item.title) || matches(item.url))
    .sort((left, right) => right.id - left.id)
    .slice(0, 500)
}

export const httpApi: HttpApi = typeof window !== 'undefined' && window.__TAURI_INTERNALS__ ? createHttpApi() : browserHttpApi()

export function workspaceHttpApi(key: string): HttpApi {
  if (!key) return httpApi
  return window.__TAURI_INTERNALS__ ? createHttpApi(workspaceInvoke(key)) : browserHttpApi(key)
}
