import { ArrowDown, ArrowUp, RotateCcw, RotateCw, Trash2, FilePlus2, Undo2 } from 'lucide-react'
import { lazy, Suspense } from 'react'
import type { PdfOrganizeDocument, PdfOrganizePage } from '@/shared/contracts/pdf'
import { useI18n } from '@/shared/i18n/I18nProvider'
import { changedPlan, initialPagePlan, movePage, removePage, rotatePage } from './pdfOrganizePlan'

const PdfOrganizePreview = lazy(() => import('./PdfOrganizePreview').then(module => ({ default: module.PdfOrganizePreview })))

export function PdfOrganizePanel({ source, plan, selected, setPlan, setSelected, onPreviewReady, onOpen, busy }: {
  source: PdfOrganizeDocument | null
  plan: PdfOrganizePage[]
  selected: number
  setPlan: (pages: PdfOrganizePage[]) => void
  setSelected: (page: number) => void
  onPreviewReady: (key: string | null) => void
  onOpen: () => void
  busy: boolean
}) {
  const { t } = useI18n()
  const index = plan.findIndex(item => item.page === selected)
  const page = plan[index]
  if (!source || !page) return <div className="pdf-organizer-empty">
    <FilePlus2 size={28} aria-hidden="true" />
    <strong>{t('pdf.organize.empty')}</strong>
    <p>{t('pdf.organize.limits')}</p>
    <button className="dialog-button" type="button" disabled={busy} onClick={onOpen}><FilePlus2 size={14} />{t('pdf.chooseEmpty')}</button>
  </div>
  return <div className="pdf-organizer">
    <div className="pdf-organizer-heading">
      <strong title={source.name}>{source.name}</strong>
      <span>{t('pdf.organize.count', { count: String(plan.length), total: String(source.pageCount) })}</span>
      <button className="toolbar-button" type="button" disabled={busy || !changedPlan(plan, source.pageCount)} onClick={() => {
        setPlan(initialPagePlan(source.pageCount)); setSelected(1)
      }}><Undo2 size={14} />{t('pdf.organize.reset')}</button>
    </div>
    <div className="pdf-organizer-body">
      <div className="pdf-organizer-list" aria-label={t('pdf.organize.order')}>
        {plan.map((item, position) => <button key={item.page} className={`pdf-organizer-item ${item.page === selected ? 'pdf-organizer-item--active' : ''}`}
          type="button" disabled={busy} aria-pressed={item.page === selected}
          aria-label={t('pdf.organize.pageDescription', { position: String(position + 1), page: String(item.page), rotation: String(item.rotation) })}
          onClick={() => setSelected(item.page)}>
          <strong>{position + 1}</strong><span>{t('pdf.organize.sourcePage', { page: String(item.page) })}</span><small>+{item.rotation}°</small>
        </button>)}
      </div>
      <div className="pdf-organizer-review">
        <div className="pdf-organizer-actions">
          <button className="toolbar-button toolbar-button--icon" title={t('pdf.organize.up')} aria-label={t('pdf.organize.up')} type="button" disabled={busy || index <= 0} onClick={() => setPlan(movePage(plan, selected, -1))}><ArrowUp size={15} /></button>
          <button className="toolbar-button toolbar-button--icon" title={t('pdf.organize.down')} aria-label={t('pdf.organize.down')} type="button" disabled={busy || index >= plan.length - 1} onClick={() => setPlan(movePage(plan, selected, 1))}><ArrowDown size={15} /></button>
          <button className="toolbar-button toolbar-button--icon" title={t('pdf.organize.rotateLeft')} aria-label={t('pdf.organize.rotateLeft')} type="button" disabled={busy} onClick={() => setPlan(rotatePage(plan, selected, -90))}><RotateCcw size={15} /></button>
          <button className="toolbar-button toolbar-button--icon" title={t('pdf.organize.rotateRight')} aria-label={t('pdf.organize.rotateRight')} type="button" disabled={busy} onClick={() => setPlan(rotatePage(plan, selected, 90))}><RotateCw size={15} /></button>
          <button className="toolbar-button" type="button" aria-label={t('pdf.organize.remove')} disabled={busy || plan.length <= 1} onClick={() => {
            const next = removePage(plan, selected); setPlan(next.pages); setSelected(next.selected)
          }}><Trash2 size={14} />{t('pdf.organize.remove')}</button>
          <small>{t('pdf.organize.pageDescription', { position: String(index + 1), page: String(page.page), rotation: String(page.rotation) })}</small>
        </div>
        <Suspense fallback={<p className="file-preview-empty" role="status">{t('common.loading')}</p>}>
          <PdfOrganizePreview key={source.token} source={source} page={page} onReady={onPreviewReady} />
        </Suspense>
      </div>
    </div>
    <p className="pdf-organizer-note">{t('pdf.organize.note')}</p>
  </div>
}
