import { invoke } from '@tauri-apps/api/core'
import type {
  DisplaySleepStatus,
  NativeDesktopApi,
  ScreenCaptureResult,
  ScreenColorSample,
  ScreenPickerFrame
} from '../contracts/nativeDesktop'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

export function createNativeDesktopApi(invokeCommand: Invoke = invoke): NativeDesktopApi {
  return {
    captureDisplays: (delayMs = 350) => invokeCommand<ScreenCaptureResult>('capture_display_images', { delayMs }),
    sampleScreenColor: (delayMs = 1_800) => invokeCommand<ScreenColorSample>('sample_screen_color', { delayMs }),
    pickScreenColor: () => invokeCommand<string | null>('pick_screen_color'),
    getScreenPickerFrame: () => invokeCommand<ScreenPickerFrame>('get_screen_picker_frame'),
    screenPickerReady: () => invokeCommand<void>('screen_picker_ready'),
    finishScreenPicker: (color) => invokeCommand<void>('finish_screen_picker', { color }),
    takePendingColor: () => invokeCommand<string | null>('take_pending_screen_color'),
    getDisplaySleepStatus: (owner) => invokeCommand<DisplaySleepStatus>('get_display_sleep_status', { owner }),
    setDisplaySleepPrevention: (owner, enabled) => invokeCommand<DisplaySleepStatus>(
      'set_display_sleep_prevention',
      { owner, enabled }
    )
  }
}

const unavailable = async (): Promise<never> => {
  throw new Error('该能力只在 MooTool Next Tauri 桌面运行时可用')
}

export const nativeDesktopApi: NativeDesktopApi = typeof window !== 'undefined' && window.__TAURI_INTERNALS__
  ? createNativeDesktopApi()
  : {
      captureDisplays: unavailable,
      sampleScreenColor: unavailable,
      pickScreenColor: unavailable,
      getScreenPickerFrame: unavailable,
      screenPickerReady: unavailable,
      finishScreenPicker: unavailable,
      takePendingColor: unavailable,
      getDisplaySleepStatus: async () => ({ active: false, owned: false }),
      setDisplaySleepPrevention: unavailable
    }
