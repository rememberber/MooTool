import { invoke } from '@tauri-apps/api/core'
import type { OcrComponentState, OcrEngine, OcrRequest, OcrResult, OcrStatus } from '../contracts/ocr'

export interface OcrApi {
  status(): Promise<OcrStatus>
  recognize(request: OcrRequest, engine: OcrEngine | null): Promise<OcrResult>
  cancel(requestId: string): Promise<boolean>
  downloadComponent(): Promise<OcrComponentState>
  restartForComponent(): Promise<void>
}

const unavailable: OcrStatus = { available: false, engine: null, languages: [], reason: 'platform' }
const unavailableOperation = async (): Promise<never> => { throw new Error('image.ocr.error.unavailable') }
let ppJob: { id: string; controller: AbortController; promise: Promise<OcrResult> } | undefined

const desktopApi: OcrApi = {
  status: () => invoke<OcrStatus>('image_text_recognition_status'),
  recognize: async (request, engine) => {
    if (__MOOTOOL_PP_OCR__ && engine === 'pp-ocrv6-small') {
      if (ppJob) throw new Error('image.ocr.error.busy')
      const controller = new AbortController()
      const promise = import('../../features/image/ocr/ppOcrClient')
        .then(({ recognizePpOcr }) => recognizePpOcr(request, controller.signal))
        .finally(() => { ppJob = undefined })
      ppJob = { id: request.requestId, controller, promise }
      return promise
    }
    return invoke<OcrResult>('recognize_image_text', { request })
  },
  cancel: async (requestId) => {
    if (ppJob?.id !== requestId) return invoke<boolean>('cancel_image_text_recognition', { requestId })
    const { controller, promise } = ppJob
    controller.abort()
    await promise.catch(() => undefined)
    return true
  },
  downloadComponent: () => invoke<OcrComponentState>('download_image_ocr_component'),
  restartForComponent: () => invoke<void>('restart_for_image_ocr_component')
}

const browserApi: OcrApi = {
  status: async () => unavailable,
  recognize: unavailableOperation,
  cancel: async () => false,
  downloadComponent: unavailableOperation,
  restartForComponent: unavailableOperation
}

export const ocrApi: OcrApi = typeof window !== 'undefined' && window.__TAURI_INTERNALS__ ? desktopApi : browserApi
