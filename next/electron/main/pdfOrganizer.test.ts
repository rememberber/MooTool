import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFile, mkdtemp, rm, truncate, writeFile, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { degrees, PDFDocument } from 'pdf-lib'
import { normalizePdfOrganizePages, organizePdf, readPdfForOrganize } from './pdfService'
import { PdfOrganizeAccess } from './pdfOrganizeAccess'
import { pdfOrganizeLimits } from '../../src/shared/contracts/pdf'

let directory: string
let input: string
let before: Uint8Array
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'mootool-pdf-organize-test-'))
  input = join(directory, 'source.pdf')
  const document = await PDFDocument.create()
  document.addPage([310, 480])
  document.addPage([320, 480]).setRotation(degrees(90))
  document.addPage([330, 480])
  before = await document.save()
  await writeFile(input, before)
})
afterEach(async () => { await rm(directory, { recursive: true, force: true }) })

describe('PDF organizer safe reviewed copy', () => {
  it('reorders, rotates relative to source orientation, drops pages and preserves all source bytes', async () => {
    const source = await readPdfForOrganize(input)
    expect(source.pageCount).toBe(3)
    expect(Buffer.from(source.bytes)).toEqual(Buffer.from(before))
    const output = join(directory, 'organized.pdf')
    const progress: number[] = []
    expect(await organizePdf(source, [{ page: 2, rotation: 90 }, { page: 1, rotation: 270 }], output, {
      onProgress: value => progress.push(value.completed)
    })).toEqual({ outputs: [output], pageCount: 2 })
    const result = await PDFDocument.load(await readFile(output))
    expect(result.getPages().map(page => [page.getWidth(), page.getRotation().angle])).toEqual([[320, 180], [310, 270]])
    expect(progress).toEqual([1, 2])
    expect(await readFile(input)).toEqual(Buffer.from(before))
  })

  it('refuses duplicate, nonexistent, zero-page and invalid rotation plans', () => {
    for (const value of [[], [{ page: 1, rotation: 1 }], [{ page: 4, rotation: 0 }], [{ page: 0, rotation: 0 }],
      [{ page: 1, rotation: 0 }, { page: 1, rotation: 90 }], [{ page: '1', rotation: 0 }]]) {
      expect(() => normalizePdfOrganizePages(value, 3)).toThrow('Invalid')
    }
  })

  it('never overwrites existing output or source and refuses a changed source after review', async () => {
    const source = await readPdfForOrganize(input)
    const plan = [{ page: 1, rotation: 0 }] as const
    const output = join(directory, 'existing.pdf')
    await writeFile(output, 'existing contents')
    await expect(organizePdf(source, [...plan], input)).rejects.toMatchObject({ code: 'EEXIST' })
    await expect(organizePdf(source, [...plan], output)).rejects.toMatchObject({ code: 'EEXIST' })
    expect(await readFile(input)).toEqual(Buffer.from(before))
    expect(await readFile(output, 'utf8')).toBe('existing contents')
    const fresh = await PDFDocument.create(); fresh.addPage([20, 20])
    await writeFile(input, await fresh.save())
    const missing = join(directory, 'missing.pdf')
    await expect(organizePdf(source, [...plan], missing)).rejects.toThrow('Source PDF changed')
    await expect(readFile(missing)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('bounds file size and page count, rejects symlinks and malformed inputs', async () => {
    const oversized = join(directory, 'oversized.pdf')
    await writeFile(oversized, '')
    await truncate(oversized, pdfOrganizeLimits.maxBytes + 1)
    await expect(readPdfForOrganize(oversized)).rejects.toThrow('50 MiB')
    const manyPages = await PDFDocument.create()
    for (let i = 0; i <= pdfOrganizeLimits.maxPages; i++) manyPages.addPage([10, 10])
    const many = join(directory, 'many.pdf')
    await writeFile(many, await manyPages.save())
    await expect(readPdfForOrganize(many)).rejects.toThrow('500 pages')
    const corrupt = join(directory, 'corrupt.pdf')
    await writeFile(corrupt, 'not a PDF')
    await expect(readPdfForOrganize(corrupt)).rejects.toThrow()
    if (process.platform !== 'win32') {
      const alias = join(directory, 'link.pdf')
      await symlink(input, alias)
      await expect(readPdfForOrganize(alias)).rejects.toThrow('regular PDF')
    }
  })

  it('authorizes only the owning renderer and latest preview token', async () => {
    const access = new PdfOrganizeAccess()
    const fixture = await readPdfForOrganize(input)
    const doc = access.remember(7, fixture)
    expect(doc).not.toHaveProperty('path')
    expect(doc).not.toHaveProperty('digest')
    expect(access.authorize(7, { token: doc.token, pages: [{ page: 2, rotation: 90 }] }).source.path).toBe(input)
    expect(() => access.authorize(8, { token: doc.token, pages: [{ page: 1, rotation: 0 }] })).toThrow('Open a PDF')
    const next = access.remember(7, fixture)
    expect(() => access.authorize(7, { token: doc.token, pages: [{ page: 1, rotation: 0 }] })).toThrow('Open a PDF')
    access.forget(7)
    expect(() => access.authorize(7, { token: next.token, pages: [{ page: 1, rotation: 0 }] })).toThrow('Open a PDF')
  })
})
