import type { PdfOrganizePage } from '@/shared/contracts/pdf'

export function initialPagePlan(pageCount: number): PdfOrganizePage[] {
  return Array.from({ length: pageCount }, (_, index) => ({ page: index + 1, rotation: 0 }))
}

export function movePage(plan: PdfOrganizePage[], page: number, change: -1 | 1): PdfOrganizePage[] {
  const from = plan.findIndex(item => item.page === page)
  const to = from + change
  if (from < 0 || to < 0 || to >= plan.length) return plan
  const next = [...plan]
  ;[next[from], next[to]] = [next[to], next[from]]
  return next
}

export function rotatePage(plan: PdfOrganizePage[], page: number, change: -90 | 90): PdfOrganizePage[] {
  return plan.map(item => item.page === page
    ? { ...item, rotation: ((item.rotation + change + 360) % 360) as PdfOrganizePage['rotation'] }
    : item)
}

export function removePage(plan: PdfOrganizePage[], page: number): { pages: PdfOrganizePage[]; selected: number } {
  const index = plan.findIndex(item => item.page === page)
  if (plan.length <= 1 || index < 0) return { pages: plan, selected: page }
  const pages = plan.filter(item => item.page !== page)
  return { pages, selected: pages[Math.min(index, pages.length - 1)].page }
}

export function changedPlan(pages: PdfOrganizePage[], sourcePages: number): boolean {
  return pages.length !== sourcePages || pages.some((item, index) => item.page !== index + 1 || item.rotation !== 0)
}
