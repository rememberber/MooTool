import {
  CheckCircle2,
  ClipboardCopy,
  ClipboardPaste,
  Download,
  FileImage,
  FolderOpen,
  List,
  ImageDown,
  ImagePlus,
  Maximize2,
  Minimize2,
  Minus,
  Pencil,
  Pin,
  Plus,
  Save,
  ScanLine,
  ScanText,
  Shapes,
  Trash2,
  TriangleAlert,
  Type,
  Upload,
  X
} from 'lucide-react'
import { Image as TauriImage } from '@tauri-apps/api/image'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { readImage as readClipboardImage, writeImage as writeClipboardImage } from '@tauri-apps/plugin-clipboard-manager'
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  useLocalizedMessages,
  type LocalizedMessageKey,
  type MessageValues
} from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { workspaceImageApi } from '../../platform/api/imageApi'
import { userFilesApi } from '../../platform/api/userFilesApi'
import { nativeDesktopApi } from '../../platform/api/nativeDesktopApi'
import { ocrApi } from '../../platform/api/ocrApi'
import type { OcrSource, OcrStatus } from '../../platform/contracts/ocr'
import { ImageCompressDialog, ImageResizeDialog, ImageSvgDialog, ImageWatermarkDialog } from './ImageBatchDialogs'
import { ImageOcrDialog } from './ImageOcrDialog'
import { OcrComponentDialog } from './OcrComponentDialog'
import type { ImageAsset, ImageAssetSummary, ImageBatchProgress, ImageVectorizeOptions } from '../../platform/contracts/image'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { useSettings } from '../settings/SettingsProvider'
import { useOperationHistory } from '../history/useOperationHistory'
import { DesktopDialogProvider, useDesktopDialog } from '../../shared/DesktopDialogProvider'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { ToolDialog } from '../../shared/ToolDialog'
import { toProductError } from '../../shared/errors'
import {
  compressImage,
  encodeLibraryImage,
  ensureImageDataUrl,
  imageLibraryName,
  resizeImage,
  ImageToolError,
  imageDimensions,
  overwriteImageName,
  processedImageName,
  type ImageOutputMode,
  watermarkImage,
  type ImageFormat
} from './imageTools'
import { imageMessages } from './imageMessages'
import { runImageBatch, startImageBatch } from './imageBatch'
import { useImagePreviewZoom } from './useImagePreviewZoom'
import './imageWorkspace.css'

type ImageMessageKey = LocalizedMessageKey<typeof imageMessages>
type ImageNotice = { key: ImageMessageKey; values?: MessageValues } | { raw: string }
const MAX_IMAGE_SELECTION = 100

type ProcessingMode = 'compress' | 'watermark' | 'resize' | 'base64-import' | 'base64-export' | 'svg'

class ImageLocalizedError extends Error {
  constructor(readonly key: ImageMessageKey, readonly values?: MessageValues) {
    super(key)
    this.name = 'ImageLocalizedError'
  }
}

function batchCounts(progress: ImageBatchProgress) {
  return {
    completed: progress.completed, total: progress.total,
    succeeded: progress.succeeded, failed: progress.failures.length
  }
}

export function ImageSurface({ active = true }: { active?: boolean }) {
  const { workspace } = useSettings()
  // Restoring the same folder can replace an image with the same name and
  // timestamp. Dismiss all old confirmations along with the editor.
  return workspace ? <DesktopDialogProvider key={workspace.key}>
    <ImageWorkspace workspace={workspace.key} active={active} />
  </DesktopDialogProvider> : null
}

