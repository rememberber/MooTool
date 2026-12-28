import { describe, expect, it } from 'vitest'
import { degrees, PDFDocument } from 'pdf-lib'
import { organizePdf, originalPages, organizationMaxBytes } from './pageOrganization'

async function fixture() {
  const pdf = await PDFDocument.create()
  pdf.addPage([100, 500])
  pdf.addPage([200, 500]).setRotation(degrees(90))
  pdf.addPage([300, 500])
  return (await pdf.save()).buffer as ArrayBuffer
}

describe('PDF page organization', () => {
  it('reorders and deletes pages, rotates relative to existing rotation, and preserves the source bytes', async () => {
    const bytes = await fixture()
    const before = bytes.slice(0)
    const output = await PDFDocument.load(await organizePdf(bytes, [{ page: 2, rotation: 90 }, { page: 1, rotation: 270 }]))
    expect(output.getPages().map(page => [page.getWidth(), page.getRotation().angle])).toEqual([[200, 180], [100, 270]])
    expect(new Uint8Array(bytes)).toEqual(new Uint8Array(before))
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(3)
  })
  it('validates page count, duplicate pages, bounds, empty selection, rotation and file size', async () => {
    const bytes = await fixture()
    expect(originalPages(2)).toEqual([{ page: 1, rotation: 0 }, { page: 2, rotation: 0 }])
    expect(() => originalPages(501)).toThrow()
    for (const plan of [[], [{ page: 1, rotation: 0 }, { page: 1, rotation: 0 }], [{ page: 4, rotation: 0 }], [{ page: 1, rotation: 45 }]]) {
      await expect(organizePdf(bytes, plan as Parameters<typeof organizePdf>[1])).rejects.toThrow()
    }
    await expect(organizePdf(new ArrayBuffer(organizationMaxBytes + 1), [{page: 1, rotation: 0}])).rejects.toThrow()
    await expect(organizePdf(new ArrayBuffer(12), [{page: 1, rotation: 0}])).rejects.toThrow()
  })
})
