export interface PdfSaveProgress {
  jobId: string
  phase: 'saving'
  completed: number
  total: number
  name: string
}

export interface PdfExportSession {
  targetPaths: string[]
  write(fileIndex: number, bytes: Uint8Array, onProgress?: (writtenBytes: number) => void): Promise<void>
  finish(onSaved?: (progress: PdfSaveProgress) => void): Promise<string[]>
  cancel(): Promise<void>
}

export interface NativePdfSource {
  path: string
  name: string
  size: number
}

export interface PdfFilesApi {
  chooseSources?(single?: boolean): Promise<NativePdfSource[]>
  readSource?(path: string, signal: AbortSignal, maxBytes?: number): Promise<ArrayBuffer>
  begin(names: string[], splitSources?: string[], newCopy?: boolean, batchDirectory?: boolean): Promise<PdfExportSession | null>
  actOnOutput?(path: string, action: 'open' | 'reveal'): Promise<void>
}
