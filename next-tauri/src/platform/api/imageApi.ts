import { Channel } from '@tauri-apps/api/core'
import { workspaceInvoke } from './dataWorkspace'
import { settingsApi } from './settingsApi'
import { imageFileName } from '../../shared/imageFileName'
import type { ImageApi, ImageAsset, ImageAssetSummary, ImageBatchProgress, ImageVectorizeResult } from '../contracts/image'

const previewLibraries = new Map<string, Map<string, ImageAsset>>()

async function previewLibrary(workspace?: string) {
  const { data } = await settingsApi.get()
  if (workspace !== undefined && workspace !== data.directory) throw new Error('image changed since it was loaded')
  let library = previewLibraries.get(data.directory)
  if (!library) {
    library = new Map()
    previewLibraries.set(data.directory, library)
  }
  return library
}

const pinUnavailable = async (): Promise<never> => { throw new Error('Pinned images require the desktop app') }

function checkVersion(previewAssets: Map<string, ImageAsset>, name: string, expected?: number) {
  if (expected !== undefined && previewAssets.get(name)?.updatedAt !== expected) {
    throw new Error('image changed since it was loaded')
  }
}

function desktopImageApi(workspace: string): ImageApi {
  const invoke = workspaceInvoke(workspace)
  return {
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
    rename: (name, nextName, expectedUpdatedAt) => invoke<ImageAssetSummary>('rename_image_asset', { name, nextName, expectedUpdatedAt }),
    delete: (names, expectedUpdates) => invoke<number>('delete_image_assets', { names, expectedUpdates })
  }
}

function browserImageApi(workspace?: string): ImageApi {
  return {
    pin: pinUnavailable,
    getPinnedImage: pinUnavailable,
    pinnedImageReady: pinUnavailable,
    closePinnedImage: pinUnavailable,
    dragPinnedImage: pinUnavailable,
    zoomPinnedImage: pinUnavailable,
    selectAndImport: async () => [],
    open: async (name) => {
      const previewAssets = await previewLibrary(workspace)
      const asset = previewAssets.get(name)
      if (!asset) throw new Error('Image asset not found')
      const link = document.createElement('a')
      link.href = asset.dataUrl
      link.download = name
      link.click()
    },
    list: async () => [...(await previewLibrary(workspace)).values()]
      .map(({ dataUrl: _dataUrl, ...summary }) => summary)
      .sort((left, right) => right.updatedAt - left.updatedAt),
    save: async (input) => {
      const previewAssets = await previewLibrary(workspace)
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
      if (!input.createOnly) checkVersion(previewAssets, name, input.expectedUpdatedAt)
      const payload = input.dataUrl.split(',')[1] ?? ''
      const summary: ImageAssetSummary = {
        name,
        mimeType,
        width: input.width,
        height: input.height,
        sizeBytes: Math.floor(payload.replace(/=+$/, '').length * 0.75),
        updatedAt: Math.max(Date.now(), (previewAssets.get(name)?.updatedAt ?? 0) + 1)
      }
      previewAssets.set(summary.name, { ...summary, dataUrl: input.dataUrl })
      return summary
    },
    importPaths: async () => { throw new Error('浏览器预览不支持原生文件路径导入') },
    read: async (name) => {
      const previewAssets = await previewLibrary(workspace)
      const asset = previewAssets.get(name)
      if (!asset) throw new Error('图片不存在')
      return asset
    },
    export: async (names) => {
      const previewAssets = await previewLibrary(workspace)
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
    rename: async (name, nextName, expectedUpdatedAt) => {
      const previewAssets = await previewLibrary(workspace)
      checkVersion(previewAssets, name, expectedUpdatedAt)
      const asset = previewAssets.get(name)
      if (!asset) throw new Error('图片不存在')
      if (nextName !== name && previewAssets.has(nextName)) throw new Error('Image name already exists')
      previewAssets.delete(name)
      const renamed = { ...asset, name: nextName }
      previewAssets.set(nextName, renamed)
      const { dataUrl: _dataUrl, ...summary } = renamed
      return summary
    },
    delete: async (names, expectedUpdates) => {
      const previewAssets = await previewLibrary(workspace)
      for (const name of names) checkVersion(previewAssets, name, expectedUpdates?.[name])
      return names.reduce((count, name) => count + Number(previewAssets.delete(name)), 0)
    }
  }
}

const desktop = typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__)
// Pinned windows have their own immutable image and no gallery selection.
export const imageApi = desktop ? desktopImageApi('') : browserImageApi()

export function workspaceImageApi(workspace: string): ImageApi {
  if (desktop) return desktopImageApi(workspace)
  const { save, rename, delete: remove } = browserImageApi(workspace)
  return { ...imageApi, save, rename, delete: remove }
}
