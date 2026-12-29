import { lstat, open, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { basename, dirname, extname, join, parse } from 'node:path'
import { degrees, PDFDocument } from 'pdf-lib'
import { pdfOrganizeLimits, pdfCancellationCode } from '../../src/shared/contracts/pdf'
import type { PdfOrganizePage, PdfFileInfo, PdfMergeSource, PdfOperationResult, PdfSplitTask, PdfProgress } from '../../src/shared/contracts/pdf'
import { parsePageSelection, selectSplitPages } from '../../src/shared/utils/pageRanges'

export type PdfProcessingOptions = {
  outputPath?: (path: string) => string
  onProgress?: (progress: Omit<PdfProgress, 'jobId'>) => void
  cancelled?: () => boolean
}

export function checkPdfCancellation(options:PdfProcessingOptions):void {
  if(options.cancelled?.()) throw new DOMException(pdfCancellationCode,'AbortError')
}

export async function inspectPdf(path: string): Promise<PdfFileInfo> {
  ensurePdfPath(path)
  const bytes = await readFile(path)
  const document = await PDFDocument.load(bytes)
  return { path, name: basename(path), size: bytes.length, pageCount: document.getPageCount() }
}

export async function mergePdfs(sources: PdfMergeSource[], outputPath: string, options: PdfProcessingOptions = {}): Promise<PdfOperationResult> {
  if (sources.length < 2) throw new Error('Select at least two PDF files')
  const output = await PDFDocument.create()
  let pageCount = 0
  for (const [index, source] of sources.entries()) {
    checkPdfCancellation(options)
    ensurePdfPath(source.path)
    const document = await PDFDocument.load(await readFile(source.path))
    const pages = parsePageSelection(source.pages, document.getPageCount())
    const copied = await output.copyPages(document, pages.map((page) => page - 1))
    copied.forEach((page) => output.addPage(page))
    pageCount += copied.length
    options.onProgress?.({ phase: 'processing', completed: index + 1, total: sources.length, name: basename(source.path) })
  }
  if (pageCount === 0) throw new Error('No pages selected')
  await writeFile(options.outputPath?.(outputPath) ?? outputPath, await output.save())
  return { outputs: [outputPath], pageCount }
}

export async function splitPdfs(tasks: PdfSplitTask[], options: PdfProcessingOptions = {}): Promise<PdfOperationResult> {
  if (tasks.length === 0) throw new Error('Select at least one PDF task')
  const outputs: string[] = []
  let pageCount = 0
  for (const [index, task] of tasks.entries()) {
    checkPdfCancellation(options)
    ensurePdfPath(task.path)
    const source = await PDFDocument.load(await readFile(task.path))
    const pages = selectSplitPages(task.pageRange, task.rule, task.customRule, source.getPageCount())
    if (pages.length === 0) throw new Error(`No pages selected for ${basename(task.path)}`)
    const output = await PDFDocument.create()
    const copied = await output.copyPages(source, pages.map((page) => page - 1))
    copied.forEach((page) => output.addPage(page))
    const parsed = parse(task.path)
    const outputPath = join(dirname(task.path), `${parsed.name.toLowerCase()}_split.pdf`)
    await writeFile(options.outputPath?.(outputPath) ?? outputPath, await output.save())
    outputs.push(outputPath)
    pageCount += copied.length
    options.onProgress?.({ phase: 'processing', completed: index + 1, total: tasks.length, name: basename(task.path) })
  }
  return { outputs, pageCount }
}

function ensurePdfPath(path: string): void {
  if (extname(path).toLowerCase() !== '.pdf') throw new Error('Only PDF files are supported')
}

/** Source metadata stays in the main process; the renderer receives only a token and bounded preview bytes. */
export type PdfOrganizeSource = {
  path: string
  digest: string
  pageCount: number
}
export type PdfOrganizeReadResult = PdfOrganizeSource & { name: string; bytes: Uint8Array }

export async function readBoundedPdf(path: string): Promise<Buffer> {
  ensurePdfPath(path)
  const entry = await lstat(path)
  if (!entry.isFile() || entry.size === 0 || entry.size > pdfOrganizeLimits.maxBytes) {
    throw new Error('Select a regular PDF of no more than 50 MiB')
  }
  const handle = await open(path, 'r')
  try {
    const opened = await handle.stat()
    if (!opened.isFile() || opened.size !== entry.size || opened.ino !== entry.ino || opened.dev !== entry.dev) {
      throw new Error('PDF changed while opening')
    }
    const bytes = Buffer.alloc(opened.size + 1)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (bytesRead === 0) break
      offset += bytesRead
    }
    if (offset !== opened.size) throw new Error('PDF changed while reading')
    return bytes.subarray(0, offset)
  } finally { await handle.close() }
}

export async function readPdfForOrganize(path: string): Promise<PdfOrganizeReadResult> {
  const bytes = await readBoundedPdf(path)
  const source = await PDFDocument.load(bytes)
  const pageCount = source.getPageCount()
  if (pageCount < 1 || pageCount > pdfOrganizeLimits.maxPages) throw new Error('Select a PDF with 1 to 500 pages')
  return { path, name: basename(path), digest: createHash('sha256').update(bytes).digest('hex'), pageCount, bytes }
}

export function normalizePdfOrganizePages(value: unknown, pageCount: number): PdfOrganizePage[] {
  if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > pdfOrganizeLimits.maxPages
    || !Array.isArray(value) || value.length < 1 || value.length > pageCount) throw new Error('Invalid PDF page selection')
  const seen = new Set<number>()
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Invalid PDF page selection')
    const { page, rotation } = item
    if (!Number.isInteger(page) || page < 1 || page > pageCount || seen.has(page) || ![0, 90, 180, 270].includes(rotation)) {
      throw new Error('Invalid or duplicate PDF page')
    }
    seen.add(page)
    return { page, rotation }
  })
}

/** Produce a new copy from the exact bytes reviewed in the UI. Never overwrite any existing destination. */
export async function organizePdf(source: PdfOrganizeSource, pages: PdfOrganizePage[], outputPath: string, options: PdfProcessingOptions = {}): Promise<PdfOperationResult> {
  const plan = normalizePdfOrganizePages(pages, source.pageCount)
  ensurePdfPath(outputPath)
  const bytes = await readBoundedPdf(source.path)
  if (createHash('sha256').update(bytes).digest('hex') !== source.digest) throw new Error('Source PDF changed; reopen and review it before saving')
  const original = await PDFDocument.load(bytes)
  if (original.getPageCount() !== source.pageCount) throw new Error('Source PDF changed; reopen and review it before saving')
  const output = await PDFDocument.create()
  const copied = await output.copyPages(original, plan.map(item => item.page - 1))
  for (const [index, page] of copied.entries()) {
    page.setRotation(degrees(((page.getRotation().angle + plan[index].rotation) % 360 + 360) % 360))
    output.addPage(page)
    options.onProgress?.({ phase: 'processing', completed: index + 1, total: plan.length, name: basename(source.path) })
  }
  const result = await output.save()
  if (result.length > pdfOrganizeLimits.maxBytes * 2) throw new Error('Organized PDF exceeds 100 MiB')
  await writeFile(options.outputPath?.(outputPath) ?? outputPath, result, { flag: 'wx' })
  return { outputs: [outputPath], pageCount: copied.length }
}
