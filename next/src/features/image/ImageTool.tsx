import { OcrComponentDialog } from './OcrComponentDialog'
import { runImageBatch, type ImageBatchProgress } from '@/shared/imageBatch'
import { Dialog } from '@/shared/components/Dialog'
import { ClipboardCopy, ClipboardPaste, Download, FileImage, FolderOpen, ImageDown, ImagePlus, List, Maximize2, Minimize2, Minus, Pencil, Pin, Plus, Save, ScanLine, ScanText, Shapes, Trash2, Type, Upload } from 'lucide-react'
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { ToolPageHeader, WorkspaceDragZone } from '@/shared/components/ToolPage'
import { ResizableColumns } from '@/shared/components/ResizableColumns'
import { useToolActivity } from '@/shared/components/ToolActivity'
import { imageImportExtensions, imageImportLimits, type ImageAsset, type ImageAssetSummary, type ImageVectorizeOptions } from '@/shared/contracts/images'
import { useToolActions } from '@/shared/hooks/useToolActions'
import { useDesktopDialog } from '@/shared/feedback/DesktopDialogProvider'
import { useI18n } from '@/shared/i18n/I18nProvider'
import { ImageBase64Dialog, ImageCompressDialog, ImageSvgDialog, ImageWatermarkDialog } from './ImageDialogs'
import { ImageResizeDialog } from './ImageResizeDialog'
import { ImageOcrDialog } from './ImageOcrDialog'
import type { OcrSource, OcrStatus } from '@/shared/contracts/ocr'
import { compressImage, ensureImageDataUrl, processedImageName, resizeImage, watermarkImage, type CompressImageOptions, type ImageOutputMode, type ResizeImageOptions, type WatermarkImageOptions } from './imageTools'

function ImageAction({ icon: Icon, label, priority, title, disabled, onClick }: {
  icon: typeof Save
  label: string
  priority: 'primary' | 'secondary' | 'extra'
  title?: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button className={`toolbar-button image-action image-action--${priority}`} type="button"
      aria-label={label} title={title ?? label} disabled={disabled} onClick={onClick}>
      <Icon size={14} /><span>{label}</span>
    </button>
  )
}

