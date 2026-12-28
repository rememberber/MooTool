import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, type PDFObject } from 'pdf-lib'

export type CompressionMode = 'light' | 'standard' | 'strong' | 'custom' | 'target'
export interface CompressionOptions {
  mode: CompressionMode
  dpi: number
  quality: number
  targetBytes: number
}
export interface CompressionResult {
  bytes: ArrayBuffer | null
  before: number
  after: number
  targetMet: boolean | null
  rounds: number
  changedImages: number
  eligibleImages: number
  skippedImages: number
}
export type CompressionProgress = { completed: number; total: number }
type Pass = { dpi: number; quality: number }
const N = PDFName.of
const MAX_PIXELS = 16_000_000
const MAX_TOTAL_PIXELS = 40_000_000
const MAX_CONTENT = 8 * 1024 * 1024
const MAX_BYTES = 50 * 1024 * 1024

export function compressionPasses(options: CompressionOptions): Pass[] {
  if (
    !Number.isInteger(options.dpi) ||
    options.dpi < 36 ||
    options.dpi > 600 ||
    !Number.isInteger(options.quality) ||
    options.quality < 30 ||
    options.quality > 95 ||
    !Number.isSafeInteger(options.targetBytes) ||
    options.targetBytes < 1000 ||
    options.targetBytes > MAX_BYTES
  )
    throw new Error('Invalid compression settings')
  switch (options.mode) {
    case 'light':
      return [{ dpi: 300, quality: 92 }]
    case 'standard':
      return [{ dpi: 180, quality: 82 }]
    case 'strong':
      return [{ dpi: 110, quality: 58 }]
    case 'custom':
      return [{ dpi: options.dpi, quality: options.quality }]
    // Evaluate a finite set of quality/resolution combinations rather than
    // assuming JPEG size is monotonic. Ranking prefers detail/quality.
    case 'target':
      return [
        { dpi: 300, quality: 92 },
        { dpi: 300, quality: 78 },
        { dpi: 220, quality: 88 },
        { dpi: 220, quality: 68 },
        { dpi: 160, quality: 82 },
        { dpi: 160, quality: 55 },
        { dpi: 110, quality: 70 },
        { dpi: 110, quality: 45 },
        { dpi: 72, quality: 35 },
        { dpi: 48, quality: 30 }
      ]
    default:
      throw new Error('Invalid compression mode')
  }
}

function value(dict: PDFDict, key: string): PDFObject | undefined {
  const object = dict.get(N(key))
  return object === undefined ? undefined : dict.context.lookup(object)
}
function name(dict: PDFDict, key: string): string | undefined {
  const object = value(dict, key)
  return object instanceof PDFName ? object.decodeText() : undefined
}
function number(dict: PDFDict, key: string): number | undefined {
  const object = value(dict, key)
  return object instanceof PDFNumber ? object.asNumber() : undefined
}

