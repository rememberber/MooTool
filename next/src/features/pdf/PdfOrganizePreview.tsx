import { getDocument, PDFWorker, type PDFDocumentProxy } from 'pdfjs-dist'
import PdfWorker from 'pdfjs-dist/build/pdf.worker.mjs?worker'
import { useEffect, useCallback, useState } from 'react'
import { useI18n } from '@/shared/i18n/I18nProvider'
import type { PdfOrganizeDocument, PdfOrganizePage } from '@/shared/contracts/pdf'
import '@/features/filePreview/filePreview.css'
import { PdfPage } from '@/features/filePreview/PdfPreview'

export function PdfOrganizePreview({ source, page, onReady }: {
  source: PdfOrganizeDocument
  page: PdfOrganizePage
  onReady: (key: string | null) => void
}) {
  const { t } = useI18n()
  const [loaded, setLoaded] = useState<PDFDocumentProxy | null>(null)
  const [error, setError] = useState(false)
  const key = `${source.token}:${page.page}:${page.rotation}`
  const onRendered = useCallback((ready: boolean) => onReady(ready ? key : null), [onReady, key])
  useEffect(() => {
    let active = true
    const port = new PdfWorker()
    const worker = PDFWorker.create({ port })
    const assets = new URL('./pdfjs/', window.location.href).href
    // PDF.js transfers ownership; retain the original reviewed bytes in state.
    const task = getDocument({ data: Uint8Array.from(source.bytes), worker, cMapUrl: `${assets}cmaps/`, cMapPacked: true,
      standardFontDataUrl: `${assets}standard_fonts/`, wasmUrl: `${assets}wasm/`,
      useWorkerFetch: false, enableXfa: false, maxImageSize: 32_000_000, canvasMaxAreaInBytes: 32_000_000 })
    setLoaded(null); setError(false); onReady(null)
    void worker.promise.catch(() => {})
    void task.promise.then(pdf => {
      if (active) {
        if (pdf.numPages !== source.pageCount) setError(true)
        else setLoaded(pdf)
      }
    }).catch(() => { if (active) setError(true) })
    return () => {
      active = false
      void task.destroy().catch(() => {}).finally(() => { worker.destroy(); port.terminate() })
    }
  }, [source, onReady])
  if (error) return <p className="file-preview-empty" role="alert">{t('filePreview.error.pdf')}</p>
  if (!loaded) return <p className="file-preview-empty" role="status">{t('common.loading')}</p>
  return <PdfPage document={loaded} page={page.page} zoom={1} fitPage rotation={page.rotation} onRendered={onRendered} />
}
