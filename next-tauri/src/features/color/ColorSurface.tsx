import {
  ArrowLeftRight,
  BookMarked,
  Check,
  CheckCircle2,
  Clipboard,
  Contrast,
  Copy,
  Dices,
  History,
  Star,
  Monitor,
  Palette,
  Pipette,
  TriangleAlert,
  X
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  useLocalizedMessages,
  type LocalizedMessageKey,
  type MessageValues
} from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { localDataApi } from '../../platform/api/localDataApi'
import { imageApi } from '../../platform/api/imageApi'
import { nativeDesktopApi } from '../../platform/api/nativeDesktopApi'
import type { ImageAsset } from '../../platform/contracts/image'
import { contentFingerprint } from '../../shared/fingerprint'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { FuncHistoryDialog } from '../history/FuncHistoryDialog'
import { useOperationHistory } from '../history/useOperationHistory'
import { useOperationRestore } from '../history/operationRestore'
import { ColorFavoritesDialog } from './ColorFavoritesDialog'
import {
  applyColorOperation,
  bestTextColor,
  ColorToolError,
  type ColorOperation,
  colorFormats,
  colorThemes,
  contrastRatio,
  createColorScale,
  parseHexColor,
  randomColor,
  rgbToHex,
  standardColors
} from './colorTools'
import { claimScreenAction, subscribeScreenAction } from '../../app/screenTrayAction'
import { colorMessages } from './colorMessages'

type ColorMessageKey = LocalizedMessageKey<typeof colorMessages>
type Notice = { key: ColorMessageKey; values?: MessageValues } | { raw: string }

class ColorLocalizedError extends Error {
  constructor(readonly key: ColorMessageKey, readonly values?: MessageValues) {
    super(key)
  }
}

