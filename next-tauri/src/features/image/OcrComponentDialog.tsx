import { useEffect, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { ocrApi } from '../../platform/api/ocrApi'
import type { OcrComponentState } from '../../platform/contracts/ocr'
import { ToolDialog } from '../../shared/ToolDialog'
import { imageMessages } from './imageMessages'

export function OcrComponentDialog({ initial, opener, onClose }: {
  initial: OcrComponentState
  opener: HTMLButtonElement
  onClose: () => void
}) {
  const { t } = useLocalizedMessages(imageMessages)
  const [state, setState] = useState(initial)
  const [requestError, setRequestError] = useState(false)

  useEffect(() => {
    let disposed = false
    const refresh = () => {
      void ocrApi.status().then(({ component }) => {
        if (!disposed && component) setState(component)
      }).catch(() => { if (!disposed) setRequestError(true) })
    }
    refresh()
    const interval = window.setInterval(refresh, 500)
    return () => { disposed = true; window.clearInterval(interval) }
  }, [])

  const downloading = state.status === 'downloading'
  const ready = state.status === 'restart'

  async function download() {
    setRequestError(false)
    setState(value => ({ ...value, status: 'downloading', percent: 0 }))
    try { setState(await ocrApi.downloadComponent()) }
    catch {
      setRequestError(true)
      setState(value => ({ ...value, status: 'error' }))
    }
  }

  return <ToolDialog title={t('ocr.component.title')} closeLabel={t('ocr.close')} onClose={onClose} returnFocusTo={opener} width={480} footer={<>
    <button className="tool-dialog-command" type="button" onClick={onClose}>{t(ready ? 'ocr.component.later' : 'ocr.close')}</button>
    <button className="tool-dialog-command tool-dialog-command--primary" type="button" disabled={downloading} onClick={() => {
      if (ready) void ocrApi.restartForComponent().catch(() => setRequestError(true))
      else void download()
    }}>{t(ready ? 'ocr.component.restart' : downloading ? 'ocr.component.downloading' : 'ocr.component.download')}</button>
  </>}>
    <p>{t('ocr.component.intro', { size: (state.total / 1024 / 1024).toFixed(1) })}</p>
    {downloading && <><progress aria-label={t('ocr.component.downloading')} style={{ width: '100%' }} max={100} value={state.percent} />
      <p role="status">{t('ocr.component.progress', { percent: Math.floor(state.percent) })}</p></>}
    {ready && <p role="status">{t('ocr.component.ready')}</p>}
    {(state.status === 'error' || requestError) && <p className="image-ocr-error" role="alert">{t('ocr.component.error')}</p>}
  </ToolDialog>
}
