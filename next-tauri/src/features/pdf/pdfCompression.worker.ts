import { compressPdf, type CompressionOptions } from './pdfCompression'
self.onmessage = async ({ data }: MessageEvent<{ bytes: ArrayBuffer; options: CompressionOptions }>) => {
  try {
    const result = await compressPdf(data.bytes, data.options, (progress) => self.postMessage({ progress }))
    self.postMessage({ result }, { transfer: result.bytes ? [result.bytes] : [] })
  } catch (cause) {
    self.postMessage({ error: cause instanceof Error ? cause.message : String(cause) })
  }
}
