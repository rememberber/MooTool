import { useEffect, useRef, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { nativeDesktopApi } from '../../platform/api/nativeDesktopApi'
import type { ScreenPickerFrame } from '../../platform/contracts/nativeDesktop'
import { colorMessages } from './colorMessages'
import './screenColorPicker.css'

interface Preview {
  x: number
  y: number
  hex: string
  rgb: string
}

export function ScreenColorPicker() {
  const { t } = useLocalizedMessages(colorMessages)
  const [frame, setFrame] = useState<ScreenPickerFrame>()
  const [preview, setPreview] = useState<Preview>()
  const pixels = useRef<ImageData>(undefined)
  const finishing = useRef(false)

  function finish(color: string | null): void {
    if (finishing.current) return
    finishing.current = true
    void nativeDesktopApi.finishScreenPicker(color).catch(() => { finishing.current = false })
  }

  useEffect(() => {
    let cancelled = false
    async function load(): Promise<void> {
      const capture = await nativeDesktopApi.getScreenPickerFrame()
      const image = new Image()
      image.src = capture.dataUrl
      await image.decode()
      if (cancelled) return
      const canvas = document.createElement('canvas')
      canvas.width = capture.width
      canvas.height = capture.height
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) throw new Error('Canvas is unavailable')
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      pixels.current = context.getImageData(0, 0, canvas.width, canvas.height)
      setFrame(capture)
    }
    void load().catch(() => { if (!cancelled) finish(null) })
    return () => { cancelled = true; pixels.current = undefined }
  }, [])

  useEffect(() => {
    function keydown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      event.preventDefault()
      finish(null)
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [])

  function colorAt(x: number, y: number): Preview | undefined {
    const image = pixels.current
    if (!image || window.innerWidth <= 0 || window.innerHeight <= 0) return undefined
    const px = Math.max(0, Math.min(image.width - 1, Math.floor(x / window.innerWidth * image.width)))
    const py = Math.max(0, Math.min(image.height - 1, Math.floor(y / window.innerHeight * image.height)))
    const offset = (py * image.width + px) * 4
    const channels = [image.data[offset], image.data[offset + 1], image.data[offset + 2]]
    return { x, y, hex: `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('').toUpperCase()}`, rgb: channels.join(', ') }
  }

  return (
    <main className="screen-color-picker" role="dialog" aria-modal="true" aria-label={t('screen.dialog')}
      onPointerMove={(event) => setPreview(colorAt(event.clientX, event.clientY))}
      onClick={(event) => {
        if (event.button !== 0 || finishing.current) return
        const sample = colorAt(event.clientX, event.clientY)
        if (!sample) return
        event.preventDefault()
        setPreview(sample)
        finish(sample.hex)
      }}
      onContextMenu={(event) => { event.preventDefault(); finish(null) }}>
      {frame && <img src={frame.dataUrl} alt="" draggable={false}
        onLoad={() => { void nativeDesktopApi.screenPickerReady().catch(() => finish(null)) }}
        onError={() => finish(null)} />}
      {frame && preview && <>
        <span className="screen-color-picker__crosshair" style={{ left: preview.x, top: preview.y }} />
        <div className="screen-color-picker__preview" style={{
          left: Math.min(window.innerWidth - 150, Math.max(8, preview.x + 18)),
          top: Math.min(window.innerHeight - 58, Math.max(8, preview.y + 18))
        }}>
          <span className="screen-color-picker__swatch" style={{ background: preview.hex }} />
          <span><strong>{preview.hex}</strong><small>RGB {preview.rgb}</small></span>
        </div>
      </>}
      {frame && <div className="screen-color-picker__hint">
        <strong>{t('screen.instructions')}</strong><span>{t('screen.keys')}</span>
      </div>}
    </main>
  )
}
