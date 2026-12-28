import { useEffect, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { PdfPage, usePdfDocument } from '../filePreview/PdfPreview'
import { pdfMessages } from './pdfMessages'
import type { OrganizedPage } from './pageOrganization'
import '../filePreview/filePreview.css'

const visibleCount = 8

export function PdfOrganizer({ file, pages, setPages, reset, onReady }: {
  file: File; pages: OrganizedPage[]; setPages: (pages: OrganizedPage[]) => void; reset: () => void;
  onReady: (ready: boolean) => void
}) {
  const { t } = useLocalizedMessages(pdfMessages)
  const { document, error } = usePdfDocument(file)
  const [selected, setSelected] = useState(0)
  const [batch, setBatch] = useState(0)
  const index = Math.min(selected, pages.length - 1)
  const current = pages[index]!
  const pageBatch = Math.min(batch, Math.floor((pages.length - 1) / visibleCount))
  useEffect(() => { onReady(false) }, [file, current?.page, current?.rotation])
  function move(offset: number) {
    const next = [...pages]
    ;[next[index], next[index + offset]] = [next[index + offset]!, next[index]!]
    setSelected(index + offset)
    setBatch(Math.floor((index + offset) / visibleCount))
    setPages(next)
  }
  return <div className="pdf-organizer">
    <header className="pdf-organizer-header"><strong title={file.name}>{file.name}</strong><span>{t('pages', { count: pages.length })}</span></header>
    <p className="pdf-organizer-note">{t('organize.caveat')}</p>
    {error ? <p role="alert">{t('organize.previewFailed')}</p> : !document ? <p role="status">{t('phase.reading')}</p> :
      <div className="pdf-organizer-layout">
        <div className="pdf-organizer-thumbnails">
          <div className="pdf-organizer-actions">
            <button className="secondary-button" disabled={pageBatch === 0} onClick={() => setBatch(pageBatch - 1)}>{t('organize.previous')}</button>
            <span>{pageBatch + 1}/{Math.ceil(pages.length / visibleCount)}</span>
            <button className="secondary-button" disabled={(pageBatch + 1) * visibleCount >= pages.length} onClick={() => setBatch(pageBatch + 1)}>{t('organize.next')}</button>
          </div>
          <div className="pdf-organizer-grid">{pages.slice(pageBatch * visibleCount, (pageBatch + 1) * visibleCount).map((item, offset) => {
            const position = pageBatch * visibleCount + offset
            return <button key={item.page} type="button" className="pdf-organizer-thumb" aria-pressed={index === position} data-source-page={item.page} onClick={() => setSelected(position)}>
              <PdfPage document={document} page={item.page} rotation={item.rotation} thumbnail />
              <span>{t('organize.position', { position: position + 1, original: item.page })}</span>
            </button>
          })}</div>
        </div>
        <div className="pdf-organizer-main">
          <div className="pdf-organizer-actions">
            <button type="button" className="secondary-button" disabled={index === 0} onClick={() => move(-1)}>{t('action.moveUp')}</button>
            <button type="button" className="secondary-button" disabled={index === pages.length - 1} onClick={() => move(1)}>{t('action.moveDown')}</button>
            <button type="button" className="secondary-button" onClick={() => setPages(pages.map((item, i) => i === index ? { ...item, rotation: (item.rotation + 90) % 360 as OrganizedPage['rotation'] } : item))}>{t('organize.rotate')}</button>
            <button type="button" className="secondary-button" disabled={pages.length === 1} onClick={() => { setPages(pages.filter((_, i) => i !== index)); setSelected(Math.min(index, pages.length - 2)) }}>{t('action.remove')}</button>
            <button type="button" className="secondary-button" onClick={() => { reset(); setSelected(0); setBatch(0) }}>{t('organize.restore')}</button>
          </div>
          <span>{t('organize.position', { position: index + 1, original: current.page })} · {current.rotation}°</span>
          <PdfPage key={current.page} document={document} page={current.page} rotation={current.rotation} onRendered={onReady} />
        </div>
      </div>}
  </div>
}