export function ColorSurface() {
  const { t } = useLocalizedMessages(colorMessages)
  const [hex, setHex] = useState('#DE8F7D')
  const [contrastHex, setContrastHex] = useState('#4F83CC')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [favoriteMode, setFavoriteMode] = useState<'save' | 'manage' | null>(null)
  const [notice, setNotice] = useState<Notice>({ key: 'notice.ready' })
  const [failed, setFailed] = useState(false)
  const [copied, setCopied] = useState('')
  const [sampling, setSampling] = useState(false)
  const [screenAssets, setScreenAssets] = useState<ImageAsset[]>([])
  const [themeId, setThemeId] = useState<(typeof colorThemes)[number]['id']>('default')
  const [operation, setOperation] = useState<ColorOperation>('average')
  const parsed = useMemo(() => {
    try {
      return parseHexColor(hex)
    } catch {
      return parseHexColor('#2F6FED')
    }
  }, [hex])
  const comparison = useMemo(() => {
    try {
      return parseHexColor(contrastHex)
    } catch {
      return parseHexColor('#FFFFFF')
    }
  }, [contrastHex])
  const formats = useMemo(() => colorFormats(parsed), [parsed])
  const scale = useMemo(() => createColorScale(parsed), [parsed])
  const ratio = useMemo(() => contrastRatio(parsed, comparison), [comparison, parsed])
  const selectedTheme = colorThemes.find((theme) => theme.id === themeId) ?? colorThemes[0]
  const themeShades = selectedTheme.shades
  const noticeText = 'raw' in notice ? notice.raw : t(notice.key, notice.values)
  const session = useMemo(() => ({
    digest: JSON.stringify({
      hexHash: contentFingerprint(hex),
      contrastHash: contentFingerprint(contrastHex),
      ratio: ratio.toFixed(2)
    }),
    summary: t('session.summary', { color: formats.hex, ratio: ratio.toFixed(2) })
  }), [contrastHex, formats.hex, hex, ratio, t])
  const { sessionId, reportError } = useToolSessionReport('color', session.digest, session.summary)
  const recordOperation = useOperationHistory('color')
  useOperationRestore('color', (entry) => {
    try {
      const value = JSON.parse(entry.inputText) as { hex?: string; contrastHex?: string }
      if (value.hex) setHex(value.hex)
      if (value.contrastHex) setContrastHex(value.contrastHex)
    } catch { setHex(entry.outputText || entry.inputText) }
    setFailed(false)
  })

  function updateHex(value: string, historySummary?: string): void {
    const before = formats.hex
    setHex(value.toUpperCase())
    try {
      const next = rgbToHex(parseHexColor(value))
      succeed('notice.updated')
      if (historySummary) {
        void localDataApi.saveFuncHistory({
          funcType: 'colorBoard',
          summary: historySummary,
          inputText: before,
          outputText: next,
          extraData: historySummary
        })
      }
    } catch (cause) {
      fail(cause)
    }
  }

  async function copy(value: string): Promise<void> {
    try {
      await clipboardApi.writeText(value)
      setCopied(value)
      succeed('notice.copied', { value })
      window.setTimeout(() => setCopied(''), 1200)
    } catch {
      failMessage('error.copy')
    }
  }

  function randomize(): void {
    const value = randomColor()
    setHex(value)
    succeed('notice.random', { value })
    recordOperation(t('action.random'), value, 'success', {
      inputText: JSON.stringify({ hex, contrastHex }), outputText: value, metadata: { source: 'random' }
    })
  }

  function selectLibraryColor(value: string, comparisonTarget = false): void {
    if (comparisonTarget) {
      setContrastHex(value)
      succeed('notice.comparisonUpdated', { value })
    } else {
      updateHex(value, t('history.select'))
    }
  }

  function runColorOperation(): void {
    const value = rgbToHex(applyColorOperation(operation, parsed, comparison))
    setHex(value)
    succeed('notice.operationApplied', { operation: t(`operation.${operation}`), value })
    void localDataApi.saveFuncHistory({
      funcType: 'colorBoard',
      summary: t(`operation.${operation}`),
      inputText: `${formats.hex} / ${colorFormats(comparison).hex}`,
      outputText: value,
      extraData: operation
    })
    recordOperation(t(`operation.${operation}`), value, 'success', {
      inputText: JSON.stringify({ hex, contrastHex, operation }), outputText: value,
      metadata: { operation, secondary: contrastHex }
    })
  }

  function swapColors(): void {
    const nextPrimary = colorFormats(comparison).hex
    const nextComparison = formats.hex
    setHex(nextPrimary)
    setContrastHex(nextComparison)
    succeed('notice.swapped')
    void localDataApi.saveFuncHistory({
      funcType: 'colorBoard',
      summary: t('history.swap'),
      inputText: `${formats.hex} / ${colorFormats(comparison).hex}`,
      outputText: `${nextPrimary} / ${nextComparison}`,
      extraData: 'swap'
    })
  }

  async function sampleScreen(): Promise<void> {
    setSampling(true)
    succeed('notice.capturing')
    try {
      let value: string
      if (window.__TAURI_INTERNALS__) {
        const result = await nativeDesktopApi.captureDisplays()
        const captured = await Promise.all(result.assets.map((asset) => imageApi.read(asset.name)))
        setScreenAssets(captured)
        succeed('notice.displaysCaptured', { count: captured.length })
        return
      } else {
        const EyeDropper = (window as typeof window & {
          EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> }
        }).EyeDropper
        if (!EyeDropper) throw new ColorLocalizedError('error.eyeDropper')
        value = (await new EyeDropper().open()).sRGBHex
      }
      updateHex(value, t('history.picker'))
      succeed('notice.screenColor', { value: value.toUpperCase() })
    } catch (cause) {
      fail(cause)
    } finally {
      setSampling(false)
    }
  }

  const sampleScreenRef = useRef(sampleScreen)
  sampleScreenRef.current = sampleScreen
  useEffect(() => subscribeScreenAction((request) => {
    if (request.kind !== 'color' || !claimScreenAction(request)) return
    void sampleScreenRef.current()
  }), [])

  async function closeScreenPicker() {
    const names = screenAssets.map((asset) => asset.name)
    setScreenAssets([])
    try {
      if (names.length) await imageApi.delete(names)
      succeed('notice.cancelled')
    } catch (cause) {
      fail(cause)
    }
  }

  async function confirmScreenColor(sample: ScreenPixelSample) {
    const names = screenAssets.map((asset) => asset.name)
    setScreenAssets([])
    try {
      if (names.length) await imageApi.delete(names)
      updateHex(sample.hex, t('history.picker'))
      succeed('notice.screenColorPosition', { value: sample.hex, x: sample.x, y: sample.y })
      recordOperation(t('action.pickScreen'), `${sample.hex} · ${sample.x},${sample.y}`, 'success', {
        inputText: JSON.stringify({ hex, contrastHex }), outputText: sample.hex,
        metadata: { source: 'screen', x: sample.x, y: sample.y }
      })
    } catch (cause) {
      fail(cause)
    }
  }

  function succeed(key: ColorMessageKey, values?: MessageValues) { setNotice({ key, values }); setFailed(false) }
  function failMessage(key: ColorMessageKey, values?: MessageValues) { setNotice({ key, values }); setFailed(true) }
  function fail(cause: unknown) {
    if (cause instanceof ColorToolError) setNotice({ key: 'error.invalidHex' })
    else if (cause instanceof ColorLocalizedError) setNotice({ key: cause.key, values: cause.values })
    else setNotice({ raw: cause instanceof Error ? cause.message : String(cause) })
    setFailed(true)
  }

  return (
    <main className="utility-workbench color-workbench">
      <header className="utility-header">
        <h1 className="visually-hidden">{t('title')}</h1>
        <span className="utility-session">{t('session.label')} <code>{sessionId}</code></span>
      </header>

      <ResizableColumns id="color-board" className="color-grid" initialPrimary={0.34} defaultSizes={[0.34, 0.66]} minPrimary={240} minSecondary={420}>
        <div className="color-current-panel">
        <section className="color-hero-card">
          <div className="color-hero" style={{ background: formats.hex, color: bestTextColor(parsed) }}>
            <Palette />
            <strong>{formats.hex}</strong>
            <span>{t('hero.subtitle')}</span>
          </div>
          <div className="color-picker-row">
            <input
              aria-label={t('picker.label')}
              type="color"
              value={formats.hex.slice(0, 7)}
              onChange={(event) => updateHex(event.target.value, t('history.freePick'))}
            />
            <label>HEX
              <input value={hex} onChange={(event) => updateHex(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') updateHex(hex, t('history.input')) }} />
            </label>
            <button className="secondary-button" type="button" onClick={randomize}><Dices />{t('action.random')}</button>
            <button className="toolbar-button" type="button" onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true })
              setFavoriteMode('save')
            }}><Star size={14} />{t('action.favorite')}</button>
            <button className="toolbar-button" type="button" onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true })
              setFavoriteMode('manage')
            }}><BookMarked size={14} />{t('action.favorites')}</button>
            <button className="toolbar-button" type="button" onClick={() => setHistoryOpen(true)}><History size={14} />{t('action.history')}</button>
            <button className="secondary-button" type="button" disabled={sampling} onClick={() => void sampleScreen()}>
              <Pipette />{t(sampling ? 'action.waiting' : 'action.pickScreen')}
            </button>
          </div>
        </section>

        <section className="color-format-card">
          <header><strong>{t('formats.title')}</strong><span>{t('formats.copyHint')}</span></header>
          {Object.entries(formats).map(([name, value]) => (
            <button type="button" key={name} onClick={() => void copy(value)}>
              <span>{name.toUpperCase()}</span>
              <code>{value}</code>
              {copied === value ? <Check /> : <Copy />}
            </button>
          ))}
        </section>

        <section className="color-contrast-card">
          <header><Contrast /><strong>{t('contrast.title')}</strong></header>
          <div
            className="color-contrast-preview"
            style={{ background: colorFormats(comparison).hex, color: formats.hex }}
          >
            MooTool Aa
          </div>
          <div className="color-contrast-controls">
            <label>{t('contrast.foreground')} <code>{formats.hex}</code></label>
            <label>{t('contrast.background')}
              <input
                type="color"
                value={colorFormats(comparison).hex}
                onChange={(event) => setContrastHex(event.target.value.toUpperCase())}
              />
              <input value={contrastHex} onChange={(event) => setContrastHex(event.target.value.toUpperCase())} />
            </label>
          </div>
          <div className="color-contrast-score">
            <strong>{ratio.toFixed(2)}:1</strong>
            <Badge pass={ratio >= 4.5} label={t('contrast.aaText')} />
            <Badge pass={ratio >= 3} label={t('contrast.aaLarge')} />
            <Badge pass={ratio >= 7} label={t('contrast.aaaText')} />
          </div>
        </section>
        </div>
        <div className="color-palette-panel">
        <section className="color-scale-card">
          <header><strong>{t('scale.title')}</strong><span>96 → 12% lightness</span></header>
          <div className="color-scale">
            {scale.map((value, index) => (
              <button
                type="button"
                key={`${value}-${index}`}
                style={{ background: value, color: bestTextColor(parseHexColor(value)) }}
                onClick={() => void copy(value)}
                title={t('action.copyColor', { value })}
              >
                <span>{(index + 1) * 100}</span>
                <code>{value}</code>
              </button>
            ))}
          </div>
        </section>

        <section className="color-library-card">
          <header>
            <div><Palette /><strong>{t('library.title')}</strong></div>
            <label>{t('library.theme')}
              <select value={themeId} onChange={(event) => setThemeId(event.target.value as typeof themeId)}>
                {colorThemes.map((theme) => <option key={theme.id} value={theme.id}>{t(`theme.${theme.id}`)}</option>)}
              </select>
            </label>
            <span>{t('library.hint')}</span>
          </header>
          <div className="color-library-main" aria-label={t('library.standard')}>
            {standardColors.map((value) => (
              <button
                type="button"
                key={value}
                className={value === formats.hex || value === colorFormats(comparison).hex ? 'color-library-swatch color-library-swatch--active' : 'color-library-swatch'}
                style={{ background: value }}
                title={t('library.select', { value })}
                aria-label={t('library.select', { value })}
                onClick={(event) => selectLibraryColor(value, event.shiftKey)}
              />
            ))}
          </div>
          <div className="color-library-main" aria-label={t('library.mainColors')}>
            {selectedTheme.main.map((value) => (
              <button
                type="button"
                key={value}
                className={value === formats.hex || value === colorFormats(comparison).hex ? 'color-library-swatch color-library-swatch--active' : 'color-library-swatch'}
                style={{ background: value }}
                title={t('library.select', { value })}
                aria-label={t('library.select', { value })}
                onClick={(event) => selectLibraryColor(value, event.shiftKey)}
              />
            ))}
          </div>
          <div className="color-library-shades" aria-label={t('library.shades')}>
            {themeShades.flatMap((column, columnIndex) => column.map((value, shadeIndex) => (
              <button
                type="button"
                key={`${columnIndex}-${shadeIndex}-${value}`}
                style={{ background: value }}
                title={t('library.select', { value })}
                aria-label={t('library.select', { value })}
                onClick={(event) => selectLibraryColor(value, event.shiftKey)}
              />
            )))}
          </div>
          <div className="color-operation-bar">
            <span className="color-operation-preview" style={{ background: formats.hex }}><code>{formats.hex}</code></span>
            <select aria-label={t('operation.label')} value={operation} onChange={(event) => setOperation(event.target.value as ColorOperation)}>
              {(['invert', 'intersect', 'add', 'difference', 'average'] as ColorOperation[]).map((item) => <option key={item} value={item}>{t(`operation.${item}`)}</option>)}
            </select>
            <button type="button" className="secondary-button" onClick={runColorOperation}>{t('operation.apply')}</button>
            <button type="button" className="icon-button" aria-label={t('operation.swap')} title={t('operation.swap')} onClick={swapColors}><ArrowLeftRight /></button>
            <span className="color-operation-preview" style={{ background: colorFormats(comparison).hex }}><code>{colorFormats(comparison).hex}</code></span>
          </div>
        </section>
        </div>
      </ResizableColumns>

      <footer className={failed ? 'utility-status utility-status--error' : 'utility-status'}>
        <span role="status">{failed ? <TriangleAlert /> : <CheckCircle2 />}{noticeText}</span>
        <span>{t('footer.capabilities')}</span>
        <code>{session.summary}</code>
      </footer>
      {screenAssets.length > 0 && (
        <ScreenColorEditor
          assets={screenAssets}
          onCancel={() => void closeScreenPicker()}
          onConfirm={(sample) => void confirmScreenColor(sample)}
        />
      )}
      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
      <ColorFavoritesDialog color={formats.hex} mode={favoriteMode} onClose={() => setFavoriteMode(null)}
        onSaved={() => succeed('favorite.saved')} onApply={(value) => updateHex(value, t('history.favorites'))} />
      {historyOpen && <FuncHistoryDialog funcType="colorBoard" onClose={() => setHistoryOpen(false)} onApply={(record) => {
        const color = (record.outputText || record.inputText).match(/#[0-9a-fA-F]{6}/)?.[0]
        if (color) updateHex(color, record.summary)
        setHistoryOpen(false)
      }} />}
    </main>
  )
}