export function ImageTool() {
  const { t, language } = useI18n()
  const toolbarRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current!
    const fitLabels = () => {
      if (!toolbar.clientWidth) return
      // Measure translated labels in the actual tool view, including native window insets.
      for (const mode of ['all', 'secondary', 'primary', 'export', 'icons']) {
        toolbar.dataset.labels = mode
        if (toolbar.scrollWidth <= toolbar.clientWidth) break
      }
    }
    const observer = new ResizeObserver(fitLabels)
    observer.observe(toolbar)
    fitLabels()
    return () => observer.disconnect()
  }, [language])
  const actions = useToolActions('image')
  const desktopDialog = useDesktopDialog()
  const toolActive = useToolActivity()
  const [assets, setAssets] = useState<ImageAssetSummary[]>([])
  const [selectedNames, setSelectedNames] = useState<string[]>([])
  const [current, setCurrent] = useState<ImageAsset | null>(null)
  const [listVisible, setListVisible] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [fit, setFit] = useState(true)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const importInFlight = useRef(false)
  const [importing, setImporting] = useState(false)
  const [captureShortcut, setCaptureShortcut] = useState<string | null>(null)
  const [pinning, setPinning] = useState(false)
  const [batch, setBatch] = useState<ImageBatchProgress | null>(null)
  const [batchOutputPath, setBatchOutputPath] = useState('')
  const [batchOpen, setBatchOpen] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const batchController = useRef<AbortController | null>(null)
  const batchJobId = useRef('')
  useEffect(() => window.mootool.onImageBatchProgress(progress => { if (progress.jobId === batchJobId.current) setBatch(progress) }), [])
  useEffect(() => () => { batchController.current?.abort(); if (batchJobId.current) void window.mootool.cancelImageBatch() }, [])
  function beginBatch() {
    setBusy(true); setCancelling(false); setBatchOpen(true); setBatchOutputPath('')
    setBatch({ total: processingNames.length, completed: 0, succeeded: 0, current: '', failures: [], cancelled: false })
    batchController.current = new AbortController()
    return batchController.current.signal
  }
  function cancelBatch() {
    setCancelling(true)
    batchController.current?.abort()
    if (batchJobId.current) void window.mootool.cancelImageBatch().catch(actions.reportError)
  }

  const [base64Mode, setBase64Mode] = useState<'import' | 'export' | null>(null)
  const [compressOpen, setCompressOpen] = useState(false)
  const [resizeOpen, setResizeOpen] = useState(false)
  const [watermarkOpen, setWatermarkOpen] = useState(false)
  const [svgOpen, setSvgOpen] = useState(false)
  const [ocrSource, setOcrSource] = useState<OcrSource | null>(null)
  const [ocrInstallOpen, setOcrInstallOpen] = useState(false)
  const [ocrStatus, setOcrStatus] = useState<OcrStatus | null>(null)
  useEffect(() => {
    let active = true
    void window.mootool.getOcrStatus().then(status => { if (active) setOcrStatus(status) }).catch(() => {
      if (active) setOcrStatus({ available: false, engine: null, languages: [], reason: 'component' })
    })
    return () => { active = false }
  }, [])
  const ocrCanOpen = ocrStatus?.available || Boolean(ocrStatus?.component)
  function ensureOcr(): boolean {
    if (ocrStatus?.available) return true
    if (ocrStatus?.component) setOcrInstallOpen(true)
    return false
  }
  const ocrHint = !ocrStatus ? t('common.loading') : ocrStatus.available ? t('image.ocr.local') : ocrStatus.component ? t('image.ocr.component.title') : t(`image.ocr.unavailable.${ocrStatus.reason ?? 'component'}`)
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 })
  const canvasRef = useRef<HTMLDivElement>(null)
  const zoomAnchorRef = useRef<ZoomAnchor | null>(null)
  const effectiveZoomRef = useRef(1)

  const loadAssets = useCallback(async (preferredName?: string) => {
    const next = await window.mootool.listImageAssets()
    setAssets(next)
    const name = preferredName ?? next[0]?.name
    if (!name) { setCurrent(null); setSelectedNames([]); return }
    const found = next.find((asset) => asset.name === name) ?? next[0]
    if (found) {
      setCurrent(await window.mootool.readImageAsset(found.name))
      setSelectedNames((selection) => selection.length ? selection.filter((item) => next.some((asset) => asset.name === item)) : [found.name])
      setFit(true)
      setZoom(1)
    }
  }, [])

  useEffect(() => { void loadAssets() }, [loadAssets])
  const loadCapture = useEffectEvent((name: string) => {
    void loadAssets(name).catch(actions.reportError)
  })
  useEffect(() => window.mootool.onScreenCaptureSaved(name => loadCapture(name)), [])
  useEffect(() => {
    let active = true
    void window.mootool.getScreenCaptureShortcut().then(shortcut => {
      if (active && shortcut) {
        setCaptureShortcut(shortcut.replace('CommandOrControl+Alt', window.mootool.platform === 'darwin' ? 'Cmd+Option' : 'Ctrl+Alt'))
      }
    }).catch(() => undefined)
    return () => { active = false }
  }, [])
  const processingNames = useMemo(() => selectedNames.length > 0 ? selectedNames : current ? [current.name] : [], [current, selectedNames])
  const fitZoom = useMemo(() => current ? calculateFitZoom(current.width, current.height, canvasSize.width, canvasSize.height) : 1, [canvasSize, current])
  const effectiveZoom = fit ? fitZoom : zoom
  const maximumZoom = Math.max(5, fitZoom * 4)
  effectiveZoomRef.current = effectiveZoom

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const measure = () => {
      const style = window.getComputedStyle(canvas)
      const width = Math.max(0, canvas.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight))
      const height = Math.max(0, canvas.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom))
      setCanvasSize((value) => value.width === width && value.height === height ? value : { width, height })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const handleWheel = (event: WheelEvent) => {
      if (!current || !event.ctrlKey) return
      event.preventDefault()
      rememberZoomAnchor(canvas, event.clientX, event.clientY, zoomAnchorRef)
      const nextZoom = clampZoom(effectiveZoomRef.current * Math.exp(-event.deltaY * 0.01), maximumZoom)
      if (Math.abs(nextZoom - effectiveZoomRef.current) < 0.001) {
        zoomAnchorRef.current = null
        return
      }
      effectiveZoomRef.current = nextZoom
      setFit(false)
      setZoom(nextZoom)
    }
    canvas.addEventListener('wheel', handleWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', handleWheel)
  }, [current, maximumZoom])

  useLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    if (fit) {
      zoomAnchorRef.current = null
      canvas.scrollLeft = 0
      canvas.scrollTop = 0
      return
    }
    const anchor = zoomAnchorRef.current
    const image = canvas.querySelector('img')
    if (!anchor || !image) return
    const imageRect = image.getBoundingClientRect()
    canvas.scrollLeft += imageRect.left + imageRect.width * anchor.xRatio - anchor.clientX
    canvas.scrollTop += imageRect.top + imageRect.height * anchor.yRatio - anchor.clientY
    zoomAnchorRef.current = null
  }, [current, fit, zoom])

  function changeZoom(factor: number): void {
    const canvas = canvasRef.current
    if (!current || !canvas) return
    const canvasRect = canvas.getBoundingClientRect()
    rememberZoomAnchor(canvas, canvasRect.left + canvasRect.width / 2, canvasRect.top + canvasRect.height / 2, zoomAnchorRef)
    const nextZoom = clampZoom(effectiveZoomRef.current * factor, maximumZoom)
    effectiveZoomRef.current = nextZoom
    setFit(false)
    setZoom(nextZoom)
  }

  function showOriginalSize(): void {
    const canvas = canvasRef.current
    if (!current || !canvas) return
    const canvasRect = canvas.getBoundingClientRect()
    rememberZoomAnchor(canvas, canvasRect.left + canvasRect.width / 2, canvasRect.top + canvasRect.height / 2, zoomAnchorRef)
    effectiveZoomRef.current = 1
    setFit(false)
    setZoom(1)
  }

  async function selectAsset(name: string): Promise<void> {
    try {
      setCurrent(await window.mootool.readImageAsset(name))
      setFit(true)
      setZoom(1)
      if (!selectedNames.includes(name)) setSelectedNames([name])
    } catch (error) { actions.reportError(error) }
  }

  function toggleAsset(name: string, selected: boolean): void {
    setSelectedNames((currentSelection) => selected ? [...new Set([...currentSelection, name])] : currentSelection.filter((item) => item !== name))
  }

  async function importFiles(files?: File[]): Promise<void> {
    if (busy || importInFlight.current) return
    if (files && (!files.length || files.length > imageImportLimits.count ||
      files.some(file => file.size < 1 || file.size > imageImportLimits.fileBytes ||
        !imageImportExtensions.some(extension => file.name.toLowerCase().endsWith('.' + extension))) ||
      files.reduce((total, file) => total + file.size, 0) > imageImportLimits.totalBytes)) {
      actions.toast.error(t('image.drop.invalid'))
      return
    }
    importInFlight.current = true
    setImporting(true)
    try {
      const imported = files ? await window.mootool.importDroppedImageAssets(files) : await window.mootool.importImageAssets()
      if (imported.length) {
        await loadAssets(imported[0].name)
        setSelectedNames(imported.map(asset => asset.name))
        actions.toast.success(t('image.imported'))
      }
      if (files && imported.length < files.length) actions.toast.error(t('image.drop.invalid'))
    } catch (error) { actions.reportError(error) }
    finally { importInFlight.current = false; setImporting(false) }
  }

  async function importImages(): Promise<void> { await importFiles() }

  function canDrop(): boolean {
    return !busy && !importing && !document.querySelector('[role="dialog"], [aria-modal="true"]')
  }

  function onDragOver(event: DragEvent<HTMLElement>): void {
    event.preventDefault()
    if (event.dataTransfer.types.includes('Files')) {
      const allowed = canDrop()
      event.dataTransfer.dropEffect = allowed ? 'copy' : 'none'
      setDragging(allowed)
    }
  }

  function onDrop(event: DragEvent<HTMLElement>): void {
    event.preventDefault()
    setDragging(false)
    if (canDrop() && event.dataTransfer.files.length) void importFiles(Array.from(event.dataTransfer.files))
  }

  const importClipboard = useCallback(async (): Promise<void> => {
    try {
      const dataUrl = await window.mootool.readClipboardImage()
      if (!dataUrl) throw new Error(t('image.clipboardEmpty'))
      const saved = await window.mootool.saveImageAsset({ name: `Untitled-${timestamp()}.png`, dataUrl })
      await loadAssets(saved.name)
      actions.toast.success(t('image.imported'))
    } catch (error) { actions.reportError(error) }
  }, [actions, loadAssets, t])

  useEffect(() => {
    if (!toolActive || busy || importing) return
    const handlePaste = (event: ClipboardEvent) => {
      if (event.defaultPrevented) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return
      if (document.querySelector('[role="dialog"], [role="menu"], [aria-modal="true"]')) return
      event.preventDefault()
      void importClipboard()
    }
    window.addEventListener('paste', handlePaste)
    return () => window.removeEventListener('paste', handlePaste)
  }, [busy, importing, importClipboard, toolActive])

  async function capture(): Promise<void> {
    if (busy) return
    setBusy(true)
    try {
      await window.mootool.captureAndPinScreen()
    } catch (error) { actions.reportError(error) } finally { setBusy(false) }
  }

  async function captureForOcr(): Promise<void> {
    if (busy || !ensureOcr()) return
    setBusy(true)
    try {
      const result = await window.mootool.captureScreenRegion()
      if (result) setOcrSource({ name: t('image.ocr.captureSource'), dataUrl: result.dataUrl, width: result.width, height: result.height })
    } catch (error) { actions.reportError(error) }
    finally { setBusy(false) }
  }

  async function importBase64(value: string): Promise<void> {
    try {
      const saved = await window.mootool.saveImageAsset({ name: `Base64-${timestamp()}.png`, dataUrl: ensureImageDataUrl(value) })
      setBase64Mode(null)
      await loadAssets(saved.name)
    } catch (error) { actions.reportError(error) }
  }

  async function copyImage(): Promise<void> {
    if (!current) return
    try { await window.mootool.writeClipboardImage(current.dataUrl); actions.toast.success(t('json.notice.copied')) } catch (error) { actions.reportError(error) }
  }

  async function pinSelectedImages(): Promise<void> {
    setPinning(true)
    try {
      await window.mootool.pinImageAssets(processingNames)
    } catch (error) {
      actions.reportError(error)
    } finally {
      setPinning(false)
    }
  }

  async function saveCurrent(): Promise<void> {
    if (!current) return
    const name = await desktopDialog.prompt(t('image.saveName'), { defaultValue: current.name, confirmLabel: t('common.save') })
    if (!name) return
    try { const saved = await window.mootool.saveImageAsset({ name, dataUrl: current.dataUrl }); await loadAssets(saved.name); actions.toast.success(t('common.saved')) } catch (error) { actions.reportError(error) }
  }

  async function renameCurrent(): Promise<void> {
    if (!current) return
    const nextName = await desktopDialog.prompt(t('image.renamePrompt'), { defaultValue: current.name, confirmLabel: t('common.rename') })
    if (!nextName || nextName === current.name) return
    try { const renamed = await window.mootool.renameImageAsset({ name: current.name, nextName }); await loadAssets(renamed.name) } catch (error) { actions.reportError(error) }
  }

  async function deleteSelected(): Promise<void> {
    if (!processingNames.length || !await desktopDialog.confirm(t('image.confirmDelete', { count: String(processingNames.length) }), { confirmLabel: t('common.action.delete'), danger: true })) return
    try { await window.mootool.deleteImageAssets(processingNames); setCurrent(null); setSelectedNames([]); await loadAssets(); actions.toast.success(t('favorite.deleted')) } catch (error) { actions.reportError(error) }
  }

  async function exportSelected(): Promise<void> {
    if (!processingNames.length) return
    try { const directory = await window.mootool.exportImageAssets(processingNames); if (directory) actions.toast.success(t('image.exported', { directory })) } catch (error) { actions.reportError(error) }
  }

  async function processCompression(options: CompressImageOptions, mode: ImageOutputMode): Promise<void> {
    setCompressOpen(false)
    await processImages(async (asset) => compressImage(asset.dataUrl, options), 'compressed', mode, options.format)
  }

  async function processResize(options: ResizeImageOptions, mode: ImageOutputMode): Promise<void> {
    setResizeOpen(false)
    await processImages(asset => resizeImage(asset.dataUrl, {
      ...options,
      // Repository reads are PNG data URLs even for JPEG sources.
      format: options.format === 'auto' ? /\.jpe?g$/i.test(asset.name) ? 'jpeg' : 'png' : options.format
    }), 'resized', mode, options.format)
  }

  async function processWatermark(options: WatermarkImageOptions, mode: ImageOutputMode): Promise<void> {
    setWatermarkOpen(false)
    await processImages(async (asset) => watermarkImage(asset.dataUrl, options), 'watermarked', mode, 'auto')
  }

  async function processSvg(options: ImageVectorizeOptions): Promise<void> {
    setSvgOpen(false)
    if (!processingNames.length || busy) return
    beginBatch()
    batchJobId.current = crypto.randomUUID()
    try {
      const result = await window.mootool.vectorizeImageAssets(processingNames, options, batchJobId.current)
      if (result) { setBatch(result.progress); setBatchOutputPath(result.outputPath) }
      else setBatchOpen(false)
    } catch (error) { actions.reportError(error); setBatchOpen(false) }
    finally { batchJobId.current = ''; setBusy(false) }
  }

  async function processImages(transform: (asset: ImageAsset) => Promise<string>, suffix: 'compressed' | 'watermarked' | 'resized', mode: ImageOutputMode, format: CompressImageOptions['format']): Promise<void> {
    if (!processingNames.length || busy) return
    const signal = beginBatch()
    let preferred = ''
    try {
      await runImageBatch([...processingNames], async (name, signal) => {
        const asset = await window.mootool.readImageAsset(name)
        signal.throwIfAborted()
        const dataUrl = await transform(asset)
        signal.throwIfAborted()
        const outputName = mode === 'overwrite' ? overwriteName(asset.name, format) : processedImageName(asset.name, suffix, format)
        // A format change may collide with another source in the library.
        const saved = await window.mootool.saveImageAsset({ name: outputName, dataUrl, createOnly: mode === 'keep' || outputName !== asset.name })
        if (mode === 'overwrite' && saved.name !== asset.name) await window.mootool.deleteImageAssets([asset.name])
        preferred ||= saved.name
      }, signal, setBatch)
      await loadAssets(preferred)
    } catch (error) { actions.reportError(error) }
    finally { setBusy(false) }
  }

  return (
    <section className="tool-page p4-tool image-tool-page" onDragOver={onDragOver} onDrop={onDrop}
      onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false) }}>
      <ToolPageHeader title={t('image.title')} />
      <div className="local-tool-shell image-workspace">
        <div className="image-main-toolbar" ref={toolbarRef}>
          <div className="image-action-group">
            <button className="toolbar-button toolbar-button--icon" type="button" aria-label={t('image.toggleList')} aria-pressed={listVisible} title={t('image.toggleList')} onClick={() => setListVisible((value) => !value)}><List size={14} /></button>
            <ImageAction icon={ScanLine} priority="primary" label={t('image.screenshot')} disabled={busy || importing}
              title={captureShortcut ? `${t('image.screenshotHint')} (${captureShortcut})` : t('image.screenshotHint')}
              onClick={() => { void capture() }} />
            <ImageAction icon={ScanText} priority="secondary" label={t('image.ocr.capture')} disabled={busy || importing || !ocrCanOpen} title={`${t('image.ocr.capture')} · ${ocrHint}`} onClick={() => { void captureForOcr() }} />
            <ImageAction icon={ClipboardPaste} priority="extra" label={t('image.fromClipboard')} disabled={busy || importing} onClick={() => { void importClipboard() }} />
            <ImageAction icon={FolderOpen} priority="primary" label={t('image.import')} disabled={busy || importing} onClick={() => { void importImages() }} />
            <ImageAction icon={ImageDown} priority="extra" label={t('image.fromBase64')} disabled={busy || importing} onClick={() => setBase64Mode('import')} />
          </div>
          <WorkspaceDragZone className="p4-toolbar__spacer" />
          <div className="image-action-group">
            <ImageAction icon={Pin} priority="extra" label={t('image.pin')} disabled={!processingNames.length || busy || importing || pinning} title={t('image.pinHint')} onClick={() => { void pinSelectedImages() }} />
            <ImageAction icon={ScanText} priority="secondary" label={t('image.ocr.title')} disabled={!current || busy || importing || !ocrCanOpen} title={`${t('image.ocr.title')} · ${ocrHint}`} onClick={() => { if (current && ensureOcr()) setOcrSource({ name: current.name, dataUrl: current.dataUrl, width: current.width, height: current.height }) }} />
            <ImageAction icon={Shapes} priority="extra" label={t('image.toSvg')} disabled={!processingNames.length || busy || importing} onClick={() => setSvgOpen(true)} />
            <ImageAction icon={Maximize2} priority="secondary" label={t('image.resize')} disabled={!processingNames.length || busy || importing} onClick={() => setResizeOpen(true)} />
            <ImageAction icon={Minimize2} priority="secondary" label={t('image.compress')} disabled={!processingNames.length || busy || importing} onClick={() => setCompressOpen(true)} />
            <ImageAction icon={Type} priority="extra" label={t('image.watermark')} disabled={!processingNames.length || busy || importing} onClick={() => setWatermarkOpen(true)} />
          </div>
          <span className="toolbar-divider" aria-hidden="true" />
          <div className="image-action-group">
            <ImageAction icon={Save} priority="primary" label={t('common.save')} disabled={!current || busy || importing} onClick={() => { void saveCurrent() }} />
            <ImageAction icon={ClipboardCopy} priority="primary" label={t('image.copy')} disabled={!current || busy || importing} onClick={() => { void copyImage() }} />
            <ImageAction icon={Upload} priority="extra" label={t('image.toBase64')} disabled={!current || busy || importing} onClick={() => setBase64Mode('export')} />
          </div>
        </div>
        <ResizableColumns className={listVisible ? 'image-layout' : 'image-layout image-layout--collapsed'} columns={listVisible ? 2 : 1} defaultSizes={listVisible ? [230, 770] : [1]} minPaneWidths={listVisible ? [180, 360] : [360]} storageKey="image-library">
          {listVisible && <aside className="image-library"><header><span>{t('image.library')}</span><button className="icon-button" type="button" aria-label={t('image.import')} title={t('image.import')} disabled={busy || importing} onClick={() => { void importImages() }}><ImagePlus size={14} /></button></header><div className="image-list">{assets.length === 0 ? <div className="history-empty">{t('image.empty')}</div> : assets.map((asset) => <div className={current?.name === asset.name ? 'image-list-item image-list-item--active' : 'image-list-item'} key={asset.name}><input type="checkbox" aria-label={`${t('image.select')} ${asset.name}`} checked={selectedNames.includes(asset.name)} disabled={busy || importing} onChange={(event) => toggleAsset(asset.name, event.target.checked)} /><button type="button" disabled={busy || importing} onClick={() => { void selectAsset(asset.name) }}><FileImage size={15} /><span><strong>{asset.name}</strong><small>{asset.width} × {asset.height} · {formatBytes(asset.size)}</small></span></button></div>)}</div><footer><button className="icon-button" type="button" disabled={!current || busy || importing} aria-label={t('common.rename')} onClick={() => { void renameCurrent() }}><Pencil size={14} /></button><button className="icon-button" type="button" disabled={!processingNames.length || busy || importing} aria-label={t('common.export')} onClick={() => { void exportSelected() }}><Download size={14} /></button><button className="icon-button icon-button--danger" type="button" disabled={!processingNames.length || busy || importing} aria-label={t('common.action.delete')} onClick={() => { void deleteSelected() }}><Trash2 size={14} /></button></footer></aside>}
          <main className={`image-canvas-panel ${dragging ? 'image-canvas-panel--dragging' : ''}`} onDoubleClick={() => { if (current) void window.mootool.openImageAsset(current.name) }}><div ref={canvasRef} className={fit ? 'image-canvas image-canvas--fit' : 'image-canvas'}>{current ? <img src={current.dataUrl} alt={current.name} style={{ width: `${current.width * effectiveZoom}px`, height: `${current.height * effectiveZoom}px` }} /> : <div className="image-placeholder image-empty-card"><FileImage size={36} aria-hidden="true" /><strong>{t('image.emptyPreview')}</strong><span>{t('image.drop.hint')}</span><button className="dialog-button dialog-button--primary" type="button" disabled={busy || importing} onClick={() => { void importImages() }}><FolderOpen size={15} />{t(importing ? 'common.processing' : 'image.import')}</button></div>}</div>{dragging && <span className="image-drop-notice" aria-hidden="true">{t('image.drop.release')}</span>}<div className="image-zoom-toolbar" onDoubleClick={(event) => event.stopPropagation()}><button className="icon-button" type="button" aria-label={t('image.zoomIn')} disabled={!current} onClick={() => changeZoom(1.1)}><Plus size={14} /></button><button className="icon-button" type="button" aria-label={t('image.zoomOut')} disabled={!current} onClick={() => changeZoom(1 / 1.1)}><Minus size={14} /></button><button className="icon-button image-actual-size-button" type="button" aria-label={t('image.original')} aria-pressed={!fit && Math.abs(zoom - 1) < 0.001} title={t('image.original')} disabled={!current} onClick={showOriginalSize}>1:1</button><button className="icon-button" type="button" aria-label={t('image.fit')} aria-pressed={fit} title={t('image.fit')} disabled={!current} onClick={() => setFit(true)}><Maximize2 size={14} /></button><span>{current ? `${current.width} × ${current.height} · ${formatBytes(current.size)} · ${fit ? `${t('image.fit')} · ` : ''}${Math.round(effectiveZoom * 100)}%` : ''}</span></div></main>
        </ResizableColumns>
      </div>
      <Dialog
        title={t('image.batch.title')}
        open={batchOpen}
        onClose={() => { if (busy) cancelBatch(); else setBatchOpen(false) }}
        footer={busy && (
          <button className="dialog-button" type="button" disabled={cancelling} onClick={cancelBatch}>
            {t(cancelling ? 'image.batch.cancelling' : 'common.cancel')}
          </button>
        )}
      >
        {batch && <div className="image-batch-progress" role="status">
          {batchOutputPath && <p>{batchOutputPath}</p>}
          <progress max={batch.total || 1} value={batch.completed} />
          <p>{batch.current || (batch.cancelled ? t('image.batch.cancelled') : busy ? t('image.batch.working') : t('image.batch.finished'))}</p>
          <p>{t('image.batch.summary', { completed: String(batch.completed), total: String(batch.total), succeeded: String(batch.succeeded), failed: String(batch.failures.length) })}</p>
          {batch.failures.map(failure => <p key={failure.name} className="result-status--error">{failure.name}: {failure.message}</p>)}
        </div>}
      </Dialog>
      <ImageBase64Dialog open={base64Mode !== null} mode={base64Mode ?? 'import'} value={base64Mode === 'export' ? current?.dataUrl ?? '' : ''} onClose={() => setBase64Mode(null)} onImport={(value) => { void importBase64(value) }} />
      <ImageCompressDialog open={compressOpen} count={processingNames.length} onClose={() => setCompressOpen(false)} onConfirm={(options, mode) => { void processCompression(options, mode) }} />
      <ImageResizeDialog open={resizeOpen} assets={processingNames.map(name => assets.find(asset => asset.name === name)).filter((asset): asset is ImageAssetSummary => Boolean(asset))} onClose={() => setResizeOpen(false)} onConfirm={(options, mode) => { void processResize(options, mode) }} />
      <ImageWatermarkDialog open={watermarkOpen} count={processingNames.length} onClose={() => setWatermarkOpen(false)} onConfirm={(options, mode) => { void processWatermark(options, mode) }} />
      <ImageSvgDialog open={svgOpen} count={processingNames.length} onClose={() => setSvgOpen(false)} onConfirm={(options) => { void processSvg(options) }} />
      {ocrInstallOpen && ocrStatus?.component && <OcrComponentDialog initial={ocrStatus.component} onClose={() => setOcrInstallOpen(false)} />}
      {ocrSource && <ImageOcrDialog source={ocrSource} status={ocrStatus} onClose={() => setOcrSource(null)} />}
    </section>
  )
}

