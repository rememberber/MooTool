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

export const pdfCompressLimits = { maxBytes: 50 * 1024 ** 2, maxBatchBytes: 250 * 1024 ** 2, maxFiles: 10, maxPages: 500, maxImagePixels: 12_000_000, maxTotalImagePixels: 36_000_000 } as const
export type PdfCompressMode = 'target' | 'light' | 'standard' | 'strong' | 'custom'
export type PdfCompressSettings = { mode: PdfCompressMode; targetMB: number; dpi: number; quality: number }
export type PdfCompressIssue = 'invalid' | 'encrypted' | 'signed' | 'limit' | 'changed' | 'write' | 'unsupported'
export type PdfCompressSourceInfo = { token: string; name: string; size: number; pageCount: number; issue?: PdfCompressIssue }
export type PdfCompressRequest = { tokens: string[]; settings: PdfCompressSettings }
export type PdfCompressItem = {
  token: string; name: string; originalSize: number; outputSize: number; outputPath?: string
  status: 'compressed' | 'targetMissed' | 'unchanged' | 'alreadyUnder' | 'error'
  issue?: PdfCompressIssue; rounds: number; dpi?: number; quality?: number; optimizedImages: number; skippedImages: number
}
export type PdfCompressResult = { items: PdfCompressItem[]; outputs: string[] }

export type PdfCompressComparison = { before: PdfOrganizeDocument; after: PdfOrganizeDocument }

export function normalizePdfCompressSettings(input: unknown): PdfCompressSettings {
  if (!input || typeof input !== 'object') throw Error('Invalid compression settings')
  const { mode, targetMB, dpi, quality } = input as Partial<PdfCompressSettings>
  if (!mode || !['target','light','standard','strong','custom'].includes(mode)
    || typeof targetMB !== 'number' || !Number.isFinite(targetMB) || targetMB < 0.01 || targetMB > 50
    || !Number.isInteger(dpi) || dpi! < 72 || dpi! > 600
    || !Number.isInteger(quality) || quality! < 20 || quality! > 95) throw Error('Invalid compression settings')
  return { mode, targetMB, dpi: dpi!, quality: quality! }
}
