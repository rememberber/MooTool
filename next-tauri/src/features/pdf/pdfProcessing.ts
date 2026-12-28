import type { OrganizedPage } from './pageOrganization'
import { PdfPageRangeError, type PdfSplitRule } from './pageRanges'

export type PdfSelection = { pageRange: string; split?: { rule: PdfSplitRule; customRule: string } }
export type PdfRequest =
  | { kind: 'inspect'; bytes: ArrayBuffer }
  | { kind: 'append'; bytes: ArrayBuffer; selection: PdfSelection }
  | { kind: 'organize'; bytes: ArrayBuffer; plan: OrganizedPage[] }
  | { kind: 'save' }

type PdfResult = { inspect: number; append: number; save: ArrayBuffer; organize: ArrayBuffer }
export type PdfResponse =
  | { kind: 'inspect' | 'append'; value: number }
  | { kind: 'save' | 'organize'; value: ArrayBuffer }
  | { kind: 'error'; message: string; rangeError?: { code: PdfPageRangeError['code']; values: PdfPageRangeError['values'] } }

export class PdfProcessor {
  private readonly worker = new Worker(new URL('./pdf.worker.ts', import.meta.url), { type: 'module' })

  constructor(private readonly signal: AbortSignal) {}

  request<Kind extends PdfRequest['kind']>(request: PdfRequest & { kind: Kind }): Promise<PdfResult[Kind]> {
    const { worker, signal } = this
    signal.throwIfAborted()
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        worker.onmessage = null
        worker.onerror = null
        worker.onmessageerror = null
        signal.removeEventListener('abort', abort)
      }
      const abort = () => {
        cleanup()
        worker.terminate()
        reject(signal.reason)
      }
      worker.onmessage = ({ data }: MessageEvent<PdfResponse>) => {
        cleanup()
        if (data.kind === 'error') {
          reject(data.rangeError ? new PdfPageRangeError(data.rangeError.code, data.rangeError.values) : new Error(data.message))
        } else if (data.kind === request.kind) {
          resolve(data.value as PdfResult[Kind])
        } else {
          reject(new Error('Unexpected PDF worker response'))
        }
      }
      worker.onerror = (event) => { cleanup(); reject(new Error(event.message || 'PDF worker failed')) }
      worker.onmessageerror = () => { cleanup(); reject(new Error('Could not read the PDF worker response')) }
      signal.addEventListener('abort', abort, { once: true })
      try {
        worker.postMessage(request, 'bytes' in request ? [request.bytes] : [])
      } catch (cause) {
        cleanup()
        reject(cause)
      }
    })
  }

  close(): void { this.worker.terminate() }
}