function ImageWorkspace({ active, workspace }: { active: boolean; workspace: string }) {
  const imageApi = useMemo(() => workspaceImageApi(workspace), [workspace])
  const dialog = useDesktopDialog()
  const { t, locale } = useLocalizedMessages(imageMessages)
  const toolbarRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current!
    let frame = 0
    let lastWidth = 0
    const fitLabels = () => {
      const width = toolbar.clientWidth
      if (!width || width === lastWidth) return
      lastWidth = width
      // Measure the translated labels at the actual pane width.
      for (const mode of ['all', 'secondary', 'primary', 'export', 'icons']) {
        toolbar.dataset.labels = mode
        if (toolbar.scrollWidth <= toolbar.clientWidth) break
      }
    }
    // Changing labels can resize the toolbar. Keep that work out of WebKit's
    // ResizeObserver delivery cycle, including when a tool is reparented.
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(fitLabels)
    })
    observer.observe(toolbar)
    fitLabels()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [locale])
  const fileInput = useRef<HTMLInputElement>(null)
  const [assets, setAssets] = useState<ImageAssetSummary[]>([])
  const [listVisible, setListVisible] = useState(true)
  const [current, setCurrent] = useState<ImageAsset>()
  const currentAsset = useRef(current)
  currentAsset.current = current
  const libraryRevision = useRef(0)
  const previewRevision = useRef(0)
  const disposedWorkspace = useRef(false)
  const clipboardPending = useRef(false)
  const nameDialogPending = useRef(false)
  const [selected, setSelected] = useState<string[]>([])
  const { canvasRef, fit, fitImage, effectiveZoom, manualZoom, zoomIn, zoomOut, actualSize } =
    useImagePreviewZoom(current?.width ?? 0, current?.height ?? 0)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<ImageNotice>({ key: 'notice.ready' })
  const [failed, setFailed] = useState(false)
  const [panel, setPanel] = useState<ProcessingMode | null>(null)
  const [batch, setBatch] = useState<ImageBatchProgress>()
  const [batchOutputPath, setBatchOutputPath] = useState('')
  const [cancellingBatch, setCancellingBatch] = useState(false)
  const batchController = useRef<AbortController | undefined>(undefined)
  const [base64Input, setBase64Input] = useState('')
  const [base64Output, setBase64Output] = useState<{ name: string; dataUrl: string }>()
  const [base64DataUrl, setBase64DataUrl] = useState(true)
  const [nativeDragActive, setNativeDragActive] = useState(false)
  const [pinning, setPinning] = useState(false)
  const [captureShortcut, setCaptureShortcut] = useState<string | null>(null)
  const desktop = Boolean(window.__TAURI_INTERNALS__)
  const [ocrStatus, setOcrStatus] = useState<OcrStatus | null>(null)
  const [ocrSession, setOcrSession] = useState<{ source: OcrSource; opener: HTMLButtonElement } | null>(null)
  const [ocrComponentOpener, setOcrComponentOpener] = useState<HTMLButtonElement | null>(null)
  const canOpenOcr = ocrStatus?.available || Boolean(ocrStatus?.component)
  const ocrHint = !ocrStatus ? t('ocr.working') : ocrStatus.available ? t('ocr.local') : ocrStatus.component ? t('ocr.component.title') : t(`ocr.unavailable.${ocrStatus.reason ?? 'component'}`)
  const noticeText = 'raw' in notice ? notice.raw : t(notice.key, notice.values)
  const noticeVisible = 'raw' in notice || notice.key !== 'notice.ready'
  const snapshotUrl = base64Output?.dataUrl ?? ''
  const base64ExportValue = base64DataUrl ? snapshotUrl : snapshotUrl.slice(snapshotUrl.indexOf(',') + 1)

  const load = useCallback(async (preferredName?: string, preserveSelection = false, refresh = false) => {
    const library = ++libraryRevision.current
    const preview = ++previewRevision.current
    const previous = currentAsset.current
    const previousName = previous?.name
    try {
      const next = await imageApi.list()
      if (library !== libraryRevision.current) return
      setAssets(next)
      const names = new Map(next.map(item => [item.name, item]))
      const preferred = preferredName ?? previousName
      const available = preferred && names.has(preferred) ? preferred : next[0]?.name
      if (!available) {
        setCurrent(undefined)
        setSelected([])
        return
      }
      setSelected(values => values.filter(value => names.has(value)))
      if (preview !== previewRevision.current) return
      const info = names.get(available)!
      if (refresh && previous?.name === available && previous.updatedAt === info.updatedAt
        && previous.sizeBytes === info.sizeBytes && previous.width === info.width && previous.height === info.height) return
      if (refresh) setCurrent(undefined)
      const asset = await imageApi.read(available)
      if (preview !== previewRevision.current) return
      setCurrent(asset)
      setSelected(values => {
        // A single default check follows a new import. Keep explicit batch selections.
        if (!preserveSelection && values.length === 1 && values[0] === previousName) return [available]
        const retained = values.filter(value => names.has(value))
        return retained.length ? retained : [available]
      })
      fitImage()
    } catch (cause) {
      if (preview === previewRevision.current) throw cause
    }
  }, [fitImage])

  const refreshLibrary = useEffectEvent(() => {
    if (!active || busy || clipboardPending.current || nameDialogPending.current || batchController.current || panel || ocrSession || ocrComponentOpener) return
    void load(undefined, true, true).catch(fail)
  })
  useEffect(() => {
    if (!active) return
    refreshLibrary()
    const refresh = () => refreshLibrary()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [active])
  useLayoutEffect(() => {
    disposedWorkspace.current = false
    return () => {
      disposedWorkspace.current = true
      libraryRevision.current += 1
      previewRevision.current += 1
      batchController.current?.abort()
      batchController.current = undefined
    }
  }, [])
  function refreshOcrStatus() {
    void ocrApi.status().then(setOcrStatus).catch(() => setOcrStatus({ available: false, engine: null, languages: [], reason: 'component' }))
  }
  useEffect(refreshOcrStatus, [])
  useEffect(() => {
    if (failed || !noticeVisible) return
    const timer = window.setTimeout(() => setNotice({ key: 'notice.ready' }), 3000)
    return () => window.clearTimeout(timer)
  }, [failed, notice, noticeVisible])

  const processingNames = useMemo(() => selected.length ? selected : current ? [current.name] : [], [current, selected])
  const session = useMemo(() => ({
    digest: JSON.stringify({ names: assets.map((item) => item.name), current: current?.name, zoom: manualZoom, fit, panel }),
    summary: current
      ? `${current.name} · ${current.width}×${current.height} · ${formatBytes(current.sizeBytes)}`
      : t('session.library', { count: assets.length })
  }), [assets, current, fit, manualZoom, panel, t])
  const { reportError } = useToolSessionReport('image', session.digest, session.summary)
  const recordOperation = useOperationHistory('image')

  useEffect(() => {
    if (!window.__TAURI_INTERNALS__) return
    let disposed = false
    let unlisten: (() => void) | undefined
    void getCurrentWebview().onDragDropEvent((event) => {
      if (batchController.current || nameDialogPending.current) return
      if (event.payload.type === 'enter' || event.payload.type === 'over') {
        setNativeDragActive(true)
        return
      }
      setNativeDragActive(false)
      if (event.payload.type !== 'drop' || !event.payload.paths.length) return
      setBusy(true)
      void imageApi.importPaths(event.payload.paths)
        .then(async (imported) => {
          if (disposed) return
          await load(imported[0]?.name)
          if (disposed) return
          succeed('notice.imported', { count: imported.length })
          recordOperation(t('operation.dropImport'), t('operation.imageCount', { count: imported.length }), 'success')
        })
        .catch((cause: unknown) => {
          if (!disposed) fail(cause)
        })
        .finally(() => {
          if (!disposed) setBusy(false)
        })
    }).then((dispose) => {
      if (disposed) dispose()
      else unlisten = dispose
    }).catch((cause: unknown) => {
      if (!disposed) fail(cause)
    })
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [load, recordOperation, t])

  async function selectAsset(name: string) {
    const preview = ++previewRevision.current
    try {
      const asset = await imageApi.read(name)
      if (preview !== previewRevision.current) return
      setCurrent(asset)
      const { dataUrl: _dataUrl, ...summary } = asset
      setAssets(items => items.map(item => item.name === name ? summary : item))
      fitImage()
      setSelected(values => values.includes(name) ? values : [name])
    } catch (cause) {
      if (preview === previewRevision.current) fail(cause)
    }
  }

  async function selectImages(): Promise<void> {
    if (!desktop) {
      fileInput.current?.click()
      return
    }
    if (busy || batchController.current) return
    setBusy(true)
    try {
      const imported = await imageApi.selectAndImport()
      if (!imported.length) return
      await load(imported[0].name)
      succeed('notice.imported', { count: imported.length })
      recordOperation(t('operation.import'), t('operation.imageCount', { count: imported.length }), 'success')
    } catch (cause) { fail(cause) } finally { setBusy(false) }
  }

  async function importFiles(files: File[]) {
    if (!files.length || busy || nameDialogPending.current || batchController.current) return
    setBusy(true)
    let firstError: unknown
    const names: string[] = []
    try {
      if (files.length > MAX_IMAGE_SELECTION) throw new ImageLocalizedError('error.selectionLimit')
      for (const file of files) {
        let image
        try {
          if (!/\.(?:png|jpe?g|gif|webp|bmp)$/i.test(file.name)) {
            throw new ImageLocalizedError('error.unsupportedFormat', { file: file.name })
          }
          image = await readImportFile(file)
        } catch (cause) {
          firstError ??= cause
          continue
        }
        if (disposedWorkspace.current) return
        const saved = await imageApi.save({ name: file.name, ...image, createOnly: true })
        names.push(saved.name)
      }
      if (!names.length) throw firstError
      await load(names[0])
      const count = names.length
      succeed('notice.imported', { count })
      recordOperation(t('operation.import'), t('operation.imageCount', { count }), 'success')
    } catch (cause) { fail(cause) } finally { setBusy(false) }
  }

  async function importClipboard(file?: File) {
    if (!active || busy || nameDialogPending.current || batchController.current || clipboardPending.current) return
    clipboardPending.current = true
    setBusy(true)
    try {
      const image = file ? await readImportFile(file) : await readSystemImage()
      const name = 'Untitled-' + timestamp() + '.png'
      const snapshot = image.dataUrl.startsWith('data:image/png;') ? image : await encodeLibraryImage(image.dataUrl)
      if (disposedWorkspace.current) return
      const saved = await imageApi.save({ name, ...snapshot, createOnly: true })
      await load(saved.name)
      succeed('notice.clipboardImported')
      recordOperation(t('operation.clipboardImport'), `${image.width}×${image.height}`, 'success')
    } catch (cause) { fail(cause) } finally {
      clipboardPending.current = false
      setBusy(false)
    }
  }

  const handlePaste = useEffectEvent((event: ClipboardEvent) => {
    if (!active || busy || clipboardPending.current || batchController.current || event.defaultPrevented) return
    const target = event.target
    if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return
    if (document.querySelector('dialog[open], [role="dialog"], [role="menu"], [aria-modal="true"]')) return

    const data = event.clipboardData
    const file = data && (Array.from(data.files).find(item => item.type.startsWith('image/'))
      ?? Array.from(data.items).find(item => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile())
    // Some WebViews expose the paste gesture without the native clipboard image.
    if (!file && !event.isTrusted) return
    event.preventDefault()
    void importClipboard(file ?? undefined)
  })
  useEffect(() => {
    if (!active) return
    const paste = (event: ClipboardEvent) => handlePaste(event)
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  }, [active])

  async function beginCapture(ocrOpener?: HTMLButtonElement) {
    if (busy || batchController.current || (ocrOpener && !canRecognize(ocrOpener))) return
    setBusy(true)
    if (desktop) {
      try {
        if (ocrOpener) {
          const region = await nativeDesktopApi.captureScreenRegion()
          if (region) setOcrSession({ source: { name: t('ocr.captureSource'), ...region }, opener: ocrOpener })
        } else {
          await nativeDesktopApi.captureAndPinScreen()
        }
      } catch (cause) { fail(cause) } finally { setBusy(false) }
      return
    }
    if (ocrOpener) {
      setBusy(false)
      return
    }
    let stream: MediaStream | undefined
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
      const video = document.createElement('video')
      video.srcObject = stream
      video.muted = true
      await video.play()
      await new Promise((resolve) => window.setTimeout(resolve, 180))
      const canvas = document.createElement('canvas')
      canvas.width = video.videoWidth
      canvas.height = video.videoHeight
      canvas.getContext('2d')?.drawImage(video, 0, 0)
      const dataUrl = canvas.toDataURL('image/png')
      const saved = await imageApi.save({ name: `Screenshot-${timestamp()}.png`, dataUrl, width: canvas.width, height: canvas.height, createOnly: true })
      await load(saved.name)
      succeed('notice.screenshotSaved')
      recordOperation(t('operation.screenshot'), `${canvas.width} × ${canvas.height}`, 'success')
    } catch (cause) { fail(cause) } finally {
      stream?.getTracks().forEach((track) => track.stop())
      setBusy(false)
    }
  }

  function canRecognize(opener: HTMLButtonElement): boolean {
    if (ocrStatus?.available) return true
    if (ocrStatus?.component) setOcrComponentOpener(opener)
    return false
  }

  const captureSaved = useEffectEvent(async (asset: ImageAssetSummary) => {
    try {
      await load(asset.name)
      succeed('notice.screenshotSaved')
      recordOperation(t('operation.screenshot'), `${asset.width} × ${asset.height}`, 'success')
    } catch (cause) { fail(cause) }
  })
  useEffect(() => {
    if (!desktop) return
    let disposed = false
    let stop: (() => void) | undefined
    void nativeDesktopApi.getScreenCaptureShortcut().then((shortcut) => {
      if (!disposed) setCaptureShortcut(shortcut)
    }).catch(() => undefined)
    void import('@tauri-apps/api/event').then(({ listen }) => Promise.all([
      listen<string>('mootool://local-data-changed', ({ payload }) => {
        if (!disposed && payload === 'product-import') void load(undefined, true).catch(fail)
      }),
      listen<ImageAssetSummary>('mootool://screen-capture-saved', ({ payload }) => {
        if (!disposed) void captureSaved(payload)
      })
    ])).then((subscriptions) => {
      const unsubscribe = () => subscriptions.forEach(stopListening => stopListening())
      if (disposed) unsubscribe()
      else stop = unsubscribe
    }).catch(() => undefined)
    return () => { disposed = true; stop?.() }
  }, [desktop])

  function validSelection(): boolean {
    if (busy || !processingNames.length) return false
    if (processingNames.length <= MAX_IMAGE_SELECTION) return true
    fail(new ImageLocalizedError('error.selectionLimit'))
    return false
  }

  async function pinSelectedImages() {
    if (pinning || !validSelection()) return
    setPinning(true)
    try { await imageApi.pin(processingNames) }
    catch (cause) { fail(cause) }
    finally { setPinning(false) }
  }

  async function importBase64() {
    setBusy(true)
    try {
      const name = 'Base64-' + timestamp() + '.png'
      const snapshot = await encodeLibraryImage(ensureImageDataUrl(base64Input))
      if (disposedWorkspace.current) return
      const saved = await imageApi.save({ name, ...snapshot, createOnly: true })
      setPanel(null)
      setBase64Input('')
      await load(saved.name)
      succeed('notice.base64Imported')
    } catch (cause) { fail(cause) } finally { setBusy(false) }
  }

  async function exportBase64() {
    if (!current || busy) return
    setBusy(true)
    try {
      const output = current.mimeType === 'image/png' ? current.dataUrl : (await encodeLibraryImage(current.dataUrl)).dataUrl
      setBase64Output({ name: current.name, dataUrl: output })
      openPanel('base64-export')
    } catch (cause) { fail(cause) } finally { setBusy(false) }
  }

  async function copyBase64() {
    if (!base64ExportValue) return
    try {
      await clipboardApi.writeText(base64ExportValue)
      succeed('notice.base64Copied')
    } catch (cause) { fail(cause) }
  }

  async function saveBase64() {
    if (!base64Output || !base64ExportValue) return
    try {
      const stem = base64Output.name.replace(/\.[^.]+$/, '')
      const path = await userFilesApi.exportText(`${stem}.base64.txt`, base64ExportValue)
      if (path) succeed('notice.base64Exported', { path })
    } catch (cause) { fail(cause) }
  }

  async function vectorizeSelected(vectorizeOptions: ImageVectorizeOptions) {
    if (!processingNames.length || busy || batchController.current) return
    const controller = beginBatch()
    try {
      const result = await imageApi.vectorize(processingNames, vectorizeOptions, controller.signal, (progress) => {
        if (batchController.current === controller) setBatch(progress)
      })
      if (batchController.current !== controller) return
      if (!result) {
        setBatch(undefined)
        return
      }
      setBatch(result.progress)
      if (result.files.length) setBatchOutputPath(result.outputPath)
      if (result.progress.cancelled || result.progress.failures.length) {
        setFailed(result.progress.failures.length > 0)
        setNotice({ key: result.progress.cancelled ? 'batch.cancelled' : 'batch.finished' })
      } else {
        succeed(result.files.length === 1 ? 'notice.svgExportedOne' : 'notice.svgExported',
          result.files.length === 1 ? { path: result.files[0] } : { count: result.files.length })
      }
      recordOperation(t('operation.vectorize'), t('batch.summary', batchCounts(result.progress)),
        result.progress.cancelled ? 'info' : result.progress.failures.length ? 'error' : 'success')
    } catch (cause) {
      if (batchController.current === controller) {
        setBatch(undefined)
        fail(cause)
      }
    } finally {
      finishBatch(controller)
    }
  }

  async function processSelected(
    mode: 'compress' | 'watermark' | 'resize',
    transform: (source: string) => Promise<string>,
    outputMode: ImageOutputMode,
    nextFormat: ImageFormat
  ) {
    if (!processingNames.length || busy || batchController.current) return
    const suffix = { compress: 'compressed', watermark: 'watermarked', resize: 'resized' } as const
    const selectedVersions = new Map(assets.map(asset => [asset.name, asset.updatedAt]))
    const controller = beginBatch()
    let first = ''
    try {
      const result = await runImageBatch(processingNames, async (sourceName, signal) => {
        const asset = await imageApi.read(sourceName)
        signal.throwIfAborted()
        if (outputMode === 'overwrite' && selectedVersions.get(sourceName) !== asset.updatedAt) {
          throw new ImageLocalizedError('error.changed')
        }
        const dataUrl = await transform(asset.dataUrl)
        signal.throwIfAborted()
        const dimensions = await imageDimensions(dataUrl)
        signal.throwIfAborted()
        const name = outputMode === 'overwrite'
          ? overwriteImageName(sourceName, nextFormat)
          : processedImageName(sourceName, suffix[mode], nextFormat)
        const createOnly = outputMode === 'keep' || name !== sourceName
        const saved = await imageApi.save({
          name, dataUrl, ...dimensions, createOnly, expectedUpdatedAt: createOnly ? undefined : asset.updatedAt
        })
        first ||= saved.name
        if (outputMode === 'overwrite' && saved.name !== sourceName) {
          signal.throwIfAborted()
          await imageApi.delete([sourceName], { [sourceName]: asset.updatedAt })
        }
      }, controller.signal, (progress) => {
        if (batchController.current === controller) setBatch(progress)
      })
      if (batchController.current !== controller) return
      if (first) await load(first, true)
      if (batchController.current !== controller) return
      if (result.cancelled || result.failures.length) {
        setFailed(result.failures.length > 0)
        setNotice({ key: result.cancelled ? 'batch.cancelled' : 'batch.finished' })
      } else {
        succeed('notice.processed', { count: result.succeeded })
      }
      recordOperation(
        t(`operation.${mode}`), t('batch.summary', batchCounts(result)),
        result.cancelled || result.failures.length ? 'error' : 'success'
      )
    } catch (cause) {
      fail(cause)
    } finally {
      finishBatch(controller)
    }
  }

  function beginBatch(): AbortController {
    const controller = new AbortController()
    batchController.current = controller
    setBatch(startImageBatch(processingNames.length))
    setBatchOutputPath('')
    setPanel(null)
    setNativeDragActive(false)
    setCancellingBatch(false)
    setBusy(true)
    return controller
  }

  function finishBatch(controller: AbortController) {
    if (batchController.current !== controller) return
    batchController.current = undefined
    setBusy(false)
    setCancellingBatch(false)
  }

  function closeBatch() {
    if (batchController.current) {
      batchController.current.abort()
      setCancellingBatch(true)
    } else {
      setBatch(undefined)
    }
  }

  async function copyImage() {
    if (!current) return
    try {
      if (window.__TAURI_INTERNALS__) {
        const { rgba, width, height } = await dataUrlToRgba(current.dataUrl)
        const nativeImage = await TauriImage.new(rgba, width, height)
        try {
          await writeClipboardImage(nativeImage)
        } finally {
          await nativeImage.close()
        }
        succeed('notice.nativeCopied')
        return
      }
      const blob = await fetch(current.dataUrl).then((response) => response.blob())
      if (typeof ClipboardItem !== 'undefined') await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })])
      else await clipboardApi.writeText(current.dataUrl)
      succeed('notice.copied')
    } catch (cause) { fail(cause) }
  }

  async function nameImage(action: 'rename' | 'save') {
    if (!current || busy || nameDialogPending.current) return
    // A native focus event can arrive while the filename dialog is open or
    // while the new asset is being read. Do not let the background refresh
    // supersede the explicitly requested selection or its saved snapshot.
    nameDialogPending.current = true
    try {
      const rename = action === 'rename'
      const label = t(rename ? 'action.rename' : 'action.save')
      await dialog.prompt(t(rename ? 'prompt.rename' : 'prompt.save'), current.name, {
        title: label, confirmLabel: label,
        async submit(value) {
          try {
            const name = imageLibraryName(value, rename ? current.name : undefined)
            if (rename && name === current.name) return
            if (rename && assets.some(asset => asset.name === name)) throw new Error(t('error.nameExists'))
            const pixels = rename ? undefined : await encodeLibraryImage(current.dataUrl, name)
            if (disposedWorkspace.current) throw new ImageLocalizedError('error.changed')
            const saved = pixels
              ? await imageApi.save({
                name, ...pixels, createOnly: name !== current.name,
                expectedUpdatedAt: name === current.name ? current.updatedAt : undefined
              })
              : await imageApi.rename(current.name, name, current.updatedAt)
            await load(saved.name)
            succeed(rename ? 'notice.renamed' : 'notice.saved')
          } catch (cause) {
            const detail = imageError(cause)
            if (!('raw' in detail)) throw new Error(t(detail.key, detail.values))
            throw cause
          }
        }
      })
    } finally {
      nameDialogPending.current = false
    }
  }

  async function deleteSelected() {
    if (!validSelection() || !await dialog.confirm(t('confirm.delete', { count: processingNames.length }), { dangerous: true, confirmLabel: t('action.delete') })) return
    if (disposedWorkspace.current) return
    setBusy(true)
    try {
      const versions = new Map(assets.map(asset => [asset.name, asset.updatedAt]))
      const expected = Object.fromEntries(processingNames.map(name => {
        const version = versions.get(name)
        if (version === undefined) throw new ImageLocalizedError('error.changed')
        return [name, version]
      }))
      await imageApi.delete(processingNames, expected)
      setCurrent(undefined)
      setSelected([])
      await load()
      succeed('notice.deleted')
    } catch (cause) { fail(cause) } finally { setBusy(false) }
  }

  async function exportSelected() {
    if (!validSelection()) return
    setBusy(true)
    try {
      const directory = await imageApi.export(processingNames)
      if (directory === null) return
      if (directory) succeed('notice.exportedTo', { directory })
      else succeed('notice.exported', { count: processingNames.length })
    } catch (cause) { fail(cause) } finally { setBusy(false) }
  }

  function toggleSelection(name: string, checked: boolean) {
    setSelected((values) => checked ? [...new Set([...values, name])] : values.filter((value) => value !== name))
  }

  function fail(cause: unknown) {
    setFailed(true)
    setNotice(imageError(cause))
  }

  function imageError(cause: unknown): ImageNotice {
    if (cause instanceof ImageLocalizedError) {
      return { key: cause.key, values: cause.values }
    }
    if (cause instanceof ImageToolError) {
      return { key: `error.${cause.code}` }
    }
    const message = toProductError(cause).message
    if (message === 'image changed since it was loaded') return { key: 'error.changed' }
    if (message === 'an image with the requested name already exists') return { key: 'error.nameExists' }
    if (message === 'select between 1 and 100 images') return { key: 'error.selectionLimit' }
    if (message === 'vectorization supports images up to 16 megapixels') return { key: 'error.vectorSize' }
    return { raw: message }
  }

  function succeed(key: ImageMessageKey, values?: MessageValues) {
    setFailed(false)
    setNotice({ key, values })
  }

  function openPanel(mode: ProcessingMode) {
    if (mode === 'svg' && !validSelection()) return
    if (failed) succeed('notice.ready')
    setPanel(mode)
  }

  function closePanel() {
    if (busy) return
    setPanel(null)
    setBase64Output(undefined)
    setBase64Input('')
  }

  const batchProps = { busy, count: processingNames.length, onClose: closePanel }
  const base64Footer = panel === 'base64-export' ? <>
    <button className="tool-dialog-command" type="button" disabled={!base64ExportValue} onClick={() => void copyBase64()}><ClipboardCopy />{t('base64.copy')}</button>
    <button className="tool-dialog-command tool-dialog-command--primary" type="button" disabled={!base64ExportValue} onClick={() => void saveBase64()}><Download />{t('base64.save')}</button>
  </> : <>
    <button className="tool-dialog-command" type="button" disabled={busy} onClick={closePanel}>{t('dialog.cancel')}</button>
    <button className="tool-dialog-command tool-dialog-command--primary" type="button"
      disabled={busy || !base64Input.trim()} onClick={() => void importBase64()}>{t('action.import')}</button>
  </>

  return (
    <main
      className={nativeDragActive ? 'utility-workbench image-workbench image-workbench--drag-active' : 'utility-workbench image-workbench'}
      onDragOver={window.__TAURI_INTERNALS__ ? undefined : (event) => event.preventDefault()}
      onDrop={window.__TAURI_INTERNALS__ ? undefined : (event) => { event.preventDefault(); void importFiles([...event.dataTransfer.files]) }}
    >
      <h1 className="visually-hidden">{t('title')}</h1>
      <div className="image-toolbar" ref={toolbarRef}>
        <button type="button" aria-pressed={listVisible} aria-label={t('action.toggleList')} title={t('action.toggleList')} onClick={() => setListVisible((value) => !value)}><List /></button>
        <button type="button" data-priority="primary" data-image-action="screenshot" aria-label={t('action.screenshot')} disabled={busy} title={captureShortcut ? `${t('capture.pinHint')} (${captureShortcut})` : desktop ? t('capture.pinHint') : undefined}
          onClick={() => void beginCapture()}><ScanLine /><span>{t('action.screenshot')}</span></button>
        <button type="button" data-priority="secondary" data-image-action="ocr-capture" aria-label={t('ocr.capture')} disabled={busy || !canOpenOcr} title={ocrHint} onClick={(event) => void beginCapture(event.currentTarget)}><ScanText /><span>{t('ocr.capture')}</span></button>
        <button type="button" data-priority="extra" aria-label={t('action.clipboard')} title={t('action.clipboard')} disabled={busy} onClick={() => void importClipboard()}><ClipboardPaste /><span>{t('action.clipboard')}</span></button>
        <button type="button" data-priority="primary" aria-label={t('action.importImages')} title={t('action.importImages')} disabled={busy} onClick={() => void selectImages()}><FolderOpen /><span>{t('action.importImages')}</span></button>
        <button type="button" data-priority="extra" aria-label={t('action.importBase64')} title={t('action.importBase64')} disabled={busy} onClick={() => openPanel('base64-import')}><ImageDown /><span>{t('action.importBase64')}</span></button>
        {!desktop && <input ref={fileInput} hidden multiple type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,.bmp"
          onChange={(event) => { void importFiles([...event.target.files ?? []]); event.target.value = '' }} />}
        <span className="image-toolbar-spacer" data-tauri-drag-region aria-hidden="true" />
        <button type="button" data-priority="extra" data-image-action="pin" aria-label={t('action.pin')} disabled={!desktop || !processingNames.length || busy || pinning} title={t('pin.hint')}
          onClick={() => void pinSelectedImages()}><Pin /><span>{t('action.pin')}</span></button>
        <button type="button" data-priority="secondary" data-image-action="ocr-image" aria-label={t('ocr.title')} disabled={!current || busy || !canOpenOcr} title={ocrHint} onClick={(event) => {
          if (current && canRecognize(event.currentTarget)) setOcrSession({ source: current, opener: event.currentTarget })
        }}><ScanText /><span>{t('ocr.title')}</span></button>
        <button type="button" data-priority="extra" aria-label={t('action.vectorize')} title={t('action.vectorize')} disabled={!processingNames.length || busy} onClick={() => openPanel('svg')}><Shapes /><span>{t('action.vectorize')}</span></button>
        <button type="button" data-priority="secondary" aria-label={t('action.resize')} title={t('action.resize')} disabled={!processingNames.length || busy} onClick={() => openPanel('resize')}><Maximize2 /><span>{t('action.resize')}</span></button>
        <button type="button" data-priority="secondary" aria-label={t('action.compress')} title={t('action.compress')} disabled={!processingNames.length || busy} onClick={() => openPanel('compress')}><Minimize2 /><span>{t('action.compress')}</span></button>
        <button type="button" data-priority="extra" aria-label={t('action.watermark')} title={t('action.watermark')} disabled={!processingNames.length || busy} onClick={() => openPanel('watermark')}><Type /><span>{t('action.watermark')}</span></button>
        <span className="toolbar-divider" aria-hidden="true" />
        <button type="button" data-priority="primary" data-image-action="save" aria-label={t('action.save')} title={t('action.save')} disabled={!current || busy} onClick={() => void nameImage('save')}><Save /><span>{t('action.save')}</span></button>
        <button type="button" data-priority="primary" aria-label={t('action.copy')} title={t('action.copy')} disabled={!current} onClick={() => void copyImage()}><ClipboardCopy /><span>{t('action.copy')}</span></button>
        <button type="button" data-priority="extra" aria-label={t('action.exportBase64')} title={t('action.exportBase64')} disabled={!current || busy} onClick={() => void exportBase64()}><Upload /><span>{t('action.exportBase64')}</span></button>
      </div>
      <section className="image-layout">
        {nativeDragActive && <div className="image-drop-overlay"><Upload /><strong>{t('drop.title')}</strong><span>{t('drop.hint')}</span></div>}
        <ResizableColumns id="image-library" className={listVisible ? 'image-split' : 'image-split image-split--collapsed'} defaultSizes={[230, 770]} minPaneWidths={[180, 360]} primaryCollapsed={!listVisible}>
        <aside className="image-library">
          <header>
            <strong>{t('library.title')}</strong>
            <button type="button" disabled={busy} aria-label={t('action.importImages')} title={t('action.importImages')} onClick={() => void selectImages()}><ImagePlus /></button>
          </header>
          <div className="image-library-list">
            {assets.length ? assets.map((asset) => (
              <article className={current?.name === asset.name ? 'image-library-item image-library-item--active' : 'image-library-item'} key={asset.name}>
                <input type="checkbox" aria-label={t('library.select', { name: asset.name })} checked={selected.includes(asset.name)} onChange={(event) => toggleSelection(asset.name, event.target.checked)} />
                <button type="button" onClick={() => void selectAsset(asset.name)}>
                  <FileImage />
                  <span><strong>{asset.name}</strong><small>{asset.width} × {asset.height} · {formatBytes(asset.sizeBytes)}</small></span>
                </button>
              </article>
            )) : <div className="image-library-empty">{t('library.empty')}</div>}
          </div>
          <footer>
            <button type="button" disabled={busy || !current} aria-label={t('action.rename')} title={t('action.rename')} onClick={() => void nameImage('rename')}><Pencil /></button>
            <button type="button" disabled={busy || !processingNames.length} aria-label={t('action.export')} title={t('action.export')} onClick={() => void exportSelected()}><Download /></button>
            <button className="image-delete-button" type="button" disabled={busy || !processingNames.length} aria-label={t('action.delete')} title={t('action.delete')} onClick={() => void deleteSelected()}><Trash2 /></button>
          </footer>
        </aside>
        <section className="image-preview">
          <div ref={canvasRef} className={fit ? 'image-preview-canvas image-preview-canvas--fit' : 'image-preview-canvas'}
            onDoubleClick={() => {
              if (current) void imageApi.open(current.name).catch(fail)
            }}>
            {current
              ? <img src={current.dataUrl} alt={current.name} style={{ width: `${current.width * effectiveZoom}px`, height: `${current.height * effectiveZoom}px` }} />
              : <div className="image-preview-placeholder">
                <FileImage aria-hidden="true" />
                <strong>{t('preview.empty')}</strong>
                <span>{desktop ? t('drop.title') : t('preview.choose')}</span>
                <span className="image-preview-formats">{t('drop.hint')}</span>
                <button className="primary-button" type="button" disabled={busy} onClick={() => void selectImages()}>{t('action.importImages')}</button>
              </div>}
          </div>
          <footer>
            <button type="button" aria-label={t('action.zoomIn')} title={t('action.zoomIn')} disabled={!current} onClick={zoomIn}><Plus /></button>
            <button type="button" aria-label={t('action.zoomOut')} title={t('action.zoomOut')} disabled={!current} onClick={zoomOut}><Minus /></button>
            <button className="image-actual-size-button" type="button" aria-label={t('action.actualSize')} aria-pressed={!fit && effectiveZoom === 1} title={t('action.actualSize')} disabled={!current} onClick={actualSize}>1:1</button>
            <button type="button" aria-label={t('action.fit')} title={t('action.fit')} aria-pressed={fit} disabled={!current} onClick={fitImage}><Maximize2 /></button>
            <span>{current ? `${current.width} × ${current.height} · ${formatBytes(current.sizeBytes)} · ${fit ? `${t('preview.fit')} · ` : ''}${Math.round(effectiveZoom * 100)}%` : ''}</span>
          </footer>
        </section>
        </ResizableColumns>
      </section>
      <ImageResizeDialog open={panel === 'resize'} busy={busy} onClose={closePanel} names={processingNames} assets={assets}
        onConfirm={(options, mode) => void processSelected('resize', source => resizeImage(source, options), mode, options.format)} />
      <ImageCompressDialog {...batchProps} open={panel === 'compress'}
        onConfirm={(options, mode) => void processSelected('compress', source => compressImage(source, options), mode, options.format)} />
      <ImageWatermarkDialog {...batchProps} open={panel === 'watermark'}
        onConfirm={(options, mode) => void processSelected('watermark', source => watermarkImage(source, options), mode, 'auto')} />
      <ImageSvgDialog {...batchProps} open={panel === 'svg'} onConfirm={options => void vectorizeSelected(options)} />
      {(panel === 'base64-import' || panel === 'base64-export') && (
        <ToolDialog title={t(panel === 'base64-import' ? 'panel.base64Import' : 'panel.base64Export')} closeLabel={t('dialog.close')}
          width={720} onClose={closePanel} footer={base64Footer}>
          <div className="image-processing">
            {panel === 'base64-import' ? (
              <textarea data-dialog-initial-focus spellCheck={false} aria-label={t('base64.placeholder')} value={base64Input}
                placeholder={t('base64.placeholder')} onChange={event => setBase64Input(event.target.value)} />
            ) : <>
              <label className="image-base64-mode"><input type="checkbox" checked={base64DataUrl}
                onChange={event => setBase64DataUrl(event.target.checked)} />{t('base64.includePrefix')}</label>
              <textarea readOnly spellCheck={false} value={base64ExportValue} aria-label={t('base64.output')} />
            </>}
            {failed && <p className="image-processing-error" role="alert">{noticeText}</p>}
          </div>
        </ToolDialog>
      )}
      {batch && <ToolDialog
        title={t('batch.title')} closeLabel={t(busy ? 'dialog.cancel' : 'dialog.close')} onClose={closeBatch} width={560}
        footer={<button className="tool-dialog-command" data-dialog-initial-focus type="button" disabled={busy && cancellingBatch} onClick={closeBatch}>
          {t(busy ? cancellingBatch ? 'batch.cancelling' : 'dialog.cancel' : 'dialog.close')}
        </button>}>
        <div className="image-batch-progress" role="status">
          {batchOutputPath && <code className="image-batch-output">{batchOutputPath}</code>}
          <progress aria-label={t('batch.title')} value={batch.completed} max={batch.total} />
          <span>{busy ? batch.current || t('batch.working') : t(batch.cancelled ? 'batch.cancelled' : 'batch.finished')}</span>
          <span>{t('batch.summary', batchCounts(batch))}</span>
        </div>
        {batch.failures.length > 0 && <ul className="image-batch-failures">
          {batch.failures.map(({ name, error }) => {
            const detail = imageError(error)
            return <li key={name}><strong>{name}</strong><span>{'raw' in detail ? detail.raw : t(detail.key, detail.values)}</span></li>
          })}
        </ul>}
      </ToolDialog>}
      {noticeVisible && !batch && !ocrSession && !ocrComponentOpener && (!failed || !panel) && (
        <div className={failed ? 'image-notice image-notice--error' : 'image-notice'}>
          {failed ? <TriangleAlert size={18} /> : <CheckCircle2 size={18} />}
          <span role={failed ? 'alert' : 'status'}>{noticeText}</span>
          <button type="button" aria-label={t('dialog.close')} onClick={() => succeed('notice.ready')}><X size={15} /></button>
        </div>
      )}
      {ocrComponentOpener && ocrStatus?.component && <OcrComponentDialog initial={ocrStatus.component} opener={ocrComponentOpener} onClose={() => {
        setOcrComponentOpener(null)
        refreshOcrStatus()
      }} />}
      {ocrSession && <ImageOcrDialog {...ocrSession} status={ocrStatus} onClose={() => {
        setOcrSession(null)
        if (ocrStatus?.component) refreshOcrStatus()
      }} />}
      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
    </main>
  )
}