interface ScreenPixelSample {
  hex: string
  red: number
  green: number
  blue: number
  x: number
  y: number
  clientX: number
  clientY: number
}

function ScreenColorEditor({ assets, onCancel, onConfirm }: {
  assets: ImageAsset[]
  onCancel: () => void
  onConfirm: (sample: ScreenPixelSample) => void
}) {
  const { t } = useLocalizedMessages(colorMessages)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [index, setIndex] = useState(0)
  const [preview, setPreview] = useState<ScreenPixelSample>()
  const asset = assets[Math.min(index, assets.length - 1)]

  useEffect(() => {
    setPreview(undefined)
    const canvas = canvasRef.current
    if (!canvas) return
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) return
    const image = new Image()
    image.onload = () => {
      canvas.width = asset.width
      canvas.height = asset.height
      context.drawImage(image, 0, 0, asset.width, asset.height)
    }
    image.src = asset.dataUrl
  }, [asset])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [onCancel])

  function sample(event: React.PointerEvent<HTMLImageElement> | React.MouseEvent<HTMLImageElement>): ScreenPixelSample | undefined {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d', { willReadFrequently: true })
    if (!canvas || !context || !canvas.width || !canvas.height) return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = Math.max(0, Math.min(asset.width - 1, Math.floor((event.clientX - rect.left) * asset.width / rect.width)))
    const y = Math.max(0, Math.min(asset.height - 1, Math.floor((event.clientY - rect.top) * asset.height / rect.height)))
    const [red, green, blue] = context.getImageData(x, y, 1, 1).data
    return {
      hex: `#${red.toString(16).padStart(2, '0')}${green.toString(16).padStart(2, '0')}${blue.toString(16).padStart(2, '0')}`.toUpperCase(),
      red,
      green,
      blue,
      x,
      y,
      clientX: event.clientX,
      clientY: event.clientY
    }
  }

  return (
    <section className="screen-color-editor" role="dialog" aria-modal="true" aria-label={t('screen.dialog')}>
      <header><div><Pipette /><strong>{t('screen.dialog')}</strong><span>{t('screen.instructions')}</span></div><button type="button" aria-label={t('screen.cancel')} onClick={onCancel}><X /></button></header>
      {assets.length > 1 && <nav>{assets.map((item, itemIndex) => <button className={itemIndex === index ? 'capture-monitor capture-monitor--active' : 'capture-monitor'} type="button" key={item.name} onClick={() => setIndex(itemIndex)}><Monitor />{t('screen.monitor', { number: itemIndex + 1 })}<span>{item.width}×{item.height}</span></button>)}</nav>}
      <div className="screen-color-stage">
        <img src={asset.dataUrl} alt={t('screen.alt', { number: index + 1 })} draggable={false} onPointerMove={(event) => setPreview(sample(event))} onClick={(event) => { const value = sample(event); if (value) onConfirm(value) }} />
        {preview && <div className="screen-color-preview" style={{ left: Math.min(window.innerWidth - 178, preview.clientX + 18), top: Math.min(window.innerHeight - 74, preview.clientY + 18) }}><span style={{ background: preview.hex }} /><strong>{preview.hex}</strong><small>RGB {preview.red}, {preview.green}, {preview.blue}</small></div>}
      </div>
      <canvas ref={canvasRef} hidden />
    </section>
  )
}

function Badge({ pass, label }: { pass: boolean; label: string }) {
  const { t } = useLocalizedMessages(colorMessages)
  return <span className={pass ? 'color-badge color-badge--pass' : 'color-badge'}>{t(pass ? 'badge.pass' : 'badge.fail')} {label}</span>
}
