import { Channel } from '@tauri-apps/api/core'
import { invoke } from './toolCacheGuard'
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
    chooseSources: (single) => call<NativePdfSource[]>('choose_pdf_sources', ...(single ? [{ single: true }] : [])),
    readSource: async (path, signal, maxBytes) => {
      signal.throwIfAborted()
      const { rid, size } = await call<{ rid: number; size: number }>('open_pdf_source', { path })
      try {
        signal.throwIfAborted()
        if (maxBytes !== undefined && size > maxBytes) throw new Error('Selected PDF exceeds the preview size limit')
        const bytes = new Uint8Array(size)
        for (let offset = 0; offset < size; offset += CHUNK_BYTES) {
          const raw = await call<ArrayBuffer | number[]>('read_pdf_source', { rid })
          signal.throwIfAborted()
          const chunk = new Uint8Array(raw)
          if (chunk.length !== Math.min(CHUNK_BYTES, size - offset)) throw new Error('PDF source changed while it was being read')
          bytes.set(chunk, offset)
        }
        return bytes.buffer
      } finally {
        await call('close_pdf_source', { rid })
      }
    },
    actOnOutput: (path, action) => call('act_on_pdf_output', { path, action }),
    begin: async (names, splitSources, newCopy, batchDirectory) => {
      const plan = await call<NativePdfExportPlan | null>('begin_pdf_export', { names, ...(splitSources ? { splitSources } : {}), ...(newCopy ? { newCopy: true } : {}), ...(batchDirectory ? { batchDirectory: true } : {}) })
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
