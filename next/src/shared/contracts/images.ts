export const imageImportLimits = { count: 100, fileBytes: 50 * 1024 * 1024, totalBytes: 200 * 1024 * 1024 } as const
export const imageImportExtensions = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp'] as const

export type ImageAssetSummary = {
  name: string
  size: number
  width: number
  height: number
  modifiedTime: string
}

export type ImageAsset = ImageAssetSummary & {
  dataUrl: string
}

export type PinnedImage = Pick<ImageAsset, 'name' | 'dataUrl'>

export const pinnedImageToolbarHeight = 32

export type SaveImageAssetInput = {
  name: string
  dataUrl: string
  createOnly?: boolean
}

export type RenameImageAssetInput = {
  name: string
  nextName: string
}

export type ScreenCapture = {
  id: string
  name: string
  width: number
  height: number
  dataUrl: string
}

export type ScreenCaptureRect = {
  x: number
  y: number
  width: number
  height: number
}

export type ScreenCaptureOverlayData = {
  displayId: string
  displayName: string
  width: number
  height: number
  dataUrl: string
}

export type ScreenCaptureResult = {
  width: number
  height: number
  dataUrl: string
}

export type ImageVectorizePreset = 'poster' | 'photo' | 'bw'
export type ImageVectorizeDetail = 'low' | 'medium' | 'high'

export type ImageVectorizeOptions = {
  preset: ImageVectorizePreset
  colorCount: number
  detail: ImageVectorizeDetail
  filterSpeckle: number
}

export type ImageVectorizeResult = {
  outputPath: string
  files: string[]
  progress: import('../imageBatch').ImageBatchProgress
}
