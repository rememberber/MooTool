import { useState, type ReactNode } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import type { ImageAssetSummary, ImageVectorizeOptions } from '../../platform/contracts/image'
import { ToolDialog } from '../../shared/ToolDialog'
import { imageMessages } from './imageMessages'
import {
  ImageToolError, resizeGeometry, type CompressOptions, type ImageFormat, type ImageOutputMode,
  type ResizeImageOptions, type WatermarkOptions
} from './imageTools'

interface BatchProps {
  open: boolean
  busy: boolean
  count: number
  onClose(): void
}

type ProcessingProps<T> = BatchProps & {
  onConfirm(options: T, mode: ImageOutputMode): void
}

function OptionsDialog({ title, width, count, busy, valid = true, action, onClose, onConfirm, children }: {
  title: string
  width: number
  count: number
  busy: boolean
  valid?: boolean
  action?: string
  onClose(): void
  onConfirm(): void
  children: ReactNode
}) {
  const { t } = useLocalizedMessages(imageMessages)
  return (
    <ToolDialog title={title} width={width} closeLabel={t('dialog.close')} onClose={onClose} footer={<>
      <button className="tool-dialog-command" type="button" disabled={busy} onClick={onClose}>{t('dialog.cancel')}</button>
      <button className="tool-dialog-command tool-dialog-command--primary" type="button"
        disabled={busy || !count || !valid} onClick={onConfirm}>{action ?? t('batch.start')}</button>
    </>}>
      <div className="image-options">
        <p>{t('batch.selected', { count })}</p>
        {children}
      </div>
    </ToolDialog>
  )
}

function OutputMode({ value, onChange }: { value: ImageOutputMode; onChange(mode: ImageOutputMode): void }) {
  const { t } = useLocalizedMessages(imageMessages)
  return (
    <fieldset className="image-output-mode">
      <legend>{t('output.mode')}</legend>
      {(['keep', 'overwrite'] as const).map(mode => (
        <label key={mode}>
          <input type="radio" name="image-output-mode" value={mode} checked={value === mode} onChange={() => onChange(mode)} />
          {t(`output.${mode}`)}
        </label>
      ))}
    </fieldset>
  )
}

function OutputFormat({ value, onChange, auto }: { value: ImageFormat; onChange(format: ImageFormat): void; auto: string }) {
  const { t } = useLocalizedMessages(imageMessages)
  return (
    <label><span>{t('compress.format')}</span>
      <select aria-label={t('compress.format')} value={value} onChange={event => onChange(event.target.value as ImageFormat)}>
        <option value="auto">{auto}</option><option value="png">PNG</option><option value="jpeg">JPEG</option>
      </select>
    </label>
  )
}

const presets = { small: [640, 480], medium: [1280, 720], large: [1920, 1080] } as const
type Preset = keyof typeof presets | 'custom'

