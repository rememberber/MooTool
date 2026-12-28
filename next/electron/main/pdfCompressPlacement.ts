import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef } from 'pdf-lib'
import { inflateSync } from 'node:zlib'

type Matrix = [number, number, number, number, number, number]
type Placement = { width: number; height: number }
const name = PDFName.of
const identity: Matrix = [1, 0, 0, 1, 0, 0]
const maxContent = 8 * 1024 * 1024
const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0]*b[0] + a[2]*b[1], a[1]*b[0] + a[3]*b[1],
  a[0]*b[2] + a[2]*b[3], a[1]*b[2] + a[3]*b[3],
  a[0]*b[4] + a[2]*b[5] + a[4], a[1]*b[4] + a[3]*b[5] + a[5]
]
const finite = (values: number[]) => values.length === 6 && values.every(value => Number.isFinite(value) && Math.abs(value) <= 1e9)
function streamContent(stream: PDFRawStream): Uint8Array {
  if (stream.dict.has(name('DecodeParms'))) throw Error('Unsupported content filter')
  const filter = stream.dict.lookup(name('Filter'))
  if (!filter) { if (stream.contents.length > maxContent) throw Error('Content limit'); return stream.contents }
  if (filter !== name('FlateDecode')) throw Error('Unsupported content filter')
  return inflateSync(stream.contents, { maxOutputLength: maxContent })
}

function* lex(bytes: Uint8Array): Generator<string> {
  // Content is byte-oriented. Strings, hexadecimal strings and inline arrays/
  // dictionaries are consumed atomically, never interpreted as PDF operators.
  const input = Buffer.from(bytes).toString('latin1')
  let i = 0
  const whitespace = /[\x00\x09\x0a\x0c\x0d\x20]/
  const delimiter = /[\x00\x09\x0a\x0c\x0d\x20()[\]<>/%]/
  const skipSpace = () => {
    while (i < input.length) {
      if (whitespace.test(input[i])) i++
      else if (input[i] === '%') { while (i < input.length && input[i] !== '\n' && input[i] !== '\r') i++ }
      else break
    }
  }
  const literal = () => {
    i++; let depth = 1
    while (i < input.length && depth) {
      const char = input[i++]
      if (char === '\\') { i++; continue }
      if (char === '(') depth++
      if (char === ')') depth--
    }
    if (depth) throw Error('Invalid PDF string')
  }
  const composite = (depth: number): void => {
    if (depth > 32) throw Error('Nested PDF content')
    const closing = input[i] === '[' ? ']' : '>>'
    i += closing === ']' ? 1 : 2
    while (i < input.length) {
      skipSpace()
      if (input.startsWith(closing, i)) { i += closing.length; return }
      consume(depth + 1)
    }
    throw Error('Invalid PDF composite')
  }
  const consume = (depth = 0): string => {
    const start = i
    if (input[i] === '(') { literal(); return '#' }
    if (input[i] === '[' || input.startsWith('<<', i)) { composite(depth); return '#' }
    if (input[i] === '<') { const end = input.indexOf('>', i+1); if (end < 0) throw Error('Invalid PDF hex'); i = end+1; return '#' }
    if (input[i] === '/') { i++; while (i < input.length && !delimiter.test(input[i])) i++; return input.slice(start, i) }
    while (i < input.length && !delimiter.test(input[i])) i++
    if (i === start) throw Error('Unexpected PDF delimiter')
    return input.slice(start, i)
  }
  while (i < input.length) { skipSpace(); if (i < input.length) yield consume() }
}

export type PlacementAnalysis = { placements: Map<PDFRef, Placement>; canDownsample: boolean; safeColor: boolean }
/** Conservative DPI analysis. Any uncertain placement disables downsampling,
 * and custom device color spaces disable lossy conversion. A shared image uses
 * the largest physical width/height across all known page/form occurrences. */
