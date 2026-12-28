import { organizePdf } from './pageOrganization'
import { PDFDocument } from 'pdf-lib'
import { PdfPageRangeError, parsePageSelection, selectSplitPages } from './pageRanges'
import type { PdfRequest, PdfResponse } from './pdfProcessing'

let output: PDFDocument | undefined

self.onmessage = async ({ data }: MessageEvent<PdfRequest>) => {
  const send = (response: PdfResponse, transfer: Transferable[] = []) => self.postMessage(response, { transfer })
  try {
    if (data.kind === 'organize') {
      const bytes = await organizePdf(data.bytes, data.plan)
      const buffer = bytes.buffer as ArrayBuffer
      send({ kind: 'organize', value: buffer }, [buffer])
      return
    }
    if (data.kind === 'save') {
      if (!output) throw new Error('No PDF output to save')
      const bytes = await output.save()
      output = undefined
      const buffer = bytes.buffer as ArrayBuffer
      send({ kind: 'save', value: buffer }, [buffer])
      return
    }
    const source = await PDFDocument.load(data.bytes)
    const count = source.getPageCount()
    if (data.kind === 'inspect') {
      send({ kind: 'inspect', value: count })
      return
    }
    const { pageRange, split } = data.selection
    const pages = split
      ? selectSplitPages(pageRange, split.rule, split.customRule, count)
      : parsePageSelection(pageRange, count)
    output ??= await PDFDocument.create()
    const copied = await output.copyPages(source, pages.map((page) => page - 1))
    for (const page of copied) output.addPage(page)
    send({ kind: 'append', value: copied.length })
  } catch (cause) {
    send({
      kind: 'error',
      message: cause instanceof Error ? cause.message : String(cause),
      ...(cause instanceof PdfPageRangeError ? { rangeError: { code: cause.code, values: cause.values } } : {})
    })
  }
}