export function ImageResizeDialog({ open, busy, names, assets, onClose, onConfirm }:
  Omit<ProcessingProps<ResizeImageOptions>, 'count'> & { names: string[]; assets: ImageAssetSummary[] }) {
  const { t } = useLocalizedMessages(imageMessages)
  const [preset, setPreset] = useState<Preset>('medium')
  const [width, setWidth] = useState('1280')
  const [height, setHeight] = useState('720')
  const [fit, setFit] = useState<ResizeImageOptions['fit']>('fit')
  const [shrinkOnly, setShrinkOnly] = useState(true)
  const [format, setFormat] = useState<ImageFormat>('auto')
  const [mode, setMode] = useState<ImageOutputMode>('keep')
  if (!open) return null

  function selectPreset(value: Preset) {
    setPreset(value)
    if (value !== 'custom') {
      setWidth(String(presets[value][0]))
      setHeight(String(presets[value][1]))
    }
  }

  const options: ResizeImageOptions = {
    width: width === '' ? null : Number(width), height: height === '' ? null : Number(height), fit, shrinkOnly, format
  }
  const byName = new Map(assets.map(asset => [asset.name, asset]))
  const rows = names.map(name => {
    const asset = byName.get(name)
    if (!asset) return { name, error: t('error.imageRead') }
    try {
      return { name, asset, output: resizeGeometry(asset.width, asset.height, options) }
    } catch (cause) {
      return { name, asset, error: t(cause instanceof ImageToolError && cause.code === 'resizeTooLarge' ? 'error.resizeTooLarge' : 'error.resizeInvalid') }
    }
  })
  const error = rows.find(row => row.error)?.error

  return (
    <OptionsDialog title={t('panel.resize')} width={720} count={rows.length} busy={busy} valid={!error}
      onClose={onClose} onConfirm={() => onConfirm(options, mode)}>
      <div className="image-option-grid image-resize-dimensions">
        <label><span>{t('resize.preset')}</span>
          <select aria-label={t('resize.preset')} value={preset} onChange={event => selectPreset(event.target.value as Preset)}>
            {(['small', 'medium', 'large'] as const).map(id =>
              <option key={id} value={id}>{t(`resize.${id}`)} · {presets[id].join(' × ')}</option>)}
            <option value="custom">{t('resize.custom')}</option>
          </select>
        </label>
        <label><span>{t('resize.width')}</span>
          <input type="number" min={1} max={16384} step={1} placeholder={t('resize.auto')} value={width}
            onChange={event => { setWidth(event.target.value); setPreset('custom') }} />
        </label>
        <label><span>{t('resize.height')}</span>
          <input type="number" min={1} max={16384} step={1} placeholder={t('resize.auto')} value={height}
            onChange={event => { setHeight(event.target.value); setPreset('custom') }} />
        </label>
      </div>
      <p>{t('resize.dimensionsHint')}</p>
      <div className="image-option-grid image-resize-mode-grid">
        <label><span>{t('resize.mode')}</span>
          <select aria-label={t('resize.mode')} value={fit} onChange={event => setFit(event.target.value as ResizeImageOptions['fit'])}>
            <option value="fit">{t('resize.fit')}</option><option value="fill">{t('resize.fill')}</option>
            <option value="stretch">{t('resize.stretch')}</option>
          </select>
        </label>
        <OutputFormat value={format} onChange={setFormat} auto={t('resize.formatAuto')} />
      </div>
      <label className="image-checkbox-row">
        <input type="checkbox" checked={shrinkOnly} onChange={event => setShrinkOnly(event.target.checked)} />{t('resize.shrinkOnly')}
      </label>
      <p>{t(`resize.${fit}Hint`)}</p>
      {fit === 'fill' && shrinkOnly && <p>{t('resize.shrinkFillHint')}</p>}
      <OutputMode value={mode} onChange={setMode} />
      <p>{t('resize.libraryHint')}</p>
      <div className="image-resize-preview" role="region" aria-label={t('resize.preview')} tabIndex={0}>
        <table>
          <caption>{t('resize.preview')}</caption>
          <thead><tr><th>{t('resize.file')}</th><th>{t('resize.source')}</th><th>{t('resize.output')}</th></tr></thead>
          <tbody>{rows.map(({ name, asset, output }) => (
            <tr key={name}>
              <td title={name}>{name}</td>
              <td>{asset ? `${asset.width} × ${asset.height}` : '—'}</td>
              <td>{output ? `${output.width} × ${output.height}` : '—'}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {error && <p className="image-processing-error" role="alert">{error}</p>}
    </OptionsDialog>
  )
}

export function ImageCompressDialog({ open, busy, count, onClose, onConfirm }: ProcessingProps<CompressOptions>) {
  const { t } = useLocalizedMessages(imageMessages)
  const [quality, setQuality] = useState(80)
  const [scale, setScale] = useState(100)
  const [format, setFormat] = useState<ImageFormat>('auto')
  const [mode, setMode] = useState<ImageOutputMode>('keep')
  if (!open) return null
  return (
    <OptionsDialog title={t('panel.compress')} width={520} count={count} busy={busy} onClose={onClose}
      onConfirm={() => onConfirm({ quality: quality / 100, scale: scale / 100, format }, mode)}>
      <label><span>{t('compress.quality')} · {quality}%</span>
        <input type="range" min={10} max={100} value={quality} onChange={event => setQuality(Number(event.target.value))} />
      </label>
      <label><span>{t('compress.scale')} · {scale}%</span>
        <input type="range" min={10} max={100} value={scale} onChange={event => setScale(Number(event.target.value))} />
      </label>
      <OutputFormat value={format} onChange={setFormat} auto={t('compress.auto')} />
      <OutputMode value={mode} onChange={setMode} />
    </OptionsDialog>
  )
}

export function ImageWatermarkDialog({ open, busy, count, onClose, onConfirm }: ProcessingProps<WatermarkOptions>) {
  const { t } = useLocalizedMessages(imageMessages)
  const [text, setText] = useState('MooTool')
  const [opacity, setOpacity] = useState(50)
  const [position, setPosition] = useState<WatermarkOptions['position']>('bottom-right')
  const [fontSize, setFontSize] = useState<WatermarkOptions['fontSize']>('auto')
  const [color, setColor] = useState('#FFFFFF')
  const [diagonal, setDiagonal] = useState(false)
  const [mode, setMode] = useState<ImageOutputMode>('keep')
  if (!open) return null
  return (
    <OptionsDialog title={t('panel.watermark')} width={540} count={count} busy={busy} valid={Boolean(text.trim())}
      onClose={onClose} onConfirm={() => onConfirm({ text, opacity: opacity / 100, position, fontSize, color, diagonal }, mode)}>
      <label><span>{t('watermark.text')}</span><input value={text} onChange={event => setText(event.target.value)} /></label>
      <label><span>{t('watermark.opacity')} · {opacity}%</span>
        <input type="range" min={5} max={100} value={opacity} onChange={event => setOpacity(Number(event.target.value))} />
      </label>
      <div className="image-option-grid">
        <label><span>{t('watermark.position')}</span>
          <select value={position} onChange={event => setPosition(event.target.value as WatermarkOptions['position'])}>
            <option value="bottom-right">{t('watermark.bottomRight')}</option><option value="bottom-left">{t('watermark.bottomLeft')}</option>
            <option value="top-right">{t('watermark.topRight')}</option><option value="top-left">{t('watermark.topLeft')}</option>
            <option value="center">{t('watermark.center')}</option><option value="tile">{t('watermark.tile')}</option>
          </select>
        </label>
        <label><span>{t('watermark.fontSize')}</span>
          <select value={fontSize} onChange={event => setFontSize(event.target.value as WatermarkOptions['fontSize'])}>
            {(['auto', 'small', 'medium', 'large'] as const).map(size => <option key={size} value={size}>{t(`watermark.font.${size}`)}</option>)}
          </select>
        </label>
        <label><span>{t('watermark.color')}</span><input type="color" value={color} onChange={event => setColor(event.target.value)} /></label>
      </div>
      <label className="image-checkbox-row">
        <input type="checkbox" checked={diagonal} onChange={event => setDiagonal(event.target.checked)} />{t('watermark.diagonal')}
      </label>
      <OutputMode value={mode} onChange={setMode} />
    </OptionsDialog>
  )
}

export function ImageSvgDialog({ open, busy, count, onClose, onConfirm }: BatchProps & { onConfirm(options: ImageVectorizeOptions): void }) {
  const { t } = useLocalizedMessages(imageMessages)
  const [preset, setPreset] = useState<ImageVectorizeOptions['preset']>('poster')
  const [colors, setColors] = useState('16')
  const [detail, setDetail] = useState<ImageVectorizeOptions['detail']>('medium')
  const [speckles, setSpeckles] = useState('8')
  if (!open) return null
  const colorCount = preset === 'bw' ? 2 : Number(colors)
  const filterSpeckle = Number(speckles)
  const validColors = Number.isInteger(colorCount) && colorCount >= 2 && colorCount <= 64
  const validSpeckles = speckles !== '' && Number.isInteger(filterSpeckle) && filterSpeckle >= 0 && filterSpeckle <= 128
  return (
    <OptionsDialog title={t('panel.svg')} width={540} count={count} busy={busy} valid={validColors && validSpeckles} action={t('svg.start')}
      onClose={onClose} onConfirm={() => onConfirm({ preset, colorCount, detail, filterSpeckle })}>
      <div className="image-option-grid image-svg-options">
        <label><span>{t('svg.preset')}</span>
          <select value={preset} onChange={event => setPreset(event.target.value as ImageVectorizeOptions['preset'])}>
            <option value="poster">{t('svg.poster')}</option><option value="photo">{t('svg.photo')}</option><option value="bw">{t('svg.bw')}</option>
          </select>
        </label>
        <label><span>{t('svg.colors')}</span>
          <input type="number" min={2} max={64} disabled={preset === 'bw'} value={preset === 'bw' ? '2' : colors}
            aria-invalid={!validColors} onChange={event => setColors(event.target.value)} />
        </label>
        <label><span>{t('svg.detail')}</span>
          <select value={detail} onChange={event => setDetail(event.target.value as ImageVectorizeOptions['detail'])}>
            <option value="low">{t('svg.low')}</option><option value="medium">{t('svg.medium')}</option><option value="high">{t('svg.high')}</option>
          </select>
        </label>
        <label><span>{t('svg.speckle')}</span>
          <input type="number" min={0} max={128} value={speckles}
            aria-invalid={!validSpeckles} onChange={event => setSpeckles(event.target.value)} />
        </label>
      </div>
      <p>{t('svg.hint')}</p>
      {(!validColors || !validSpeckles) && <p className="image-processing-error" role="alert">{t('error.vectorOptions')}</p>}
    </OptionsDialog>
  )
}