export function analyzeImagePlacement(doc: PDFDocument): PlacementAnalysis {
  const placements = new Map<PDFRef, Placement>()
  let operatorBudget = 500_000
  let remainingBytes = 32 * 1024 ** 2
  let safeColor = true
  let canDownsample = true
  const context = doc.context
  const hasEntries = (dict: unknown) => dict instanceof PDFDict && dict.keys().length > 0
  // Look at all resource dictionaries, including forms and appearances that are
  // not directly painted by page content. A custom default DeviceRGB/Gray is
  // not safely equivalent to a JPEG encoder's ordinary RGB output.
  for (const [, obj] of context.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFRawStream ? obj.dict : obj instanceof PDFDict ? obj : undefined
    if (!dict) continue
    const resources = dict.lookup(name('Resources'))
    if (resources instanceof PDFDict) {
      const colors = resources.lookup(name('ColorSpace'))
      if (colors instanceof PDFDict && ['DefaultRGB', 'DefaultGray'].some(key => colors.has(name(key)))) safeColor = false
      if (hasEntries(resources.lookup(name('Pattern')))) canDownsample = false
    }
    if (dict.lookup(name('Subtype')) === name('Type3') || dict.has(name('AP'))) canDownsample = false
    const mask = dict.lookup(name('SMask'))
    if (mask instanceof PDFDict) { canDownsample = false; safeColor = false }
  }
  function checkResources(resources: PDFDict | undefined) {
    if (!resources) return
    const colors = resources.lookup(name('ColorSpace'))
    if (colors instanceof PDFDict && ['DefaultRGB', 'DefaultGray'].some(key => colors.has(name(key)))) safeColor = false
    if (hasEntries(resources.lookup(name('Pattern')))) canDownsample = false
    const fonts = resources.lookup(name('Font'))
    if (fonts instanceof PDFDict && fonts.values().some(value => { const font = context.lookup(value); return font instanceof PDFDict && font.lookup(name('Subtype')) === name('Type3') })) canDownsample = false
    const ext = resources.lookup(name('ExtGState'))
    if (ext instanceof PDFDict && ext.values().some(value => { const gs = context.lookup(value); return gs instanceof PDFDict && gs.has(name('SMask')) && gs.lookup(name('SMask')) !== name('None') })) { canDownsample = false; safeColor = false }
  }
  function scan(streams: PDFRawStream[], resources: PDFDict | undefined, matrix: Matrix, ancestors: Set<PDFRawStream>, depth: number) {
    if (depth > 8) throw Error('Form recursion limit')
    checkResources(resources)
    const decoded = streams.map(stream => streamContent(stream))
    const size = decoded.reduce((sum, bytes) => sum+bytes.length+1, 0)
    remainingBytes -= size
    if (size > maxContent || remainingBytes < 0) throw Error('Content limit')
    const bytes = Buffer.concat(decoded.flatMap(bytes => [bytes, Buffer.from('\n')]))
    let ctm = matrix
    const stack: Matrix[] = []
    let operands: string[] = []
    for (const token of lex(bytes)) {
      if (--operatorBudget < 0) throw Error('Operator limit')
      if (token === '#' || token.startsWith('/') || /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(token) || ['true','false','null'].includes(token)) {
        if (operands.length < 32) operands.push(token)
        continue
      }
      if (token === 'BI' || token === 'ID' || token === 'EI') throw Error('Inline image')
      if (token === 'q') { if (stack.length >= 128) throw Error('Graphics stack'); stack.push(ctm) }
      else if (token === 'Q') { const saved = stack.pop(); if (!saved) throw Error('Graphics stack'); ctm = saved }
      else if (token === 'cm') {
        const values = operands.map(Number)
        if (!finite(values)) throw Error('Invalid matrix')
        ctm = multiply(ctm, values as Matrix)
        if (!finite(ctm)) throw Error('Invalid matrix')
      } else if (token === 'Do') {
        if (operands.length !== 1 || !operands[0].startsWith('/')) throw Error('Invalid XObject')
        const xo = resources?.lookup(name('XObject'))
        const ref = xo instanceof PDFDict ? xo.get(name(operands[0].slice(1))) : undefined
        const stream = context.lookup(ref)
        if (!(stream instanceof PDFRawStream)) throw Error('Unknown XObject')
        const subtype = stream.dict.lookup(name('Subtype'))
        if (subtype === name('Image') && ref instanceof PDFRef) {
          const width = Math.hypot(ctm[0],ctm[1]), height = Math.hypot(ctm[2],ctm[3])
          if (!(width > 0 && height > 0)) throw Error('Degenerate placement')
          // Use the largest singular value when skewed so neither dimension is
          // undersampled by relying solely on the axis magnitudes.
          const dot = ctm[0]*ctm[2]+ctm[1]*ctm[3]
          if (Math.abs(dot) > 1e-7 * width * height) throw Error('Skewed image placement')
          const previous = placements.get(ref)
          placements.set(ref, { width: Math.max(width, previous?.width ?? 0), height: Math.max(height, previous?.height ?? 0) })
        } else if (subtype === name('Form')) {
          if (ancestors.has(stream)) throw Error('Recursive Form')
          const raw = stream.dict.lookup(name('Matrix'))
          const values = raw instanceof PDFArray ? raw.asArray().map(value => context.lookup(value)).map(value => value instanceof PDFNumber ? value.asNumber() : NaN) : identity
          if (!finite(values)) throw Error('Invalid Form matrix')
          const formResources = stream.dict.lookup(name('Resources'))
          if (formResources && !(formResources instanceof PDFDict)) throw Error('Invalid Form resources')
          scan([stream], formResources instanceof PDFDict ? formResources : resources, multiply(ctm, values as Matrix), new Set([...ancestors, stream]), depth + 1)
        } else throw Error('Unsupported XObject')
      }
      operands = []
    }
    if (stack.length) throw Error('Unbalanced graphics state')
  }
  for (const page of doc.getPages()) {
    try {
      const annots = page.node.Annots()
      if (annots && annots.size() > 0) canDownsample = false
      const resources = page.node.Resources()
      checkResources(resources)
      const content = page.node.Contents()
      const streams = content instanceof PDFArray ? content.asArray().map(value => context.lookup(value)) : content ? [content] : []
      if (!streams.every(value => value instanceof PDFRawStream)) throw Error('Unsupported page content')
      const unit = page.node.lookup(name('UserUnit'))
      const scale = unit instanceof PDFNumber ? unit.asNumber() : 1
      if (!Number.isFinite(scale) || scale <= 0 || scale > 75000) throw Error('Unsupported page scale')
      scan(streams as PDFRawStream[], resources, [scale,0,0,scale,0,0], new Set(), 0)
    } catch { canDownsample = false }
  }
  return { placements, canDownsample, safeColor }
}
