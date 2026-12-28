export const organizationMaxBytes = 50 * 1024 * 1024
export const organizationMaxPages = 500
export interface OrganizedPage { page: number; rotation: 0 | 90 | 180 | 270 }

export function originalPages(count: number): OrganizedPage[] {
  if (!Number.isSafeInteger(count) || count < 1 || count > organizationMaxPages) throw new Error('PDF must contain 1–500 pages')
  return Array.from({ length: count }, (_, index) => ({ page: index + 1, rotation: 0 }))
}

export async function organizePdf(bytes: ArrayBuffer, plan: OrganizedPage[]): Promise<Uint8Array> {
  if (bytes.byteLength < 1 || bytes.byteLength > organizationMaxBytes) throw new Error('PDF must be at most 50 MiB')
  const { degrees, PDFDocument } = await import('pdf-lib')
  const source = await PDFDocument.load(bytes)
  const count = originalPages(source.getPageCount()).length
  if (plan.length < 1 || plan.length > count || new Set(plan.map(item => item.page)).size !== plan.length ||
    plan.some(({ page, rotation }) => !Number.isInteger(page) || page < 1 || page > count || ![0, 90, 180, 270].includes(rotation))) {
    throw new Error('Invalid organized PDF pages')
  }
  const output = await PDFDocument.create()
  const pages = await output.copyPages(source, plan.map(item => item.page - 1))
  pages.forEach((page, index) => {
    page.setRotation(degrees((page.getRotation().angle + plan[index]!.rotation) % 360))
    output.addPage(page)
  })
  return output.save()
}
