export type PdfFileInfo = {
  path: string
  name: string
  size: number
  pageCount: number
}

export type PdfMergeSource = {
  path: string
  pages: string
}

export type PdfSplitRule = 'odd' | 'even' | 'custom'

export type PdfSplitTask = {
  path: string
  pageRange: string
  rule: PdfSplitRule
  customRule: string
}

export const pdfOrganizeLimits = { maxBytes: 50 * 1024 ** 2, maxPages: 500 } as const

/** Rotation is an additional clockwise quarter-turn, relative to the source page. */
export type PdfOrganizePage = { page: number; rotation: 0 | 90 | 180 | 270 }
export type PdfOrganizeDocument = {
  token: string
  name: string
  pageCount: number
  /** The exact bounded bytes displayed during the explicit review. */
  bytes: Uint8Array
}
export type PdfOrganizeRequest = {
  token: string
  pages: PdfOrganizePage[]
}

export type PdfOperationResult = {
  outputs: string[]
  pageCount: number
}

export type PdfProgress = {
  jobId: string
  phase: 'reading' | 'processing' | 'saving'
  completed: number
  total: number
  name: string
}

export const pdfCancellationCode = 'PDF_OPERATION_CANCELLED'
export function isPdfCancellation(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
    || String(error instanceof Error ? error.message : error).includes(pdfCancellationCode)
}