async function inflateLimited(input: Uint8Array, maximum: number): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([new Uint8Array(input)]).stream().pipeThrough(new DecompressionStream('deflate'))
  const reader = stream.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > maximum) throw new Error('PDF stream exceeds decompression limit')
      parts.push(value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
  const out = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function simpleFilter(stream: PDFRawStream): string | undefined {
  const filter = value(stream.dict, 'Filter')
  if (filter instanceof PDFName) return filter.decodeText()
  if (filter instanceof PDFArray && filter.size() === 1) {
    const entry = filter.lookup(0)
    if (entry instanceof PDFName && !stream.dict.has(N('DecodeParms'))) return entry.decodeText()
  }
  return undefined
}
async function contentBytes(stream: PDFRawStream): Promise<Uint8Array> {
  if (!stream.dict.has(N('Filter'))) {
    if (stream.contents.length > MAX_CONTENT) throw new Error('Content limit')
    return stream.contents
  }
  if (simpleFilter(stream) !== 'FlateDecode' || stream.dict.has(N('DecodeParms')))
    throw new Error('Unsupported page stream')
  return inflateLimited(stream.contents, MAX_CONTENT)
}
type Matrix = [number, number, number, number, number, number]
const identity: Matrix = [1, 0, 0, 1, 0, 0]
function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5]
  ]
}
type Placement = { width: number; height: number }
const whitespace = /[\x00\t\n\f\r ]/
const delimiter = /[()<>\[\]{}\/%]/
function* tokens(source: string): Generator<string> {
  for (let i = 0; i < source.length;) {
    const ch = source[i]!
    if (whitespace.test(ch)) {
      i++
      continue
    }
    if (ch === '%') {
      while (i < source.length && !/[\r\n]/.test(source[i]!)) i++
      continue
    }
    if (ch === '(') {
      let depth = 1
      i++
      while (i < source.length && depth) {
        const c = source[i++]!
        if (c === '\\') i++
        else if (c === '(') depth++
        else if (c === ')') depth--
      }
      if (depth) throw new Error('Incomplete string')
      yield '(string)'
      continue
    }
    if (ch === '<' && source[i + 1] !== '<') {
      const end = source.indexOf('>', i + 1)
      if (end === -1) throw new Error('Incomplete hex string')
      i = end + 1
      yield '<hex>'
      continue
    }
    if (ch === '<' || ch === '>') {
      if (source[i + 1] !== ch) throw new Error('Invalid dictionary')
      i += 2
      yield ch + ch
      continue
    }
    if (delimiter.test(ch) && ch !== '/') {
      i++
      yield ch
      continue
    }
    const start = i++
    while (i < source.length && !whitespace.test(source[i]!) && !delimiter.test(source[i]!)) i++
    yield source.slice(start, i)
  }
}
export function directPlacements(source: string, resources: PDFDict, unit: number, results: Map<string, Placement>) {
  let matrix: Matrix = identity
  const stack: Matrix[] = []
  let operands: string[] = []
  let depth = 0
  for (const token of tokens(source)) {
    if (token === '[' || token === '<<') {
      depth++
      continue
    }
    if (token === ']' || token === '>>') {
      if (--depth < 0) throw new Error('Unbalanced operand')
      continue
    }
    if (depth) continue
    if (
      token.startsWith('/') ||
      /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(token) ||
      token === '(string)' ||
      token === '<hex>' ||
      ['true', 'false', 'null'].includes(token)
    ) {
      if (operands.length > 100) throw new Error('Operand limit')
      operands.push(token)
      continue
    }
    if (token === 'BI' || token === 'ID' || token === 'EI') throw new Error('Inline image')
    if (token === 'q') stack.push(matrix)
    if (token === 'Q') {
      const previous = stack.pop()
      if (!previous) throw new Error('Graphics stack')
      matrix = previous
    }
    if (token === 'cm') {
      const numbers = operands.map(Number)
      if (numbers.length !== 6 || numbers.some((x) => !Number.isFinite(x))) throw new Error('Invalid transform')
      matrix = multiply(matrix, numbers as Matrix)
    }
    if (token === 'Do') {
      if (operands.length !== 1 || !operands[0]?.startsWith('/')) throw new Error('Invalid XObject reference')
      const raw = operands[0]
        .slice(1)
        .replace(/#([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
      const ref = resources.get(N(raw))
      if (!(ref instanceof PDFRef)) throw new Error('Unsupported XObject placement')
      const width = Math.hypot(matrix[0], matrix[1]) * unit
      const height = Math.hypot(matrix[2], matrix[3]) * unit
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
        throw new Error('Invalid image placement')
      const key = ref.toString()
      const existing = results.get(key)
      results.set(key, {
        width: Math.max(width, existing?.width ?? 0),
        height: Math.max(height, existing?.height ?? 0)
      })
    }
    operands = []
  }
  if (stack.length || depth) throw new Error('Unbalanced page content')
}
async function placements(doc: PDFDocument): Promise<Map<string, Placement>> {
  // Unknown nested/annotation/pattern usage means a direct-page DPI estimate
  // would risk reducing a reused image at its larger placement. Disable DPI
  // reduction rather than guessing; JPEG quality-only remains possible.
  try {
    const result = new Map<string, Placement>()
    for (const page of doc.getPages()) {
      const resources = page.node.Resources()
      const xobjects = resources ? value(resources, 'XObject') : undefined
      if (!(xobjects instanceof PDFDict)) continue
      const contents = page.node.Contents()
      const streams =
        contents instanceof PDFArray ? contents.asArray().map((item) => doc.context.lookup(item)) : [contents]
      const strings: string[] = []
      let total = 0
      for (const stream of streams) {
        if (!(stream instanceof PDFRawStream)) throw new Error('Unknown page contents')
        const bytes = await contentBytes(stream)
        total += bytes.length
        if (total > MAX_CONTENT) throw new Error('Page content limit')
        strings.push(new TextDecoder('latin1').decode(bytes))
      }
      const unit = number(page.node, 'UserUnit') ?? 1
      if (!Number.isFinite(unit) || unit <= 0) throw new Error('Unknown page unit')
      directPlacements(strings.join('\n'), xobjects, unit, result)
    }
    return result
  } catch {
    return new Map()
  }
}
type Raster = {
  ref: PDFRef
  stream: PDFRawStream
  width: number
  height: number
  bitmap: ImageBitmap
  placement?: Placement
}
const allowedKeys = new Set([
  'Type',
  'Subtype',
  'Width',
  'Height',
  'ColorSpace',
  'BitsPerComponent',
  'Filter',
  'Length',
  'DecodeParms',
  'Interpolate'
])
function safeJpeg(bytes: Uint8Array, width: number, height: number): boolean {
  if (bytes[0] !== 255 || bytes[1] !== 216) return false
  // Reject EXIF, ICC, Adobe colour transform, and other non-JFIF application
  // metadata instead of changing colour/orientation semantics on decode.
  let position = 2,
    foundFrame = false
  while (position < bytes.length) {
    if (bytes[position++] !== 255) return false
    while (bytes[position] === 255) position++
    const marker = bytes[position++]!
    if (marker === 218) return foundFrame
    if (marker >= 225 && marker <= 239) return false
    const size = (bytes[position]! << 8) | bytes[position + 1]!
    if (size < 2 || position + size > bytes.length) return false
    if (marker === 224 && (size < 7 || String.fromCharCode(...bytes.subarray(position + 2, position + 7)) !== 'JFIF\0'))
      return false
    if (marker >= 192 && marker <= 207 && ![196, 200, 204].includes(marker)) {
      if (
        ![192, 194].includes(marker) ||
        foundFrame ||
        size < 8 ||
        bytes[position + 2] !== 8 ||
        ((bytes[position + 3]! << 8) | bytes[position + 4]!) !== height ||
        ((bytes[position + 5]! << 8) | bytes[position + 6]!) !== width ||
        bytes[position + 7] !== 3
      )
        return false
      foundFrame = true
    }
    position += size
  }
  return false
}
function paeth(a: number, b: number, c: number): number {
  const p = a + b - c,
    pa = Math.abs(p - a),
    pb = Math.abs(p - b),
    pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}
async function rgbBytes(stream: PDFRawStream, width: number, height: number): Promise<Uint8Array> {
  const row = width * 3
  const parms = value(stream.dict, 'DecodeParms')
  if (parms === undefined) {
    const result = await inflateLimited(stream.contents, row * height)
    if (result.length !== row * height) throw new Error('Unexpected RGB stream length')
    return result
  }
  if (
    !(parms instanceof PDFDict) ||
    number(parms, 'Predictor') !== 15 ||
    number(parms, 'Colors') !== 3 ||
    number(parms, 'Columns') !== width ||
    (number(parms, 'BitsPerComponent') ?? 8) !== 8
  )
    throw new Error('Unsupported predictor')
  const encoded = await inflateLimited(stream.contents, (row + 1) * height)
  if (encoded.length !== (row + 1) * height) throw new Error('Invalid predictor length')
  const decoded = new Uint8Array(row * height)
  for (let y = 0; y < height; y++) {
    const filter = encoded[y * (row + 1)]!
    if (filter > 4) throw new Error('Unknown PNG filter')
    for (let x = 0; x < row; x++) {
      const pos = y * row + x,
        a = x >= 3 ? decoded[pos - 3]! : 0,
        b = y ? decoded[pos - row]! : 0,
        c = y && x >= 3 ? decoded[pos - row - 3]! : 0
      decoded[pos] =
        (encoded[y * (row + 1) + 1 + x]! +
          (filter === 1
            ? a
            : filter === 2
              ? b
              : filter === 3
                ? Math.floor((a + b) / 2)
                : filter === 4
                  ? paeth(a, b, c)
                  : 0)) &
        255
    }
  }
  return decoded
}
async function decodeImage(stream: PDFRawStream, width: number, height: number): Promise<ImageBitmap> {
  if (
    simpleFilter(stream) === 'DCTDecode' &&
    !stream.dict.has(N('DecodeParms')) &&
    safeJpeg(stream.contents, width, height)
  ) {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(stream.contents)], { type: 'image/jpeg' }), {
      imageOrientation: 'none',
      colorSpaceConversion: 'none'
    })
    if (bitmap.width !== width || bitmap.height !== height) {
      bitmap.close()
      throw new Error('JPEG dimensions differ')
    }
    return bitmap
  }
  if (simpleFilter(stream) !== 'FlateDecode') throw new Error('Unsupported image codec')
  const raw = await rgbBytes(stream, width, height)
  const rgba = new Uint8ClampedArray(width * height * 4)
  for (let i = 0, j = 0; i < raw.length; i += 3, j += 4) {
    rgba[j] = raw[i]!
    rgba[j + 1] = raw[i + 1]!
    rgba[j + 2] = raw[i + 2]!
    rgba[j + 3] = 255
  }
  return createImageBitmap(new ImageData(rgba, width, height), { colorSpaceConversion: 'none' })
}
function eligible(stream: PDFRawStream): boolean {
  return (
    stream.dict.keys().every((key) => allowedKeys.has(key.decodeText())) &&
    name(stream.dict, 'ColorSpace') === 'DeviceRGB' &&
    number(stream.dict, 'BitsPerComponent') === 8
  )
}
async function encodeImage(image: Raster, pass: Pass): Promise<PDFRawStream | undefined> {
  const { stream, width, height, bitmap, placement } = image
  // Same image may be drawn at multiple sizes. The largest measured physical
  // placement determines the minimum retained resolution in both axes.
  const scale = placement
    ? Math.min(1, Math.max((placement.width * pass.dpi) / (72 * width), (placement.height * pass.dpi) / (72 * height)))
    : 1
  const w = Math.max(1, Math.ceil(width * scale)),
    h = Math.max(1, Math.ceil(height * scale))
  const canvas = new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Local JPEG encoder unavailable')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, w, h)
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: pass.quality / 100 })
  if (blob.type !== 'image/jpeg' || blob.size >= stream.contents.length) return undefined
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const dict = stream.dict.clone()
  dict.set(N('Width'), PDFNumber.of(w))
  dict.set(N('Height'), PDFNumber.of(h))
  dict.set(N('Filter'), N('DCTDecode'))
  dict.delete(N('DecodeParms'))
  dict.set(N('Length'), PDFNumber.of(bytes.length))
  return PDFRawStream.of(dict, bytes)
}
// Inspect direct nested objects as well as indirect objects. Direct signature
// dictionaries and shared mask references may sit in arrays/dictionaries, not
// necessarily at the top level of the PDF object table.
function inspectDocument(objects: [PDFRef, PDFObject][]): { masked: Set<string>; complexPlacement: boolean } {
  const masked = new Set<string>()
  const pending: PDFObject[] = objects.map(([, object]) => object)
  const seen = new Set<PDFObject>()
  let complexPlacement = false
  while (pending.length) {
    const object = pending.pop()!
    if (object instanceof PDFRef || seen.has(object)) continue
    if (seen.size > 1_000_000) throw new Error('PDF object limit')
    seen.add(object)
    if (object instanceof PDFArray) {
      for (const child of object.asArray()) pending.push(child)
      continue
    }
    const dict = object instanceof PDFDict ? object : object instanceof PDFRawStream ? object.dict : undefined
    if (!dict) continue
    if (name(dict, 'Type') === 'Sig' || name(dict, 'FT') === 'Sig' || dict.has(N('ByteRange')) || dict.has(N('Perms')))
      throw new Error('Signed or certified PDFs cannot be compressed safely')
    const annots = value(dict, 'Annots')
    if (
      name(dict, 'Subtype') === 'Form' ||
      dict.has(N('PatternType')) ||
      dict.has(N('AP')) ||
      dict.has(N('Thumb')) ||
      (annots !== undefined && (!(annots instanceof PDFArray) || annots.size() > 0))
    )
      complexPlacement = true
    for (const key of ['Mask', 'SMask']) {
      const ref = dict.get(N(key))
      if (ref instanceof PDFRef) masked.add(ref.toString())
    }
    for (const [, child] of dict.entries()) pending.push(child)
  }
  return { masked, complexPlacement }
}
export async function compressPdf(
  bytes: ArrayBuffer,
  options: CompressionOptions,
  progress: (value: CompressionProgress) => void
): Promise<CompressionResult> {
  const passes = compressionPasses(options),
    before = bytes.byteLength
  if (before < 1 || before > MAX_BYTES) throw new Error('PDF must be at most 50 MiB')
  const target = options.mode === 'target' ? options.targetBytes : null
  const result: CompressionResult = {
    bytes: null,
    before,
    after: before,
    targetMet: target === null ? null : before <= target,
    rounds: 0,
    changedImages: 0,
    eligibleImages: 0,
    skippedImages: 0
  }
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true })
  if (!doc.getPageCount() || doc.getPageCount() > 1000) throw new Error('PDF page count limit (1–1000)')
  const objects = doc.context.enumerateIndirectObjects()
  const { masked, complexPlacement } = inspectDocument(objects)
  if (target !== null && before <= target) return result
  if (
    typeof createImageBitmap !== 'function' ||
    typeof OffscreenCanvas !== 'function' ||
    typeof DecompressionStream !== 'function'
  )
    throw new Error('Local image compression is unavailable in this WebView')
  const placement = complexPlacement ? new Map<string, Placement>() : await placements(doc)
  let pixels = 0
  const rasters: Raster[] = []
  try {
    for (const [ref, object] of objects) {
      if (!(object instanceof PDFRawStream) || name(object.dict, 'Subtype') !== 'Image') continue
      const width = number(object.dict, 'Width') ?? 0,
        height = number(object.dict, 'Height') ?? 0
      if (
        !eligible(object) ||
        masked.has(ref.toString()) ||
        !Number.isSafeInteger(width) ||
        !Number.isSafeInteger(height) ||
        width <= 0 ||
        height <= 0 ||
        width * height > MAX_PIXELS ||
        pixels + width * height > MAX_TOTAL_PIXELS
      ) {
        result.skippedImages++
        continue
      }
      try {
        const bitmap = await decodeImage(object, width, height)
        pixels += width * height
        rasters.push({ ref, stream: object, width, height, bitmap, placement: placement.get(ref.toString()) })
      } catch {
        result.skippedImages++
      }
    }
    result.eligibleImages = rasters.length
    for (const [round, pass] of passes.entries()) {
      let changed = 0
      for (const image of rasters) {
        doc.context.assign(image.ref, image.stream)
        const replacement = await encodeImage(image, pass)
        if (replacement) {
          doc.context.assign(image.ref, replacement)
          changed++
        }
      }
      const candidate = await doc.save({ useObjectStreams: true, updateFieldAppearances: false })
      result.rounds = round + 1
      progress({ completed: round + 1, total: passes.length })
      if (candidate.byteLength < result.after) {
        result.bytes = candidate.buffer as ArrayBuffer
        result.after = candidate.byteLength
        result.changedImages = changed
        result.targetMet = target === null ? null : result.after <= target
      }
      // Ranked passes visit higher quality/detail first. Stop at the highest
      // ranked tested candidate that reaches the requested bound, not merely
      // the smallest candidate.
      if (target !== null && result.targetMet) break
    }
    return result
  } finally {
    for (const raster of rasters) raster.bitmap.close()
  }
}
