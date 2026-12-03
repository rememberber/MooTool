import type { DiffResult } from './diffSegments'

export interface TextDiffInput {
  left: string
  right: string
  ignoreWhitespace: boolean
}

export type TextDiffReply = { result: DiffResult } | { error: string }

export async function runTextDiff(input: TextDiffInput, signal: AbortSignal): Promise<DiffResult> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./textDiff.worker.ts', import.meta.url), { type: 'module' })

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

    const timeout = window.setTimeout(() => fail(new Error('Calculation timed out')), 60_000)
    signal.addEventListener('abort', abort, { once: true })
    worker.onmessage = ({ data }: MessageEvent<TextDiffReply>) => {
      if ('error' in data) fail(new Error(data.error))
      else {
        cleanup()
        resolve(data.result)
      }
    }
    worker.onerror = (event) => {
      event.preventDefault()
      fail(new Error(event.message || 'Calculation worker failed'))
    }
    worker.onmessageerror = () => fail(new Error('Unable to read calculation result'))
    try {
      worker.postMessage(input)
    } catch (error) {
      fail(error)
    }
  })
}
