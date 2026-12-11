import cv from 'virtual:ocr-opencv'
import clipper from 'clipper-lib'
import { Reader } from 'protobufjs/minimal'
import * as ort from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import glue from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url'
import { recognizePpOcr, type OcrRuntime } from './ppOcrPipeline'
import { ocrErrorCodes, type OcrLine } from '../../../platform/contracts/ocr'

export interface PpOcrInput {
  detector: Uint8Array<ArrayBuffer>
  recognizer: Uint8Array<ArrayBuffer>
  width: number
  height: number
  data: Uint8Array<ArrayBuffer>
}

export type PpOcrOutput = { width: number; height: number; lines: OcrLine[] } | { error: string }

// Inference already runs in a dedicated worker. The single-threaded CPU mode
// also works in WebViews without SharedArrayBuffer or cross-origin isolation.
ort.env.wasm.numThreads = 1
ort.env.wasm.proxy = false
ort.env.wasm.wasmPaths = {
  wasm: new URL(wasm, self.location.href).href,
  mjs: new URL(glue, self.location.href).href
}

const runtime: OcrRuntime = {
  Tensor: ort.Tensor,
  env: ort.env,
  InferenceSession: {
    create: (model, options) => ort.InferenceSession.create(model, options) as unknown as ReturnType<OcrRuntime['InferenceSession']['create']>
  }
}

self.addEventListener('message', async ({ data }: MessageEvent<PpOcrInput>) => {
  try {
    // OpenCV's thenable resolves to itself. Wait on initialization directly.
    await new Promise<void>((resolve, reject) => {
      if (cv.Mat) resolve()
      else {
        cv.onRuntimeInitialized = () => resolve()
        cv.onAbort = () => reject(new Error('image.ocr.error.unavailable'))
      }
    })
    const { detector, recognizer } = data
    const result = await recognizePpOcr({ cv, clipper, ort: runtime }, {
      detector, recognizer, characters: readAlphabet(recognizer)
    }, data)
    self.postMessage(result)
  } catch (cause) {
    const error = ocrErrorCodes.find(code => cause instanceof Error && cause.message === `image.ocr.error.${code}`) ?? 'failed'
    self.postMessage({ error })
  }
}, { once: true })

function readAlphabet(model: Uint8Array): string[] {
  // ModelProto.metadata_props is field 14. The pinned PP-OCR model carries
  // its own CTC alphabet, so it cannot drift from the model's output classes.
  const modelReader = new Reader(model)
  while (modelReader.pos < modelReader.len) {
    const tag = modelReader.uint32()
    if (tag !== 114) {
      modelReader.skipType(tag & 7)
      continue
    }
    const entry = new Reader(modelReader.bytes())
    let key = '', value = ''
    while (entry.pos < entry.len) {
      const field = entry.uint32()
      if (field === 10) key = entry.string()
      else if (field === 18) value = entry.string()
      else entry.skipType(field & 7)
    }
    if (key !== 'character') continue
    const alphabet = value.split(/\r?\n/)
    if (alphabet.length < 6000 || alphabet.length > 30000 || alphabet.some(character => !character || character.length > 8)) break
    return ['', ...alphabet, ' ']
  }
  throw new Error('image.ocr.error.unavailable')
}