function overwriteName(name: string, format: CompressImageOptions['format']): string {
  if (format === 'auto') return /\.(?:png|jpe?g)$/i.test(name) ? name : name.replace(/\.[^.]+$/, '') + '.png'
  const base = name.replace(/\.[^.]+$/, '')
  return `${base}.${format === 'jpeg' ? 'jpg' : 'png'}`
}

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

type ZoomAnchor = {
  clientX: number
  clientY: number
  xRatio: number
  yRatio: number
}

function calculateFitZoom(imageWidth: number, imageHeight: number, viewportWidth: number, viewportHeight: number): number {
  if (imageWidth <= 0 || imageHeight <= 0 || viewportWidth <= 0 || viewportHeight <= 0) return 1
  return Math.min(viewportWidth / imageWidth, viewportHeight / imageHeight)
}

function clampZoom(value: number, maximum: number): number {
  return Math.min(maximum, Math.max(0.1, value))
}

function rememberZoomAnchor(canvas: HTMLDivElement, clientX: number, clientY: number, anchorRef: { current: ZoomAnchor | null }): void {
  const image = canvas.querySelector('img')
  const imageRect = image?.getBoundingClientRect()
  if (!imageRect || imageRect.width <= 0 || imageRect.height <= 0) {
    anchorRef.current = null
    return
  }
  const pointerInsideImage = clientX >= imageRect.left && clientX <= imageRect.right && clientY >= imageRect.top && clientY <= imageRect.bottom
  anchorRef.current = {
    clientX: pointerInsideImage ? clientX : imageRect.left + imageRect.width / 2,
    clientY: pointerInsideImage ? clientY : imageRect.top + imageRect.height / 2,
    xRatio: pointerInsideImage ? (clientX - imageRect.left) / imageRect.width : 0.5,
    yRatio: pointerInsideImage ? (clientY - imageRect.top) / imageRect.height : 0.5
  }
}
