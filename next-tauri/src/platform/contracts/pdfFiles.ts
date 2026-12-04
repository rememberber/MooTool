export interface PdfExportSession {
  targetPaths: string[]
  write(fileIndex: number, bytes: Uint8Array, onProgress?: (writtenBytes: number) => void): Promise<void>
  finish(): Promise<string[]>
  cancel(): Promise<void>
}

export interface NativePdfSource {
  path: string
  name: string
  size: number
}

export interface PdfFilesApi {
  chooseSources?(): Promise<NativePdfSource[]>
  readSource?(path: string, signal: AbortSignal): Promise<ArrayBuffer>
  begin(names: string[], splitSources?: string[]): Promise<PdfExportSession | null>
  actOnOutput?(path: string, action: 'open' | 'reveal'): Promise<void>
}
