import { CircleX, Minus, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { pinnedImageToolbarHeight, type PinnedImage } from '@/shared/contracts/images'
import { useI18n } from '@/shared/i18n/I18nProvider'
import './pinnedImageWindow.css'

export function PinnedImageWindow() {
  const { t } = useI18n()
  const [image, setImage] = useState<PinnedImage | null>(null)

  useEffect(() => {
    let active = true
    void window.mootool.getPinnedImage().then(value => { if (active) setImage(value) })
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') void window.mootool.closePinnedImage()
    }
    window.addEventListener('keydown', dismiss)
    return () => {
      active = false
      window.removeEventListener('keydown', dismiss)
    }
  }, [])

  return (
    <main className="pinned-image-window" style={{ gridTemplateRows: `${pinnedImageToolbarHeight}px minmax(0, 1fr)` }}>
      <header className="pinned-image-window__toolbar">
        <span title={image?.name}>{image?.name}</span>
        <button type="button" aria-label={t('image.zoomOut')} title={t('image.zoomOut')} onClick={() => { void window.mootool.zoomPinnedImage(-1) }}><Minus size={14} /></button>
        <button type="button" aria-label={t('image.zoomIn')} title={t('image.zoomIn')} onClick={() => { void window.mootool.zoomPinnedImage(1) }}><Plus size={14} /></button>
        <button className="pinned-image-window__close" type="button" aria-label={t('common.close')} title={t('common.close')} onClick={() => { void window.mootool.closePinnedImage() }}><CircleX size={16} /></button>
      </header>
      <div className="pinned-image-window__preview" onWheel={event => {
        if (event.deltaY !== 0) void window.mootool.zoomPinnedImage(event.deltaY < 0 ? 1 : -1)
      }}>
        {image && <img src={image.dataUrl} alt={image.name} draggable={false} />}
      </div>
    </main>
  )
}
