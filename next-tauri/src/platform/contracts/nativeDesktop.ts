import type { ImageAssetSummary } from './image'

export interface ScreenCaptureResult {
  assets: ImageAssetSummary[]
  monitorCount: number
}

export interface ScreenColorSample {
  hex: string
  red: number
  green: number
  blue: number
  x: number
  y: number
}

export interface ScreenPickerFrame {
  width: number
  height: number
  dataUrl: string
}

export interface ScreenCaptureRect {
  x: number
  y: number
  width: number
  height: number
}

export type CapturedScreenRegion = ScreenPickerFrame

export interface DisplaySleepStatus {
  active: boolean
  owned: boolean
}

export interface NativeDesktopApi {
  captureDisplays(delayMs?: number): Promise<ScreenCaptureResult>
  sampleScreenColor(delayMs?: number): Promise<ScreenColorSample>
  pickScreenColor(): Promise<string | null>
  getScreenPickerFrame(): Promise<ScreenPickerFrame>
  screenPickerReady(): Promise<void>
  finishScreenPicker(color: string | null): Promise<void>
  confirmScreenRegion(rect: ScreenCaptureRect): Promise<void>
  captureScreenRegion(): Promise<CapturedScreenRegion | null>
  captureAndPinScreen(): Promise<void>
  getScreenCaptureShortcut(): Promise<string | null>
  takePendingColor(): Promise<string | null>
  getDisplaySleepStatus(owner: string): Promise<DisplaySleepStatus>
  setDisplaySleepPrevention(owner: string, enabled: boolean): Promise<DisplaySleepStatus>
}
