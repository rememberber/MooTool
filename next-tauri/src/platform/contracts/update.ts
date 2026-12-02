export type ProductUpdateStatus = 'available' | 'upToDate' | 'inactive'

export interface ProductUpdateCheck {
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
  check(): Promise<ProductUpdateCheck>
  download(onEvent: (event: ProductUpdateEvent) => void): Promise<void>
  install(): Promise<void>
  cancel(): Promise<boolean>
  relaunch(): Promise<void>
  openPage(page: 'project' | 'release', releaseUrl?: string | null): Promise<void>
}
