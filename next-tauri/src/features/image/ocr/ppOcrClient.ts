import { invoke } from '../../../platform/api/toolCacheGuard'
import type { OcrRequest, OcrResult } from '../../../platform/contracts/ocr'
import type { PpOcrInput, PpOcrOutput } from './ppOcr.worker'

const timeoutMs = 120_000
export async function recognizePpOcr(request: OcrRequest, signal: AbortSignal): Promise<OcrResult> {
  if (request.language !== 'auto') throw new Error('image.ocr.error.language')
  if (signal.aborted) throw new Error('image.ocr.error.cancelled')
  const started = performance.now()
  let worker: Worker | undefined
  let stopped = false
  let timer: number | undefined
  let cancel: (() => void) | undefined
  const output = await new Promise<Exclude<PpOcrOutput, { error: string }>>((resolve, reject) => {
    function fail(code: string) { reject(new Error(`image.ocr.error.${code}`)) }
    cancel = () => fail('cancelled')
    signal.addEventListener('abort', cancel, { once: true })
    timer = window.setTimeout(() => fail('timeout'), timeoutMs)
    void prepare(request.source.dataUrl, () => stopped).then(input => {
      if (stopped) return
      worker = new Worker(new URL('./ppOcr.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = ({ data }: MessageEvent<PpOcrOutput>) => {
        if ('error' in data) fail(data.error)
        else resolve(data)
      }
      worker.onerror = () => fail('failed')
      worker.onmessageerror = () => fail('failed')
      worker.postMessage(input, [input.detector.buffer, input.recognizer.buffer, input.data.buffer])
    }).catch(reject)
  }).finally(() => {
    stopped = true
    window.clearTimeout(timer)
    if (cancel) signal.removeEventListener('abort', cancel)
    worker?.terminate()
  })
  return {
    ...output,
    engine: 'pp-ocrv6-small',
    requestId: request.requestId,
    sourceName: request.source.name,
    language: request.language,
    text: output.lines.map(line => line.text).join('\n'),
    durationMs: Math.round(performance.now() - started)
  }
}

async function prepare(dataUrl: string, stopped: () => boolean): Promise<PpOcrInput> {
  if (!dataUrl.startsWith('data:image/')) throw new Error('image.ocr.error.input')
  if (dataUrl.length > 48 * 1024 * 1024) throw new Error('image.ocr.error.tooLarge')
  const image = new Image()
  image.src = dataUrl
  await image.decode().catch(() => { throw new Error('image.ocr.error.input') })
  const { naturalWidth: width, naturalHeight: height } = image
  if (!width || !height) throw new Error('image.ocr.error.input')
  if (width > 16_384 || height > 16_384 || width * height > 32_000_000) throw new Error('image.ocr.error.tooLarge')
  if (stopped()) throw new Error('image.ocr.error.cancelled')
  const [detector, recognizer] = await Promise.all([readModel('detector'), readModel('recognizer')])
  if (stopped()) throw new Error('image.ocr.error.cancelled')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('image.ocr.error.failed')
  context.drawImage(image, 0, 0)
  const pixels = context.getImageData(0, 0, width, height).data
  canvas.width = canvas.height = 0
  return { detector, recognizer, width, height, data: new Uint8Array(pixels.buffer) }
}

async function readModel(model: 'detector' | 'recognizer'): Promise<Uint8Array<ArrayBuffer>> {
  const raw = await invoke<ArrayBuffer | number[]>('read_image_ocr_model', { model })
  return raw instanceof ArrayBuffer ? new Uint8Array(raw) : Uint8Array.from(raw)
}
