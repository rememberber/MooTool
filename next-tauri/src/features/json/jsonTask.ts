import type { JsonAnalysis, JsonFormatOptions, JsonPathEntry, JsonToolErrorCode } from './jsonTools'
import { JsonToolError } from './jsonTools'

export type JsonTask = { input: string } & (
  | { kind: 'inspect'; details: boolean; ignoreCase: boolean }
  | { kind: 'format'; options: JsonFormatOptions }
  | { kind: 'toBean'; className: string }
  | { kind: 'query'; path: string }
  | { kind: 'paths' }
  | { kind: 'compress' | 'toXml' | 'fromXml' | 'fromBean' | 'swap' | 'escape' | 'unescape' | 'escapeText' | 'unescapeText' }
)

export type JsonInspection = ({ status: 'idle' } | { status: 'valid'; rootType: string }) & {
  analysis?: JsonAnalysis
  duplicates: string[]
}

export type JsonPathPreview = Omit<JsonPathEntry, 'value'> & { preview: string }
export type JsonTaskResult<T extends JsonTask> = T extends { kind: 'inspect' } ? JsonInspection
  : T extends { kind: 'paths' } ? JsonPathPreview[]
  : string

type TaskErrorKey = 'workerTimeout' | 'workerFailed'
export class JsonTaskError extends Error {
  constructor(readonly key: TaskErrorKey) {
    super(key)
  }
}

export type JsonTaskReply = { result: JsonTaskResult<JsonTask> }
  | { error: string; code?: JsonToolErrorCode; values?: Record<string, string | number> }

export async function runJsonTask<T extends JsonTask>(task: T, signal: AbortSignal): Promise<JsonTaskResult<T>> {
  signal.throwIfAborted()
  let worker: Worker
  try {
    worker = new Worker(new URL('./json.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    throw new JsonTaskError('workerFailed')
  }
  return new Promise((resolve, reject) => {
    function cleanup(): void {
      window.clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
      worker.terminate()
    }

    function fail(error: unknown): void {
      cleanup()
      reject(error)
    }

    function abort(): void {
      fail(signal.reason)
    }

    const timeout = window.setTimeout(() => fail(new JsonTaskError('workerTimeout')), 60_000)
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }: MessageEvent<JsonTaskReply>) => {
      if ('error' in data) fail(data.code ? new JsonToolError(data.code, data.values) : new Error(data.error))
      else {
        cleanup()
        resolve(data.result as JsonTaskResult<T>)
      }
    }
    worker.onerror = (event) => {
      event.preventDefault()
      fail(new JsonTaskError('workerFailed'))
    }
    worker.onmessageerror = () => fail(new JsonTaskError('workerFailed'))
    try {
      worker.postMessage(task)
    } catch {
      fail(new JsonTaskError('workerFailed'))
    }
  })
}
