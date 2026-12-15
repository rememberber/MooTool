import { Channel, invoke } from '@tauri-apps/api/core'
import type { NativePdfSource, PdfFilesApi, PdfSaveProgress } from '../contracts/pdfFiles'

interface NativePdfExportPlan { sessionId: string; targetPaths: string[] }

const CHUNK_BYTES = 512 * 1024

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

interface SaveChannel { onmessage: (progress: PdfSaveProgress) => void }

export function createPdfFilesApi(
  call: Invoke = invoke,
  createChannel: () => SaveChannel = () => new Channel<PdfSaveProgress>()
): PdfFilesApi {
  return {
    chooseSources: () => call<NativePdfSource[]>('choose_pdf_sources'),
    readSource: async (path, signal) => {
      const chunks: Uint8Array[] = []
      let offset = 0
      while (true) {
        signal.throwIfAborted()
        const raw = await call<ArrayBuffer | number[]>('read_pdf_source', { path, offset })
        const chunk = Array.isArray(raw) ? Uint8Array.from(raw) : new Uint8Array(raw)
        signal.throwIfAborted()
        chunks.push(chunk)
        offset += chunk.length
        if (chunk.length < CHUNK_BYTES) break
      }
      if (chunks.length === 1) return chunks[0]!.buffer as ArrayBuffer
      const bytes = new Uint8Array(offset)
      let position = 0
      for (const chunk of chunks) {
        bytes.set(chunk, position)
        position += chunk.length
      }
      return bytes.buffer
    },
    actOnOutput: (path, action) => call('act_on_pdf_output', { path, action }),
    begin: async (names, splitSources) => {
      const plan = await call<NativePdfExportPlan | null>('begin_pdf_export', splitSources ? { names, splitSources } : { names })
      if (!plan) return null
      let closed = false
      return {
        targetPaths: plan.targetPaths,
        write: async (fileIndex, bytes, onProgress) => {
          if (closed) throw new Error('PDF 导出会话已经结束')
          let offset = 0
          while (offset < bytes.byteLength) {
            const chunk = bytes.subarray(offset, Math.min(bytes.byteLength, offset + CHUNK_BYTES))
            const nextOffset = await call<number>('write_pdf_export_chunk', {
              sessionId: plan.sessionId,
              fileIndex,
              offset,
              chunk: Array.from(chunk)
            })
            if (nextOffset <= offset || nextOffset > bytes.byteLength) throw new Error('PDF 导出分块进度无效')
            offset = nextOffset
            onProgress?.(offset)
          }
        },
        finish: async (onSaved) => {
          if (closed) throw new Error('PDF 导出会话已经结束')
          const progress = createChannel()
          progress.onmessage = (event) => {
            if (event.jobId === plan.sessionId) onSaved?.(event)
          }
          try {
            const paths = await call<string[]>('finish_pdf_export', { sessionId: plan.sessionId, progress })
            closed = true
            return paths
          } finally {
            progress.onmessage = () => {}
          }
        },
        cancel: async () => {
          if (closed) return
          closed = true
          await call<boolean>('cancel_pdf_export', { sessionId: plan.sessionId })
        }
      }
    }
  }
}

const browserPdfFilesApi: PdfFilesApi = {
  begin: async (names) => {
    let closed = false
    const jobId = crypto.randomUUID()
    const written = new Map<number, Blob>()
    return {
      targetPaths: names,
      write: async (fileIndex, bytes, onProgress) => {
        if (closed) throw new Error('PDF 导出会话已经结束')
        const name = names[fileIndex]
        if (!name) throw new Error('PDF 导出文件序号无效')
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
        written.set(fileIndex, new Blob([buffer], { type: 'application/pdf' }))
        onProgress?.(bytes.byteLength)
      },
      finish: async (onSaved) => {
        if (closed) throw new Error('PDF 导出会话已经结束')
        if (written.size !== names.length) throw new Error('存在尚未写入的 PDF 输出')
        closed = true
        for (const [index, blob] of written) {
          const url = URL.createObjectURL(blob)
          const anchor = document.createElement('a')
          anchor.href = url
          anchor.download = names[index]!
          anchor.click()
          onSaved?.({ jobId, phase: 'saving', completed: index + 1, total: names.length, name: names[index]! })
          window.setTimeout(() => URL.revokeObjectURL(url), 15_000)
        }
        written.clear()
        return names
      },
      cancel: async () => { closed = true; written.clear() }
    }
  }
}

export const pdfFilesApi = typeof window !== 'undefined' && window.__TAURI_INTERNALS__
  ? createPdfFilesApi()
  : browserPdfFilesApi
