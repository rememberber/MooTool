import { Channel, invoke } from '@tauri-apps/api/core'
import { imageFileName } from '../../shared/imageFileName'
import type { ImageApi, ImageAsset, ImageAssetSummary, ImageBatchProgress, ImageVectorizeResult } from '../contracts/image'

const previewAssets = new Map<string, ImageAsset>()
const pinUnavailable = async (): Promise<never> => { throw new Error('Pinned images require the desktop app') }

export const imageApi: ImageApi = typeof window !== 'undefined' && window.__TAURI_INTERNALS__
  ? {
      list: () => invoke<ImageAssetSummary[]>('list_image_assets'),
      save: (input) => invoke<ImageAssetSummary>('save_image_asset', { input }),
      importPaths: (paths) => invoke<ImageAssetSummary[]>('import_image_files', { paths }),
      selectAndImport: () => invoke('select_and_import_images'),
      read: (name) => invoke<ImageAsset>('read_image_asset', { name }),
      open: (name) => invoke('open_image_asset', { name }),
      pin: (names) => invoke('pin_image_assets', { names }),
      getPinnedImage: () => invoke('get_pinned_image'),
      pinnedImageReady: () => invoke('pinned_image_ready'),
      closePinnedImage: () => invoke('close_pinned_image'),
      dragPinnedImage: () => invoke('drag_pinned_image'),
      zoomPinnedImage: (direction) => invoke('zoom_pinned_image', { direction }),
      export: (names) => invoke<string | null>('export_image_assets', { names }),
      vectorize: async (names, options, signal, onProgress) => {
        signal.throwIfAborted()
        const jobId = crypto.randomUUID()
        const progress = new Channel<ImageBatchProgress>()
        const cancel = () => { void invoke('cancel_image_vectorization', { jobId }).catch(() => undefined) }
        let registered = false
        progress.onmessage = (update) => {
          // The first message confirms the backend has registered the job.
          if (!registered && signal.aborted && !update.cancelled) cancel()
          registered = true
          onProgress(update)
        }
        signal.addEventListener('abort', cancel, { once: true })
        try {
          return await invoke<ImageVectorizeResult | null>('vectorize_image_assets', {
            input: { names, options, jobId }, progress
          })
        } finally {
          signal.removeEventListener('abort', cancel)
        }
      },
      rename: (name, nextName) => invoke<ImageAssetSummary>('rename_image_asset', { name, nextName }),
      delete: (names) => invoke<number>('delete_image_assets', { names })
    }
  : {
      pin: pinUnavailable,
      getPinnedImage: pinUnavailable,
      pinnedImageReady: pinUnavailable,
      closePinnedImage: pinUnavailable,
      dragPinnedImage: pinUnavailable,
      zoomPinnedImage: pinUnavailable,
      selectAndImport: async () => [],
      open: async (name) => {
        const asset = previewAssets.get(name)
        if (!asset) throw new Error('Image asset not found')
        const link = document.createElement('a')
        link.href = asset.dataUrl
        link.download = name
        link.click()
      },
      list: async () => [...previewAssets.values()]
        .map(({ dataUrl: _dataUrl, ...summary }) => summary)
        .sort((left, right) => right.updatedAt - left.updatedAt),
      save: async (input) => {
        const mimeType = input.dataUrl.match(/^data:([^;]+);base64,/)?.[1] ?? 'image/png'
        const extension = mimeType === 'image/jpeg' ? 'jpg' : mimeType.split('/')[1] || 'png'
        const dot = input.name.lastIndexOf('.')
        const stem = dot > 0 ? input.name.slice(0, dot) : input.name
        const currentExtension = dot > 0 ? input.name.slice(dot + 1).toLowerCase() : ''
        const normalized = currentExtension === extension || (extension === 'jpg' && currentExtension === 'jpeg')
          ? input.name
          : `${stem}.${extension}`
        let name = normalized
        if (input.createOnly) {
          const ext = normalized.slice(stem.length)
          let index = 1
          do {
            name = imageFileName(stem, ext, index++)
          } while (previewAssets.has(name))
        }
        const payload = input.dataUrl.split(',')[1] ?? ''
        const summary: ImageAssetSummary = {
          name,
          mimeType,
          width: input.width,
          height: input.height,
          sizeBytes: Math.floor(payload.replace(/=+$/, '').length * 0.75),
          updatedAt: Date.now()
        }
        previewAssets.set(summary.name, { ...summary, dataUrl: input.dataUrl })
        return summary
      },
      importPaths: async () => { throw new Error('浏览器预览不支持原生文件路径导入') },
      read: async (name) => {
        const asset = previewAssets.get(name)
        if (!asset) throw new Error('图片不存在')
        return asset
      },
      export: async (names) => {
        for (const name of names) {
          const asset = previewAssets.get(name)
          if (!asset) throw new Error('图片不存在')
          const anchor = document.createElement('a')
          anchor.href = asset.dataUrl
          anchor.download = asset.name
          anchor.click()
        }
        // Browser downloads don't disclose their destination directory.
        return ''
      },
      vectorize: async () => { throw new Error('浏览器预览不支持原生 SVG 矢量化') },
      rename: async (name, nextName) => {
        const asset = previewAssets.get(name)
        if (!asset) throw new Error('图片不存在')
        if (nextName !== name && previewAssets.has(nextName)) throw new Error('Image name already exists')
        previewAssets.delete(name)
        const renamed = { ...asset, name: nextName, updatedAt: Date.now() }
        previewAssets.set(nextName, renamed)
        const { dataUrl: _dataUrl, ...summary } = renamed
        return summary
      },
      delete: async (names) => names.reduce((count, name) => count + Number(previewAssets.delete(name)), 0)
    }
