import { randomUUID } from 'node:crypto'
import type { PdfOrganizeDocument, PdfOrganizeRequest } from '../../src/shared/contracts/pdf'
import { normalizePdfOrganizePages, type PdfOrganizeReadResult, type PdfOrganizeSource } from './pdfService'

/** A native-picker selection authorizes only the renderer that opened it. */
export class PdfOrganizeAccess {
  private readonly documents = new Map<number, { token: string; source: PdfOrganizeSource }>()

  remember(owner: number, result: PdfOrganizeReadResult): PdfOrganizeDocument {
    const { path, digest, pageCount, name, bytes } = result
    const token = randomUUID()
    this.documents.set(owner, { token, source: { path, digest, pageCount } })
    return { token, name, pageCount, bytes }
  }

  authorize(owner: number, value: unknown): { source: PdfOrganizeSource; pages: PdfOrganizeRequest['pages'] } {
    const record = this.documents.get(owner)
    if (!record || !value || typeof value !== 'object' || Array.isArray(value)
      || !('token' in value) || value.token !== record.token || !('pages' in value)) throw new Error('Open a PDF in this tool before saving')
    return { source: record.source, pages: normalizePdfOrganizePages(value.pages, record.source.pageCount) }
  }

  forget(owner: number): void { this.documents.delete(owner) }
}
