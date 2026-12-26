export interface ImageAssetSummary {
  name: string
  mimeType: string
  width: number
  height: number
  sizeBytes: number
  updatedAt: number
}

export interface ImageAsset extends ImageAssetSummary {
  dataUrl: string
}

export type PinnedImage = Pick<ImageAsset, 'name' | 'dataUrl'>

export interface ImageAssetInput {
  name: string
  dataUrl: string
  width: number
  height: number
  createOnly?: boolean
  expectedUpdatedAt?: number
}

export type ImageVectorizePreset = 'poster' | 'photo' | 'bw'
export type ImageVectorizeDetail = 'low' | 'medium' | 'high'

export interface ImageVectorizeOptions {
  preset: ImageVectorizePreset
  colorCount: number
  detail: ImageVectorizeDetail
  filterSpeckle: number
}

export interface ImageBatchProgress {
  total: number
  completed: number
  succeeded: number
  current: string
  failures: { name: string; error: unknown }[]
  cancelled: boolean
}

export interface ImageVectorizeResult {
  outputPath: string
  files: string[]
  progress: ImageBatchProgress
}

export interface ImageApi {
  list(): Promise<ImageAssetSummary[]>
  save(input: ImageAssetInput): Promise<ImageAssetSummary>
  importPaths(paths: string[]): Promise<ImageAssetSummary[]>
  selectAndImport(): Promise<ImageAssetSummary[]>
  read(name: string): Promise<ImageAsset>
  open(name: string): Promise<void>
  pin(names: string[]): Promise<void>
  getPinnedImage(): Promise<PinnedImage>
  pinnedImageReady(): Promise<void>
  closePinnedImage(): Promise<void>
  dragPinnedImage(): Promise<void>
  zoomPinnedImage(direction: 1 | -1): Promise<void>
  export(names: string[]): Promise<string | null>
  vectorize(names: string[], options: ImageVectorizeOptions, signal: AbortSignal,
    onProgress: (progress: ImageBatchProgress) => void): Promise<ImageVectorizeResult | null>
  rename(name: string, nextName: string, expectedUpdatedAt?: number): Promise<ImageAssetSummary>
  delete(names: string[], expectedUpdates?: Record<string, number>): Promise<number>
}
