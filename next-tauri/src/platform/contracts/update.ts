export type ProductUpdateStatus = 'available' | 'upToDate' | 'inactive'

export interface UpdateDownload {
  fileName: string
  packageType: 'app.tar.gz' | 'nsis' | 'deb' | 'appimage'
  url: string
  sha512: string
  size: number
}

export interface ProductUpdateCheck {
  productId: 'next-tauri'
  productName: string
  target: { platform: string; architecture: string }
  checkedAt: string
  download: UpdateDownload | null
  status: ProductUpdateStatus
  currentVersion: string
  latestVersion: string | null
  releaseNotes: string | null
  publishedAt: string | null
  releaseUrl: string | null
  downloadFileName: string | null
  downloadReady: boolean
}

export type ProductUpdateEvent =
  | { event: 'started' }
  | {
      event: 'progress'
      data: {
        chunkLength: number
        downloadedBytes: number
        contentLength: number | null
      }
    }
  | { event: 'finished' }
  | { event: 'ready' }
  | { event: 'cancelled' }
  | { event: 'installed' }

export interface ProductUpdateApi {
  recovery?: () => Promise<string | null>
  check(): Promise<ProductUpdateCheck>
  download(onEvent: (event: ProductUpdateEvent) => void): Promise<void>
  install(): Promise<void>
  cancel(): Promise<boolean>
  relaunch(): Promise<void>
  openPage(page: 'project' | 'release', releaseUrl?: string | null): Promise<void>
}
