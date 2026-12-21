import { Minus, Plus, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { PinnedImage } from '../../platform/contracts/image'
import { errorMessage } from '../../shared/errors'
import { imageApi } from '../../platform/api/imageApi'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { imageMessages } from './imageMessages'
import './pinnedImageWindow.css'

export function PinnedImageWindow() {
  const { t } = useLocalizedMessages(imageMessages)
  const [image, setImage] = useState<PinnedImage | null>(null)

  useEffect(() => {
    let active = true
    void imageApi.getPinnedImage().then(value => { if (active) setImage(value) }).catch(() => undefined)
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      void imageApi.closePinnedImage().catch(() => undefined)
    }
    window.addEventListener('keydown', dismiss)
    return () => {
      active = false
      window.removeEventListener('keydown', dismiss)
    }
  }, [])

  function zoom(direction: -1 | 1) {
    void imageApi.zoomPinnedImage(direction).catch((cause: unknown) => {
      errorMessage(cause, 'image.pin.zoom')
    })
  }

  return (
    <main className="pinned-image-window">
      <header className="pinned-image-window__toolbar" onMouseDown={(event) => {
        if (event.button === 0 && !(event.target as HTMLElement).closest('button')) void imageApi.dragPinnedImage().catch(() => undefined)
      }}>
        <span title={image?.name}>{image?.name}</span>
        <button type="button" data-image-action="zoom-out" aria-label={t('action.zoomOut')} title={t('action.zoomOut')} onClick={() => zoom(-1)}><Minus size={14} /></button>
        <button type="button" data-image-action="zoom-in" aria-label={t('action.zoomIn')} title={t('action.zoomIn')} onClick={() => zoom(1)}><Plus size={14} /></button>
        <button className="pinned-image-window__close" type="button" aria-label={t('pin.close')} title={t('pin.close')} onClick={() => { void imageApi.closePinnedImage().catch(() => undefined) }}><X size={15} /></button>
      </header>
      <div className="pinned-image-window__preview" onWheel={event => {
        if (event.deltaY !== 0) zoom(event.deltaY < 0 ? 1 : -1)
      }}>
        {image && <img src={image.dataUrl} alt={image.name} draggable={false}
          onLoad={() => { void imageApi.pinnedImageReady().catch(() => undefined) }}
          onError={() => { void imageApi.closePinnedImage().catch(() => undefined) }} />}
      </div>
    </main>
  )
}
