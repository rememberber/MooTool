import { Channel } from '@tauri-apps/api/core'
import { invoke } from './toolCacheGuard'
import type {
  ProductUpdateApi,
  ProductUpdateCheck,
  ProductUpdateEvent
} from '../contracts/update'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>
interface UpdateChannel {
  onmessage: ((event: ProductUpdateEvent) => void) | null
}
type CreateChannel = () => UpdateChannel

export function createProductUpdateApi(
  invokeCommand: Invoke = invoke,
  createChannel: CreateChannel = () => new Channel<ProductUpdateEvent>()
): ProductUpdateApi {
  return {
    check: () => invokeCommand<ProductUpdateCheck>('check_for_product_update'),
    recovery: () => invokeCommand<string | null>('product_update_recovery'),
    download: (onEvent) => {
      const onEventChannel = createChannel()
      onEventChannel.onmessage = onEvent
      return invokeCommand<void>('download_product_update', { onEvent: onEventChannel })
    },
    install: () => invokeCommand<void>('install_downloaded_product_update'),
    cancel: () => invokeCommand<boolean>('cancel_product_update'),
    relaunch: () => invokeCommand<void>('relaunch_after_product_update'),
    openPage: (page) => invokeCommand<void>('open_product_update_page', { page })
  }
}

const browserProductUpdateApi: ProductUpdateApi = {
  check: async () => ({
    status: 'inactive',
    productId: 'next-tauri',
    productName: 'MooTool Next Tauri',
    target: { platform: 'browser', architecture: 'browser' },
    checkedAt: new Date().toISOString(),
    download: null,
    currentVersion: 'browser-preview',
    latestVersion: null,
    releaseNotes: null,
    publishedAt: null,
    releaseUrl: null,
    downloadFileName: null,
    downloadReady: false
  }),
  download: async () => {
    throw new Error('Desktop updates require the Tauri application')
  },
  install: async () => {
    throw new Error('浏览器预览不能安装桌面更新，请使用 Tauri 桌面应用')
  },
  cancel: async () => false,
  relaunch: async () => undefined,
  openPage: async (page, releaseUrl) => {
    const project = 'https://github.com/rememberber/MooTool'
    const release = releaseUrl?.match(/^https:\/\/github\.com\/rememberber\/MooTool\/releases\/tag\/next-tauri-v[\w.+-]+$/)?.[0]
    window.open(page === 'project' ? project : release ?? `${project}/releases`, '_blank', 'noopener,noreferrer')
  }
}

export const productUpdateApi: ProductUpdateApi = typeof window !== 'undefined' && window.__TAURI_INTERNALS__
  ? createProductUpdateApi()
  : browserProductUpdateApi