async function readImportFile(file: File) {
  const bmp = /^(?:image\/(?:bmp|x-ms-bmp))$/i.test(file.type) || (!file.type && /\.bmp$/i.test(file.name))
  if (!bmp && !/^image\/(png|jpeg|webp|gif)$/i.test(file.type)) {
    throw new ImageLocalizedError('error.unsupportedFormat', { file: file.name })
  }
  if (file.size > 20 * 1024 * 1024) {
    throw new ImageLocalizedError('error.fileLimit', { file: file.name })
  }
  const encoded = await fileToDataUrl(file)
  const dataUrl = bmp ? encoded.replace(/^data:[^;]*;/i, 'data:image/bmp;') : encoded
  return { dataUrl, ...await imageDimensions(dataUrl) }
}

async function readSystemImage() {
  if (!window.__TAURI_INTERNALS__) {
    if (!navigator.clipboard?.read) throw new ImageLocalizedError('error.clipboardRead')
    const file = await clipboardApi.readImageFile()
    if (!file) throw new ImageLocalizedError('error.clipboardEmpty')
    return readImportFile(file)
  }

  const image = await readClipboardImage()
  try {
    const { width, height } = await image.size()
    if (!width || !height || width > 50_000 || height > 50_000 || width * height * 4 > 80 * 1024 * 1024) {
      throw new ImageLocalizedError('error.clipboardDimensions')
    }
    const rgba = await image.rgba()
    if (rgba.byteLength !== width * height * 4) throw new ImageLocalizedError('error.clipboardDimensions')
    return { dataUrl: rgbaToPngDataUrl(rgba, width, height), width, height }
  } finally {
    await image.close()
  }
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new ImageLocalizedError('error.fileRead'))
    reader.readAsDataURL(file)
  })
}

function rgbaToPngDataUrl(rgba: Uint8Array, width: number, height: number): string {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new ImageLocalizedError('error.imageCanvas')
  const pixels = new Uint8ClampedArray(rgba.byteLength)
  pixels.set(rgba)
  context.putImageData(new ImageData(pixels, width, height), 0, 0)
  return canvas.toDataURL('image/png')
}

async function dataUrlToRgba(dataUrl: string): Promise<{ rgba: Uint8Array; width: number; height: number }> {
  const image = await loadImage(dataUrl)
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')
  if (!context) throw new ImageLocalizedError('error.imageCanvas')
  context.drawImage(image, 0, 0)
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
  return { rgba: new Uint8Array(pixels.data), width: canvas.width, height: canvas.height }
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new ImageLocalizedError('error.decode'))
    image.src = dataUrl
  })
}

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / 1024 ** 2).toFixed(2)} MiB`
}
