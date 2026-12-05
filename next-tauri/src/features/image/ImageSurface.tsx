import {
  CheckCircle2,
  ClipboardCopy,
  ClipboardPaste,
  Crop,
  Download,
  FileImage,
  FolderOpen,
  List,
  ImageDown,
  ImagePlus,
  ImageUp,
  Maximize2,
  Scaling,
  Minus,
  Monitor,
  Pencil,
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
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import {
  useLocalizedMessages,
  type LocalizedMessageKey,
  type MessageValues
} from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { imageApi } from '../../platform/api/imageApi'
import { userFilesApi } from '../../platform/api/userFilesApi'
import { nativeDesktopApi } from '../../platform/api/nativeDesktopApi'
import { ocrApi } from '../../platform/api/ocrApi'
import type { OcrSource, OcrStatus } from '../../platform/contracts/ocr'
import { ImageOcrDialog } from './ImageOcrDialog'
import type { ImageAsset, ImageAssetSummary, ImageBatchProgress, ImageVectorizeOptions } from '../../platform/contracts/image'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { useOperationHistory } from '../history/useOperationHistory'
import { useDesktopDialog } from '../../shared/DesktopDialogProvider'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { ToolDialog } from '../../shared/ToolDialog'
import { toProductError } from '../../shared/errors'
import {
  compressImage,
  ensureImageDataUrl,
  resizeGeometry,
  resizeImage,
  ImageToolError,
  imageDimensions,
  overwriteImageName,
  processedImageName,
  type ImageOutputMode,
  type ResizeImageOptions,
  watermarkImage,
  type ImageFormat,
  type WatermarkPosition
} from './imageTools'
import { claimScreenAction, subscribeScreenAction } from '../../app/screenTrayAction'
import { imageMessages } from './imageMessages'
import { runImageBatch, startImageBatch } from './imageBatch'

type ImageMessageKey = LocalizedMessageKey<typeof imageMessages>
type ImageNotice = { key: ImageMessageKey; values?: MessageValues } | { raw: string }
type ProcessingMode = 'compress' | 'watermark' | 'resize' | 'base64-import' | 'base64-export' | 'svg'
const processingTitles = {
  compress: 'panel.compress', watermark: 'panel.watermark', resize: 'panel.resize',
  'base64-import': 'panel.base64Import', 'base64-export': 'panel.base64Export', svg: 'panel.svg'
} as const
const processingActions = {
  'base64-import': 'action.import', svg: 'svg.start', resize: 'resize.start',
  compress: 'action.startCompress', watermark: 'action.addWatermark'
} as const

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

function ImageWorkspace({ listVisible, children }: { listVisible: boolean; children: [ReactElement, ReactElement] }) {
  if (!listVisible) return <div className="image-split image-split--collapsed">{children[1]}</div>
  return (
    <ResizableColumns id="image-library" className="image-split" initialPrimary={230} defaultSizes={[230, 770]} minPrimary={180} minSecondary={360}>
      {children[0]}
      {children[1]}
    </ResizableColumns>
  )
}

export function ImageSurface() {
  const dialog = useDesktopDialog()
  const { t } = useLocalizedMessages(imageMessages)
  const fileInput = useRef<HTMLInputElement>(null)
  const [assets, setAssets] = useState<ImageAssetSummary[]>([])
  const [listVisible, setListVisible] = useState(true)
  const [current, setCurrent] = useState<ImageAsset>()
  const currentName = useRef<string | undefined>(undefined)
  currentName.current = current?.name
  const [selected, setSelected] = useState<string[]>([])
  const [zoom, setZoom] = useState(1)
  const [fit, setFit] = useState(true)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<ImageNotice>({ key: 'notice.ready' })
  const [failed, setFailed] = useState(false)
  const [panel, setPanel] = useState<ProcessingMode | null>(null)
  const [batch, setBatch] = useState<ImageBatchProgress>()
  const [batchOutputPath, setBatchOutputPath] = useState('')
  const [cancellingBatch, setCancellingBatch] = useState(false)
  const batchController = useRef<AbortController | undefined>(undefined)
  const [resizePreset, setResizePreset] = useState<'small' | 'medium' | 'large' | 'custom'>('medium')
  const [resizeWidth, setResizeWidth] = useState('1280')
  const [resizeHeight, setResizeHeight] = useState('720')
  const [resizeFit, setResizeFit] = useState<ResizeImageOptions['fit']>('fit')
  const [resizeShrinkOnly, setResizeShrinkOnly] = useState(true)
  const [resizeFormat, setResizeFormat] = useState<ImageFormat>('auto')
  const [outputMode, setOutputMode] = useState<ImageOutputMode>('keep')
  const [base64Input, setBase64Input] = useState('')
  const [base64DataUrl, setBase64DataUrl] = useState(true)
  const [quality, setQuality] = useState(0.8)
  const [scale, setScale] = useState(1)
  const [format, setFormat] = useState<ImageFormat>('auto')
  const [watermarkText, setWatermarkText] = useState('MooTool')
  const [watermarkOpacity, setWatermarkOpacity] = useState(0.5)
  const [watermarkColor, setWatermarkColor] = useState('#FFFFFF')
  const [watermarkSize, setWatermarkSize] = useState<'auto' | 'small' | 'medium' | 'large'>('auto')
  const [watermarkPosition, setWatermarkPosition] = useState<WatermarkPosition>('bottom-right')
  const [watermarkDiagonal, setWatermarkDiagonal] = useState(false)
  const [vectorizeOptions, setVectorizeOptions] = useState<ImageVectorizeOptions>({
    preset: 'poster',
    colorCount: 16,
    detail: 'medium',
    filterSpeckle: 8
  })
  const [nativeDragActive, setNativeDragActive] = useState(false)
  const [captureAssets, setCaptureAssets] = useState<ImageAsset[]>([])
  const [captureIntent, setCaptureIntent] = useState<'save' | 'ocr'>('save')
  const [ocrStatus, setOcrStatus] = useState<OcrStatus | null>(null)
  const [ocrSource, setOcrSource] = useState<OcrSource | null>(null)
  const ocrHint = !ocrStatus ? t('ocr.working') : ocrStatus.available ? t('ocr.local') : t(`ocr.unavailable.${ocrStatus.reason ?? 'component'}`)
  const noticeText = 'raw' in notice ? notice.raw : t(notice.key, notice.values)
  const base64ExportValue = current
    ? base64DataUrl ? current.dataUrl : current.dataUrl.slice(current.dataUrl.indexOf(',') + 1)
    : ''

  const load = useCallback(async (preferredName?: string) => {
    try {
      const next = await imageApi.list()
      setAssets(next)
      const name = preferredName ?? currentName.current
      const available = next.find((item) => item.name === name) ?? next[0]
      if (!available) {
        setCurrent(undefined)
        setSelected([])
        return
      }
      setCurrent(await imageApi.read(available.name))
      setSelected((values) => values.length ? values.filter((value) => next.some((item) => item.name === value)) : [available.name])
      if (available.name !== currentName.current) setFit(true)
    } catch (cause) { fail(cause) }
  }, [])

  useEffect(() => { void load() }, [])
  useEffect(() => () => {
    batchController.current?.abort()
    batchController.current = undefined
  }, [])
  useEffect(() => { void ocrApi.status().then(setOcrStatus).catch(() => setOcrStatus({ available: false, engine: null, languages: [], reason: 'component' })) }, [])

  const processingNames = useMemo(() => selected.length ? selected : current ? [current.name] : [], [current, selected])
  const session = useMemo(() => ({
    digest: JSON.stringify({ names: assets.map((item) => item.name), current: current?.name, zoom, fit, panel }),
    summary: current
      ? `${current.name} · ${current.width}×${current.height} · ${formatBytes(current.sizeBytes)}`
      : t('session.library', { count: assets.length })
  }), [assets, current, fit, panel, t, zoom])
  const { reportError } = useToolSessionReport('image', session.digest, session.summary)
  const recordOperation = useOperationHistory('image')

  useEffect(() => {
    if (!window.__TAURI_INTERNALS__) return
    let disposed = false
    let unlisten: (() => void) | undefined
    void getCurrentWebview().onDragDropEvent((event) => {
      if (batchController.current) return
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
    try {
      setCurrent(await imageApi.read(name))
      setZoom(1)
      setFit(true)
      if (!selected.includes(name)) setSelected([name])
    } catch (cause) { fail(cause) }
  }

  async function importFiles(files: File[]) {
    if (!files.length || busy || batchController.current) return
    setBusy(true)
    let first = ''
    try {
      for (const file of files.slice(0, 50)) {
        if (!/^image\/(png|jpeg|webp|gif)$/i.test(file.type)) {
          throw new ImageLocalizedError('error.unsupportedFormat', { file: file.name })
        }
        if (file.size > 20 * 1024 * 1024) {
          throw new ImageLocalizedError('error.fileLimit', { file: file.name })
        }
        const dataUrl = await fileToDataUrl(file)
        const dimensions = await imageDimensions(dataUrl)
        const saved = await imageApi.save({ name: file.name, dataUrl, ...dimensions })
        first ||= saved.name
      }
      await load(first)
      const count = Math.min(files.length, 50)
      succeed('notice.imported', { count })
      recordOperation(t('operation.import'), t('operation.imageCount', { count }), 'success')
    } catch (cause) { fail(cause) } finally { setBusy(false) }
  }

  async function importClipboard() {
    try {
      if (window.__TAURI_INTERNALS__) {
        const clipboardImage = await readClipboardImage()
        try {
          const [{ width, height }, rgba] = await Promise.all([clipboardImage.size(), clipboardImage.rgba()])
          if (!width || !height || width > 50_000 || height > 50_000 || rgba.byteLength > 80 * 1024 * 1024) {
            throw new ImageLocalizedError('error.clipboardDimensions')
          }
          const dataUrl = rgbaToPngDataUrl(rgba, width, height)
          const saved = await imageApi.save({ name: `Clipboard-${timestamp()}.png`, dataUrl, width, height })
          await load(saved.name)
          succeed('notice.clipboardImported')
          recordOperation(t('operation.clipboardImport'), `${width}×${height}`, 'success')
          return
        } finally {
          await clipboardImage.close()
        }
      }
      if (!navigator.clipboard.read) throw new ImageLocalizedError('error.clipboardRead')
      const items = await navigator.clipboard.read()
      for (const item of items) {
        const mimeType = item.types.find((type) => type.startsWith('image/'))
        if (!mimeType) continue
        const blob = await item.getType(mimeType)
        await importFiles([new File([blob], `Clipboard-${timestamp()}.${mimeExtension(mimeType)}`, { type: mimeType })])
        return
      }
      throw new ImageLocalizedError('error.clipboardEmpty')
    } catch (cause) { fail(cause) }
  }

  async function beginCapture(intent: 'save' | 'ocr') {
    if (busy || batchController.current || (intent === 'ocr' && !ocrStatus?.available)) return
    setCaptureIntent(intent)
    setBusy(true)
    if (window.__TAURI_INTERNALS__) {
      try {
        succeed('notice.capturing')
        const result = await nativeDesktopApi.captureDisplays()
        const captured = await Promise.all(result.assets.map((asset) => imageApi.read(asset.name)))
        setCaptureAssets(captured)
        succeed('notice.displaysCaptured', { count: result.monitorCount })
      } catch (cause) {
        setCaptureIntent('save')
        fail(cause)
      } finally {
        setBusy(false)
      }
      return
    }
    if (intent === 'ocr') {
      setCaptureIntent('save')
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
      const saved = await imageApi.save({ name: `Screenshot-${timestamp()}.png`, dataUrl, width: canvas.width, height: canvas.height })
      await load(saved.name)
      succeed('notice.screenshotSaved')
      recordOperation(t('operation.screenshot'), `${canvas.width} × ${canvas.height}`, 'success')
    } catch (cause) { fail(cause) } finally {
      stream?.getTracks().forEach((track) => track.stop())
      setBusy(false)
    }
  }

  const beginCaptureRef = useRef(beginCapture)
  beginCaptureRef.current = beginCapture
  useEffect(() => subscribeScreenAction((request) => {
    if (request.kind !== 'capture' || !claimScreenAction(request)) return
    void beginCaptureRef.current('save')
  }), [])

  async function importBase64() {
    setBusy(true)
    try {
      const dataUrl = ensureImageDataUrl(base64Input)
      const dimensions = await imageDimensions(dataUrl)
      const mimeType = dataUrl.match(/^data:([^;]+)/)?.[1] ?? 'image/png'
      const saved = await imageApi.save({ name: `Base64-${timestamp()}.${mimeExtension(mimeType)}`, dataUrl, ...dimensions })
      setPanel(null)
      setBase64Input('')
      await load(saved.name)
      succeed('notice.base64Imported')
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
    if (!current || !base64ExportValue) return
    try {
      const stem = current.name.replace(/\.[^.]+$/, '')
      const path = await userFilesApi.exportText(`${stem}.base64.txt`, base64ExportValue)
      if (path) succeed('notice.base64Exported', { path })
    } catch (cause) { fail(cause) }
  }

  async function vectorizeSelected() {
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

  const resizeOptions: ResizeImageOptions = {
    width: resizeWidth === '' ? null : Number(resizeWidth),
    height: resizeHeight === '' ? null : Number(resizeHeight),
    fit: resizeFit,
    shrinkOnly: resizeShrinkOnly,
    format: resizeFormat
  }
  const resizePreview = processingNames.map((name) => {
    const asset = assets.find((item) => item.name === name)
    if (!asset) return { name, output: '—', ready: false }
    try {
      const geometry = resizeGeometry(asset.width, asset.height, resizeOptions)
      return { name, output: `${geometry.width} × ${geometry.height}`, ready: true }
    } catch (cause) {
      return { name, output: cause instanceof ImageToolError ? t(`error.${cause.code}`) : '—', ready: false }
    }
  })
  const resizeReady = resizePreview.length > 0 && resizePreview.every((row) => row.ready)

  async function saveProcessed(sourceName: string, dataUrl: string, dimensions: { width: number; height: number }, suffix: 'compressed' | 'watermarked' | 'resized', nextFormat: ImageFormat) {
    const name = outputMode === 'overwrite' ? overwriteImageName(sourceName, nextFormat) : processedImageName(sourceName, suffix, nextFormat)
    const saved = await imageApi.save({ name, dataUrl, ...dimensions, createOnly: outputMode === 'keep' || name !== sourceName })
    if (outputMode === 'overwrite' && saved.name !== sourceName) await imageApi.delete([sourceName])
    return saved
  }

  function selectResizePreset(value: 'small' | 'medium' | 'large' | 'custom') {
    setResizePreset(value)
    const presets = { small: ['640', '480'], medium: ['1280', '720'], large: ['1920', '1080'] } as const
    if (value !== 'custom') {
      setResizeWidth(presets[value][0])
      setResizeHeight(presets[value][1])
    }
  }

  async function processSelected(mode: 'compress' | 'watermark' | 'resize') {
    if (!processingNames.length || busy || batchController.current || (mode === 'resize' && !resizeReady)) return
    const transform = {
      compress: (source: string) => compressImage(source, { quality, scale, format }),
      watermark: (source: string) => watermarkImage(source, {
        text: watermarkText, opacity: watermarkOpacity, color: watermarkColor,
        fontSize: watermarkSize, position: watermarkPosition, diagonal: watermarkDiagonal
      }),
      resize: (source: string) => resizeImage(source, resizeOptions)
    }[mode]
    const suffix = { compress: 'compressed', watermark: 'watermarked', resize: 'resized' } as const
    const outputFormat = mode === 'compress' ? format : mode === 'resize' ? resizeFormat : 'auto'

    const controller = beginBatch()
    let first = ''
    try {
      const result = await runImageBatch(processingNames, async (name, signal) => {
        const asset = await imageApi.read(name)
        signal.throwIfAborted()
        const dataUrl = await transform(asset.dataUrl)
        const dimensions = await imageDimensions(dataUrl)
        signal.throwIfAborted()
        const saved = await saveProcessed(asset.name, dataUrl, dimensions, suffix[mode], outputFormat)
        first ||= saved.name
      }, controller.signal, (progress) => {
        if (batchController.current === controller) setBatch(progress)
      })
      if (batchController.current !== controller) return
      if (first) await load(first)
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

  async function renameCurrent() {
    if (!current) return
    const nextName = await dialog.prompt(t('prompt.rename'), current.name)
    if (!nextName || nextName === current.name) return
    try {
      const renamed = await imageApi.rename(current.name, nextName)
      await load(renamed.name)
      succeed('notice.renamed')
    } catch (cause) { fail(cause) }
  }

  async function saveCurrent() {
    if (!current) return
    const name = (await dialog.prompt(t('prompt.save'), current.name))?.trim()
    if (!name) return
    try {
      const { dataUrl, width, height } = current
      const saved = await imageApi.save({ name, dataUrl, width, height, createOnly: name !== current.name })
      await load(saved.name)
      succeed('notice.saved')
    } catch (cause) { fail(cause) }
  }

  async function deleteSelected() {
    if (!processingNames.length || !await dialog.confirm(t('confirm.delete', { count: processingNames.length }), { dangerous: true })) return
    try {
      await imageApi.delete(processingNames)
      setCurrent(undefined)
      setSelected([])
      await load()
      succeed('notice.deleted')
    } catch (cause) { fail(cause) }
  }

  async function exportSelected() {
    try {
      const exported = await imageApi.export(processingNames)
      if (exported) {
        succeed(exported.length === 1 ? 'notice.exportedOne' : 'notice.exported',
          exported.length === 1 ? { path: exported[0] ?? '' } : { count: exported.length })
      }
    } catch (cause) { fail(cause) }
  }

  async function cancelCapture() {
    const names = captureAssets.map((asset) => asset.name)
    setCaptureAssets([])
    setCaptureIntent('save')
    try {
      if (names.length) await imageApi.delete(names)
      succeed('notice.captureCancelled')
    } catch (cause) { fail(cause) }
  }

  async function openCapturedText(dataUrl: string, width: number, height: number) {
    const discard = captureAssets.map((item) => item.name)
    if (discard.length) await imageApi.delete(discard)
    setCaptureAssets([])
    setCaptureIntent('save')
    setOcrSource({ name: t('ocr.captureSource'), dataUrl, width, height })
  }

  async function keepFullCapture(asset: ImageAsset) {
    setBusy(true)
    try {
      if (captureIntent === 'ocr') {
        await openCapturedText(asset.dataUrl, asset.width, asset.height)
        return
      }
      const discard = captureAssets.filter((item) => item.name !== asset.name).map((item) => item.name)
      if (discard.length) await imageApi.delete(discard)
      setCaptureAssets([])
      await load(asset.name)
      succeed('notice.fullSaved', { width: asset.width, height: asset.height })
      recordOperation(
        t('operation.screenshot'),
        t('operation.fullSize', { width: asset.width, height: asset.height }),
        'success'
      )
    } catch (cause) { fail(cause) } finally { setBusy(false) }
  }

  async function saveCaptureRegion(asset: ImageAsset, selection: CropRegion) {
    setBusy(true)
    try {
      const dataUrl = await cropDataUrl(asset.dataUrl, selection)
      if (captureIntent === 'ocr') {
        await openCapturedText(dataUrl, selection.width, selection.height)
        return
      }
      const saved = await imageApi.save({
        name: `Screenshot-${timestamp()}.png`,
        dataUrl,
        width: selection.width,
        height: selection.height
      })
      const discard = captureAssets.map((item) => item.name)
      if (discard.length) await imageApi.delete(discard)
      setCaptureAssets([])
      await load(saved.name)
      succeed('notice.regionSaved', { width: selection.width, height: selection.height })
      recordOperation(t('operation.regionScreenshot'), `${selection.width}×${selection.height}`, 'success')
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
    return { raw: toProductError(cause).message }
  }

  function succeed(key: ImageMessageKey, values?: MessageValues) {
    setFailed(false)
    setNotice({ key, values })
  }

  function openPanel(mode: ProcessingMode) {
    if (failed) succeed('notice.ready')
    setPanel(mode)
  }

  const panelFooter = panel === 'base64-export' ? <>
    <button className="tool-dialog-command" type="button" disabled={!base64ExportValue} onClick={() => void copyBase64()}><ClipboardCopy />{t('base64.copy')}</button>
    <button className="tool-dialog-command tool-dialog-command--primary" type="button" disabled={!base64ExportValue} onClick={() => void saveBase64()}><Download />{t('base64.save')}</button>
  </> : panel && <>
    <button className="tool-dialog-command" type="button" disabled={busy} onClick={() => setPanel(null)}>{t('dialog.cancel')}</button>
    <button className="tool-dialog-command tool-dialog-command--primary" type="button"
      disabled={busy || (panel === 'resize' && !resizeReady) || (panel === 'watermark' && !watermarkText.trim()) || (panel === 'base64-import' && !base64Input.trim())}
      onClick={() => {
        if (panel === 'base64-import') void importBase64()
        else if (panel === 'svg') void vectorizeSelected()
        else void processSelected(panel)
      }}>
      {t(processingActions[panel])}
    </button>
  </>

  return (
    <main
      className={nativeDragActive ? 'utility-workbench image-workbench image-workbench--drag-active' : 'utility-workbench image-workbench'}
      onDragOver={window.__TAURI_INTERNALS__ ? undefined : (event) => event.preventDefault()}
      onDrop={window.__TAURI_INTERNALS__ ? undefined : (event) => { event.preventDefault(); void importFiles([...event.dataTransfer.files]) }}
    >
      <h1 className="visually-hidden">{t('title')}</h1>
      <div className="image-toolbar">
        <button type="button" aria-pressed={listVisible} aria-label={t('action.toggleList')} title={t('action.toggleList')} onClick={() => setListVisible((value) => !value)}><List /></button>
        <button type="button" disabled={busy} onClick={() => void beginCapture('save')}><ScanLine />{t('action.screenshot')}</button>
        <button type="button" disabled={busy || !ocrStatus?.available} title={ocrHint} onClick={() => void beginCapture('ocr')}><ScanText />{t('ocr.capture')}</button>
        <button type="button" disabled={busy} onClick={() => void importClipboard()}><ClipboardPaste />{t('action.clipboard')}</button>
        <button type="button" disabled={busy} onClick={() => fileInput.current?.click()}><FolderOpen />{t('action.importImages')}</button>
        <button type="button" disabled={busy} onClick={() => openPanel('base64-import')}><ImageDown />{t('action.importBase64')}</button>
        <input ref={fileInput} hidden multiple type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(event) => { void importFiles([...event.target.files ?? []]); event.target.value = '' }} />
        <span className="image-toolbar-spacer" data-tauri-drag-region aria-hidden="true" />
        <button type="button" disabled={!current || busy || !ocrStatus?.available} title={ocrHint} onClick={() => current && setOcrSource(current)}><ScanText />{t('ocr.title')}</button>
        <button type="button" disabled={!processingNames.length || busy} onClick={() => openPanel('svg')}><Shapes />{t('action.vectorize')}</button>
        <button type="button" disabled={!processingNames.length || busy} onClick={() => openPanel('resize')}><Scaling />{t('action.resize')}</button>
        <button type="button" disabled={!processingNames.length || busy} onClick={() => openPanel('compress')}><Minus />{t('action.compress')}</button>
        <button type="button" disabled={!processingNames.length || busy} onClick={() => openPanel('watermark')}><Type />{t('action.watermark')}</button>
        <button type="button" disabled={!current || busy} onClick={() => void saveCurrent()}><Save />{t('action.save')}</button>
        <button type="button" disabled={!current} onClick={() => void copyImage()}><ClipboardCopy />{t('action.copy')}</button>
        <button type="button" disabled={!current || busy} onClick={() => openPanel('base64-export')}><ImageUp />{t('action.exportBase64')}</button>
      </div>
      <section className="image-layout">
        {nativeDragActive && <div className="image-drop-overlay"><Upload /><strong>{t('drop.title')}</strong><span>{t('drop.hint')}</span></div>}
        <ImageWorkspace listVisible={listVisible}>
        <aside className="image-library">
          <header>
            <strong>{t('library.title')}</strong>
            <button type="button" disabled={busy} aria-label={t('action.importImages')} title={t('action.importImages')} onClick={() => fileInput.current?.click()}><ImagePlus /></button>
          </header>
          <div>
            {assets.length ? assets.map((asset) => (
              <article className={current?.name === asset.name ? 'image-library-item image-library-item--active' : 'image-library-item'} key={asset.name}>
                <input type="checkbox" aria-label={t('library.select', { name: asset.name })} checked={selected.includes(asset.name)} onChange={(event) => toggleSelection(asset.name, event.target.checked)} />
                <button type="button" onClick={() => void selectAsset(asset.name)}>
                  <FileImage />
                  <span><strong>{asset.name}</strong><small>{asset.width}×{asset.height} · {formatBytes(asset.sizeBytes)}</small></span>
                </button>
              </article>
            )) : <div className="image-empty">{t('library.empty')}</div>}
          </div>
          <footer>
            <button type="button" disabled={!current} title={t('action.rename')} onClick={() => void renameCurrent()}><Pencil /></button>
            <button type="button" disabled={!processingNames.length} title={t('action.export')} onClick={() => void exportSelected()}><Download /></button>
            <button type="button" disabled={!processingNames.length} title={t('action.delete')} onClick={() => void deleteSelected()}><Trash2 /></button>
          </footer>
        </aside>
        <section className="image-preview">
          <div className={fit ? 'image-preview-canvas image-preview-canvas--fit' : 'image-preview-canvas'}>
            {current
              ? <img src={current.dataUrl} alt={current.name} style={fit ? undefined : { width: `${current.width * zoom}px`, height: `${current.height * zoom}px` }} />
              : <div className="image-empty"><FileImage />{t('preview.empty')}</div>}
          </div>
          <footer>
            <button type="button" title={t('action.zoomOut')} disabled={!current} onClick={() => { setFit(false); setZoom((value) => Math.max(0.1, value * 0.9)) }}><Minus /></button>
            <button type="button" title={t('action.zoomIn')} disabled={!current} onClick={() => { setFit(false); setZoom((value) => Math.min(5, value * 1.1)) }}><Plus /></button>
            <button type="button" aria-label={t('action.actualSize')} aria-pressed={!fit && zoom === 1} title={t('action.actualSize')} disabled={!current} onClick={() => { setFit(false); setZoom(1) }}>1:1</button>
            <button type="button" title={t('action.fit')} aria-pressed={fit} disabled={!current} onClick={() => setFit(true)}><Maximize2 /></button>
            <span>{current ? `${current.width} × ${current.height} · ${formatBytes(current.sizeBytes)} · ${fit ? t('preview.fit') : `${Math.round(zoom * 100)}%`}` : ''}</span>
          </footer>
        </section>
        </ImageWorkspace>
      </section>
      {panel && (
          <ProcessingDialog mode={panel} onClose={() => { if (!busy) setPanel(null) }} footer={panelFooter}>
            {panel === 'base64-import' ? <>
              <textarea data-dialog-initial-focus aria-label={t('base64.placeholder')} value={base64Input} placeholder={t('base64.placeholder')} onChange={(event) => setBase64Input(event.target.value)} />
            </> : panel === 'base64-export' ? <>
              <label className="image-base64-mode"><input type="checkbox" checked={base64DataUrl} onChange={(event) => setBase64DataUrl(event.target.checked)} />{t('base64.includePrefix')}</label>
              <textarea readOnly value={base64ExportValue} aria-label={t('base64.output')} />
            </> : panel === 'svg' ? <>
              <label>{t('svg.preset')} <select value={vectorizeOptions.preset} onChange={(event) => setVectorizeOptions((value) => ({ ...value, preset: event.target.value as ImageVectorizeOptions['preset'] }))}><option value="poster">{t('svg.poster')}</option><option value="photo">{t('svg.photo')}</option><option value="bw">{t('svg.bw')}</option></select></label>
              <label>{t('svg.colors')} <input type="number" min="2" max="64" disabled={vectorizeOptions.preset === 'bw'} value={vectorizeOptions.colorCount} onChange={(event) => setVectorizeOptions((value) => ({ ...value, colorCount: Math.min(64, Math.max(2, Number(event.target.value) || 2)) }))} /></label>
              <label>{t('svg.detail')} <select value={vectorizeOptions.detail} onChange={(event) => setVectorizeOptions((value) => ({ ...value, detail: event.target.value as ImageVectorizeOptions['detail'] }))}><option value="low">{t('svg.low')}</option><option value="medium">{t('svg.medium')}</option><option value="high">{t('svg.high')}</option></select></label>
              <label>{t('svg.speckle')} <input type="number" min="0" max="128" value={vectorizeOptions.filterSpeckle} onChange={(event) => setVectorizeOptions((value) => ({ ...value, filterSpeckle: Math.min(128, Math.max(0, Number(event.target.value) || 0)) }))} /></label>
              <p className="image-vectorize-hint">{t('svg.hint')}</p>
            </> : panel === 'resize' ? <>
              <label>{t('resize.preset')} <select aria-label={t('resize.preset')} value={resizePreset} onChange={(event) => selectResizePreset(event.target.value as 'small' | 'medium' | 'large' | 'custom')}><option value="small">{t('resize.small')} · 640 × 480</option><option value="medium">{t('resize.medium')} · 1280 × 720</option><option value="large">{t('resize.large')} · 1920 × 1080</option><option value="custom">{t('resize.custom')}</option></select></label>
              <label>{t('resize.width')} <input type="number" min={1} max={16384} placeholder={t('resize.auto')} value={resizeWidth} onChange={(event) => { setResizeWidth(event.target.value); setResizePreset('custom') }} /></label>
              <label>{t('resize.height')} <input type="number" min={1} max={16384} placeholder={t('resize.auto')} value={resizeHeight} onChange={(event) => { setResizeHeight(event.target.value); setResizePreset('custom') }} /></label>
              <p>{t('resize.dimensionsHint')}</p>
              <label>{t('resize.mode')} <select aria-label={t('resize.mode')} value={resizeFit} onChange={(event) => setResizeFit(event.target.value as ResizeImageOptions['fit'])}><option value="fit">{t('resize.fit')}</option><option value="fill">{t('resize.fill')}</option><option value="stretch">{t('resize.stretch')}</option></select></label>
              <label>{t('compress.format')} <select value={resizeFormat} onChange={(event) => setResizeFormat(event.target.value as ImageFormat)}><option value="auto">{t('compress.auto')}</option><option value="png">PNG</option><option value="jpeg">JPEG</option></select></label>
              <label><input type="checkbox" checked={resizeShrinkOnly} onChange={(event) => setResizeShrinkOnly(event.target.checked)} />{t('resize.shrinkOnly')}</label>
              <p>{t(resizeFit === 'fit' ? 'resize.fitHint' : resizeFit === 'fill' ? 'resize.fillHint' : 'resize.stretchHint')}</p>
              <ul>{resizePreview.map((row) => <li key={row.name}>{row.name} → {row.output ?? '—'}</li>)}</ul>
              <OutputMode value={outputMode} onChange={setOutputMode} />
            </> : panel === 'compress' ? <>
              <label>{t('compress.quality')} <input type="range" min="10" max="100" value={Math.round(quality * 100)} onChange={(event) => setQuality(Number(event.target.value) / 100)} /><span>{Math.round(quality * 100)}%</span></label>
              <label>{t('compress.scale')} <input type="range" min="10" max="100" value={Math.round(scale * 100)} onChange={(event) => setScale(Number(event.target.value) / 100)} /><span>{Math.round(scale * 100)}%</span></label>
              <label>{t('compress.format')} <select value={format} onChange={(event) => setFormat(event.target.value as ImageFormat)}><option value="auto">{t('compress.auto')}</option><option value="png">PNG</option><option value="jpeg">JPEG</option></select></label>
              <OutputMode value={outputMode} onChange={setOutputMode} />
            </> : <>
              <label>{t('watermark.text')} <input value={watermarkText} onChange={(event) => setWatermarkText(event.target.value)} /></label>
              <label>{t('watermark.color')} <input type="color" value={watermarkColor} onChange={(event) => setWatermarkColor(event.target.value)} /></label>
              <label>{t('watermark.opacity')} <input type="range" min="5" max="100" value={Math.round(watermarkOpacity * 100)} onChange={(event) => setWatermarkOpacity(Number(event.target.value) / 100)} /><span>{Math.round(watermarkOpacity * 100)}%</span></label>
              <label>{t('watermark.fontSize')} <select value={watermarkSize} onChange={(event) => setWatermarkSize(event.target.value as typeof watermarkSize)}>{(['auto', 'small', 'medium', 'large'] as const).map((size) => <option key={size} value={size}>{t(`watermark.font.${size}`)}</option>)}</select></label>
              <label>{t('watermark.position')} <select value={watermarkPosition} onChange={(event) => setWatermarkPosition(event.target.value as WatermarkPosition)}><option value="bottom-right">{t('watermark.bottomRight')}</option><option value="bottom-left">{t('watermark.bottomLeft')}</option><option value="top-right">{t('watermark.topRight')}</option><option value="top-left">{t('watermark.topLeft')}</option><option value="center">{t('watermark.center')}</option><option value="tile">{t('watermark.tile')}</option></select></label>
              <label><input type="checkbox" checked={watermarkDiagonal} onChange={(event) => setWatermarkDiagonal(event.target.checked)} />{t('watermark.diagonal')}</label>
              <OutputMode value={outputMode} onChange={setOutputMode} />
            </>}
            {failed && <p className="image-processing-error" role="alert">{noticeText}</p>}
          </ProcessingDialog>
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
      <footer className={failed ? 'utility-status utility-status--error' : 'utility-status'} role="status">
        <span>{failed ? <TriangleAlert /> : <CheckCircle2 />}{noticeText}</span>
      </footer>
      {captureAssets.length > 0 && (
        <CaptureEditor
          assets={captureAssets}
          busy={busy}
          intent={captureIntent}
          onCancel={() => void cancelCapture()}
          onKeepFull={(asset) => void keepFullCapture(asset)}
          onSave={(asset, selection) => void saveCaptureRegion(asset, selection)}
        />
      )}
      {ocrSource && <ImageOcrDialog source={ocrSource} status={ocrStatus} onClose={() => setOcrSource(null)} />}
      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
    </main>
  )
}

interface CropRegion { x: number; y: number; width: number; height: number }

function CaptureEditor({ assets, busy, intent, onCancel, onKeepFull, onSave }: {
  assets: ImageAsset[]
  busy: boolean
  intent: 'save' | 'ocr'
  onCancel: () => void
  onKeepFull: (asset: ImageAsset) => void
  onSave: (asset: ImageAsset, selection: CropRegion) => void
}) {
  const { t } = useLocalizedMessages(imageMessages)
  const imageRef = useRef<HTMLImageElement>(null)
  const drag = useRef<{ pointerId: number; x: number; y: number } | undefined>(undefined)
  const [index, setIndex] = useState(0)
  const [selection, setSelection] = useState<CropRegion>()
  const asset = assets[Math.min(index, assets.length - 1)]

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onCancel()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [busy, onCancel])

  function point(event: React.PointerEvent<HTMLImageElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(asset.width, Math.round((event.clientX - rect.left) * asset.width / rect.width))),
      y: Math.max(0, Math.min(asset.height, Math.round((event.clientY - rect.top) * asset.height / rect.height)))
    }
  }

  function updateSelection(event: React.PointerEvent<HTMLImageElement>) {
    const start = drag.current
    if (!start || start.pointerId !== event.pointerId) return
    const current = point(event)
    setSelection({
      x: Math.min(start.x, current.x),
      y: Math.min(start.y, current.y),
      width: Math.abs(current.x - start.x),
      height: Math.abs(current.y - start.y)
    })
  }

  return (
    <section className="capture-editor" role="dialog" aria-modal="true" aria-label={t('capture.dialog')}>
      <header>
        <div><Crop /><strong>{t('capture.dialog')}</strong><span>{t('capture.instructions')}</span></div>
        <button type="button" disabled={busy} aria-label={t('capture.cancel')} onClick={onCancel}><X /></button>
      </header>
      {assets.length > 1 && <nav>{assets.map((item, itemIndex) => <button className={itemIndex === index ? 'capture-monitor capture-monitor--active' : 'capture-monitor'} type="button" key={item.name} onClick={() => { setIndex(itemIndex); setSelection(undefined) }}><Monitor />{t('capture.monitor', { number: itemIndex + 1 })}<span>{item.width}×{item.height}</span></button>)}</nav>}
      <div className="capture-stage">
        <div className="capture-image-wrap">
          <img
            ref={imageRef}
            src={asset.dataUrl}
            alt={t('capture.alt', { number: index + 1 })}
            draggable={false}
            onPointerDown={(event) => {
              const start = point(event)
              drag.current = { pointerId: event.pointerId, ...start }
              event.currentTarget.setPointerCapture(event.pointerId)
              setSelection({ ...start, width: 0, height: 0 })
            }}
            onPointerMove={updateSelection}
            onPointerUp={(event) => { updateSelection(event); drag.current = undefined }}
            onPointerCancel={() => { drag.current = undefined }}
          />
          {selection && <span className="capture-selection" style={{ left: `${selection.x / asset.width * 100}%`, top: `${selection.y / asset.height * 100}%`, width: `${selection.width / asset.width * 100}%`, height: `${selection.height / asset.height * 100}%` }}><em>{selection.width} × {selection.height}</em></span>}
        </div>
      </div>
      <footer>
        <span>{selection && selection.width >= 2 && selection.height >= 2 ? t('capture.selection', { width: selection.width, height: selection.height }) : t('capture.drag')}</span>
        <button type="button" disabled={busy} onClick={() => onKeepFull(asset)}>{t(intent === 'ocr' ? 'capture.recognizeDisplay' : 'capture.keepFull')}</button>
        <button className="primary-button" type="button" disabled={busy || !selection || selection.width < 2 || selection.height < 2} onClick={() => selection && onSave(asset, selection)}><Crop />{t(intent === 'ocr' ? 'capture.recognizeRegion' : 'capture.saveRegion')}</button>
      </footer>
    </section>
  )
}

function OutputMode({ value, onChange }: { value: ImageOutputMode; onChange: (value: ImageOutputMode) => void }) {
  const { t } = useLocalizedMessages(imageMessages)
  return <fieldset><legend>{t('output.mode')}</legend><label><input type="radio" name="image-output-mode" value="keep" checked={value === 'keep'} onChange={() => onChange('keep')} />{t('output.keep')}</label><label><input type="radio" name="image-output-mode" value="overwrite" checked={value === 'overwrite'} onChange={() => onChange('overwrite')} />{t('output.overwrite')}</label></fieldset>
}

function ProcessingDialog({ mode, onClose, footer, children }: { mode: ProcessingMode; onClose: () => void; footer: ReactNode; children: ReactNode }) {
  const { t } = useLocalizedMessages(imageMessages)
  return (
    <ToolDialog title={t(processingTitles[mode])} closeLabel={t('dialog.close')} width={mode.startsWith('base64') ? 680 : 560} onClose={onClose} footer={footer}>
      <div className="image-processing">{children}</div>
    </ToolDialog>
  )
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

async function cropDataUrl(dataUrl: string, region: CropRegion): Promise<string> {
  const image = await loadImage(dataUrl)
  const canvas = document.createElement('canvas')
  canvas.width = region.width
  canvas.height = region.height
  const context = canvas.getContext('2d')
  if (!context) throw new ImageLocalizedError('error.captureCanvas')
  context.drawImage(image, region.x, region.y, region.width, region.height, 0, 0, region.width, region.height)
  return canvas.toDataURL('image/png')
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new ImageLocalizedError('error.decode'))
    image.src = dataUrl
  })
}

function mimeExtension(mimeType: string): string {
  if (mimeType === 'image/jpeg') return 'jpg'
  if (mimeType === 'image/webp') return 'webp'
  if (mimeType === 'image/gif') return 'gif'
  return 'png'
}

function timestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / 1024 ** 2).toFixed(2)} MiB`
}
