import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { inflateSync } from 'node:zlib'
import { decode as decodeJPEG, encode as encodeJPEG } from 'jpeg-js'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef } from 'pdf-lib'
import { pdfCompressLimits, normalizePdfCompressSettings, type PdfCompressComparison, type PdfCompressIssue, type PdfCompressSettings, type PdfCompressItem } from '../../src/shared/contracts/pdf'
import { checkPdfCancellation, readBoundedPdf, type PdfProcessingOptions } from './pdfService'
import { analyzeImagePlacement } from './pdfCompressPlacement'

const name = PDFName.of
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
type Profile = { dpi: number; quality: number }
type Image = { ref: PDFRef; stream: PDFRawStream; width: number; height: number; rgba: Uint8Array; placement?: { width: number; height: number } }
export type PdfCompressSource = { path: string; name: string; size: number; pageCount: number; digest: string }
export type PdfCompressInspection = { source?: PdfCompressSource; name: string; issue?: PdfCompressIssue; size: number }
export type PdfCompressWorkerItem = PdfCompressItem & { outputDigest?: string }
export type PdfCompressWorkerResult = { items:PdfCompressWorkerItem[]; outputs:string[] }
export type PdfCompressPreviewSource = { token:string; source:PdfCompressSource; outputPath:string; outputDigest:string; outputSize:number }
export type PdfCompressTaskFile = PdfCompressSource & { token: string; outputPath: string }
class CompressionError extends Error { constructor(readonly issue: PdfCompressIssue) { super(issue) } }
const classify = (error: unknown): PdfCompressIssue => error instanceof CompressionError ? error.issue : 'invalid'
const numeric = (dict: PDFDict, key: string, fallback = NaN) => {
  const value = dict.lookup(name(key))
  return value instanceof PDFNumber ? value.asNumber() : value === undefined ? fallback : NaN
}


async function parseDocument(bytes: Uint8Array): Promise<PDFDocument> {
  let doc: PDFDocument
  try { doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true }) }
  catch (error) {
    if (error instanceof Error && /encrypt/i.test(error.message)) throw new CompressionError('encrypted')
    throw new CompressionError('invalid')
  }
  if (doc.isEncrypted) throw new CompressionError('encrypted')
  const count = doc.getPageCount()
  if (count < 1 || count > pdfCompressLimits.maxPages) throw new CompressionError('limit')
  if (doc.catalog.has(name('Perms'))) throw new CompressionError('signed')
  // Refuse signature fields/certification/incremental signature dictionaries:
  // reserialization would invalidate a digital signature.
  const stack=doc.context.enumerateIndirectObjects().map(([,value])=>value)
  const visited=new Set<object>()
  while(stack.length) {
    const value=stack.pop()!
    if(visited.has(value)) continue
    visited.add(value)
    if(visited.size>500_000) throw new CompressionError('limit')
    const dict=value instanceof PDFDict?value:value instanceof PDFRawStream?value.dict:undefined
    if(dict) {
      if(dict.lookup(name('Type'))===name('Sig')||dict.lookup(name('FT'))===name('Sig')||dict.has(name('ByteRange'))) throw new CompressionError('signed')
      stack.push(...dict.values().filter(item=>item instanceof PDFDict||item instanceof PDFArray||item instanceof PDFRawStream))
    } else if(value instanceof PDFArray) stack.push(...value.asArray().filter(item=>item instanceof PDFDict||item instanceof PDFArray||item instanceof PDFRawStream))
  }
  return doc
}
async function boundedSource(path: string) {
  try { return await readBoundedPdf(path) }
  catch (error) { throw new CompressionError(/50 MiB|regular PDF/i.test(String(error)) ? 'limit' : 'invalid') }
}
export async function inspectCompressSources(paths: string[], options: PdfProcessingOptions = {}): Promise<PdfCompressInspection[]> {
  const results: PdfCompressInspection[] = []
  for (const [index, path] of paths.entries()) {
    const fileName = basename(path)
    try {
      const bytes = await boundedSource(path)
      const doc = await parseDocument(bytes)
      results.push({ name: fileName, size: bytes.length, source: { path, name: fileName, size: bytes.length, pageCount: doc.getPageCount(), digest: hash(bytes) } })
    } catch (error) { results.push({ name: fileName, size: 0, issue: classify(error) }) }
    options.onProgress?.({ phase: 'reading', completed: index+1, total: paths.length, name: fileName })
  }
  return results
}

function paeth(a: number, b: number, c: number) {
  const p = a+b-c, pa = Math.abs(p-a), pb = Math.abs(p-b), pc = Math.abs(p-c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}
function flatePixels(stream: PDFRawStream, width: number, height: number, channels: number): Uint8Array {
  const params = stream.dict.lookup(name('DecodeParms'))
  const predictor = params instanceof PDFDict ? numeric(params, 'Predictor', 1) : 1
  if (params && !(params instanceof PDFDict)) throw Error('Unsupported predictor')
  if (params instanceof PDFDict && predictor !== 1 && (numeric(params,'Colors',1) !== channels
    || numeric(params,'Columns',1) !== width || numeric(params,'BitsPerComponent',8) !== 8)) throw Error('Unsupported predictor dimensions')
  const stride = width*channels
  const png = predictor >= 10 && predictor <= 15
  if (!(predictor === 1 || predictor === 2 || png)) throw Error('Unsupported predictor')
  const expected = (stride+(png ? 1 : 0))*height
  const raw = inflateSync(stream.contents, { maxOutputLength: expected })
  if (raw.length !== expected) throw Error('Truncated image')
  const pixels = new Uint8Array(stride*height)
  if (predictor === 1) pixels.set(raw)
  else if (predictor === 2) {
    pixels.set(raw)
    for (let y=0; y<height; y++) for (let x=channels; x<stride; x++) pixels[y*stride+x] += pixels[y*stride+x-channels]
  } else {
    for (let y=0; y<height; y++) {
      const filter = raw[y*(stride+1)]
      if (filter > 4) throw Error('Unsupported PNG row filter')
      for (let x=0; x<stride; x++) {
        const left = x>=channels ? pixels[y*stride+x-channels] : 0
        const up = y>0 ? pixels[(y-1)*stride+x] : 0
        const corner = x>=channels && y>0 ? pixels[(y-1)*stride+x-channels] : 0
        const adjustment = filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left+up)>>1 : filter === 4 ? paeth(left,up,corner) : 0
        pixels[y*stride+x] = raw[y*(stride+1)+1+x]+adjustment
      }
    }
  }
  const rgba = new Uint8Array(width*height*4)
  for (let i=0,j=0; i<pixels.length; i+=channels,j+=4) {
    rgba[j]=pixels[i]; rgba[j+1]=pixels[i+(channels===3?1:0)]; rgba[j+2]=pixels[i+(channels===3?2:0)]; rgba[j+3]=255
  }
  return rgba
}

function collectImages(doc: PDFDocument): { images: Image[]; skipped: number } {
  const { placements, canDownsample, safeColor } = analyzeImagePlacement(doc)
  const images: Image[] = []
  const indirect=doc.context.enumerateIndirectObjects()
  const maskRefs=new Set<PDFRef>()
  for(const [,value] of indirect) {
    const dict=value instanceof PDFRawStream?value.dict:value instanceof PDFDict?value:undefined
    if(dict) for(const key of ['SMask','Mask']) {
      const reference=dict.get(name(key))
      if(reference instanceof PDFRef) maskRefs.add(reference)
    }
  }
  let totalPixels = 0, skipped = 0
  const allowedKeys = new Set(['Type','Subtype','Width','Height','ColorSpace','BitsPerComponent','Filter','DecodeParms','Length','Interpolate','Name','Intent'].map(name))
  for (const [ref, stream] of indirect) {
    if (!(stream instanceof PDFRawStream) || stream.dict.lookup(name('Subtype')) !== name('Image')) continue
    const dict = stream.dict
    const width = numeric(dict,'Width'), height = numeric(dict,'Height')
    const color = dict.lookup(name('ColorSpace')), filter = dict.lookup(name('Filter'))
    const channels = color === name('DeviceRGB') ? 3 : color === name('DeviceGray') ? 1 : 0
    // Unsupported image dictionaries are preserved byte-for-byte, including
    // transparency masks, indexed/ICC/CMYK, special decode arrays and JPX/CCITT.
    if (!safeColor || maskRefs.has(ref) || dict.keys().some(key => !allowedKeys.has(key)) || !channels
      || numeric(dict,'BitsPerComponent') !== 8 || ![name('DCTDecode'), name('FlateDecode')].includes(filter as PDFName)
      || !Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0
      || width*height > pdfCompressLimits.maxImagePixels || totalPixels+width*height > pdfCompressLimits.maxTotalImagePixels) { skipped++; continue }
    try {
      let rgba: Uint8Array
      if (filter === name('DCTDecode')) {
        if (dict.has(name('DecodeParms'))) throw Error('Unsupported JPEG decode parameters')
        // Embedded ICC profiles are not reproduced by the JPEG encoder.
        if (Buffer.from(stream.contents.buffer,stream.contents.byteOffset,stream.contents.byteLength).includes(Buffer.from('ICC_PROFILE\0'))) throw Error('Embedded color profile')
        const decoded = decodeJPEG(stream.contents, { useTArray:true, formatAsRGBA:true, tolerantDecoding:false, maxResolutionInMP:12, maxMemoryUsageInMB:128 })
        if (decoded.width !== width || decoded.height !== height || decoded.data.length !== width*height*4) throw Error('Invalid JPEG dimensions')
        rgba = decoded.data
      } else rgba = flatePixels(stream,width,height,channels)
      images.push({ ref, stream, width, height, rgba, placement: canDownsample ? placements.get(ref) : undefined })
      totalPixels+=width*height
    } catch { skipped++ }
  }
  return { images, skipped }
}

/** Area averaging downsample, in bounded memory, no enlargement. */
function scaled(image: Image, dpi: number) {
  const placement = image.placement
  const ratio = placement ? Math.min(1, Math.max((placement.width*dpi/72)/image.width, (placement.height*dpi/72)/image.height)) : 1
  const width = Math.max(1, Math.ceil(image.width*ratio)), height = Math.max(1, Math.ceil(image.height*ratio))
  if (width >= image.width && height >= image.height) return {width:image.width,height:image.height,data:image.rgba}
  const data = new Uint8Array(width*height*4)
  for (let y=0;y<height;y++) {
    const sy0 = Math.floor(y*image.height/height), sy1 = Math.max(sy0+1, Math.floor((y+1)*image.height/height))
    for (let x=0;x<width;x++) {
      const sx0 = Math.floor(x*image.width/width), sx1 = Math.max(sx0+1, Math.floor((x+1)*image.width/width))
      let r=0,g=0,b=0
      for (let sy=sy0;sy<sy1;sy++) for (let sx=sx0;sx<sx1;sx++) {
        const index=(sy*image.width+sx)*4
        r+=image.rgba[index]; g+=image.rgba[index+1]; b+=image.rgba[index+2]
      }
      const n=(sy1-sy0)*(sx1-sx0), i=(y*width+x)*4
      data[i]=Math.round(r/n);data[i+1]=Math.round(g/n); data[i+2]=Math.round(b/n);data[i+3]=255
    }
  }
  return {width,height,data}
}

const profiles: Record<'light'|'standard'|'strong',Profile> = { light:{dpi:300,quality:90}, standard:{dpi:180,quality:80}, strong:{dpi:100,quality:60} }
const targetProfiles: Profile[] = [
  {dpi:600,quality:95},{dpi:300,quality:90},{dpi:240,quality:86},{dpi:180,quality:80},
  {dpi:150,quality:72},{dpi:110,quality:60},{dpi:90,quality:45},{dpi:72,quality:30}
]
type Candidate = { bytes: Uint8Array; optimizedImages: number; profile?: Profile }
const save = (doc: PDFDocument) => doc.save({ useObjectStreams:true, updateFieldAppearances:false, addDefaultPage:false })
async function candidate(doc: PDFDocument, images: Image[], profile: Profile,options:PdfProcessingOptions): Promise<Candidate> {
  let optimizedImages = 0
  for (const image of images) {
    checkPdfCancellation(options)
    doc.context.assign(image.ref, image.stream)
    try {
      const resized = scaled(image,profile.dpi)
      const jpeg = encodeJPEG(resized,profile.quality)
      if (jpeg.data.length+32 >= image.stream.contents.length) continue
      const dict=image.stream.dict.clone()
      dict.set(name('Filter'),name('DCTDecode'))
      dict.delete(name('DecodeParms'))
      dict.set(name('ColorSpace'),name('DeviceRGB'))
      dict.set(name('Width'),PDFNumber.of(jpeg.width)); dict.set(name('Height'),PDFNumber.of(jpeg.height))
      dict.set(name('Length'),PDFNumber.of(jpeg.data.length))
      doc.context.assign(image.ref,PDFRawStream.of(dict,jpeg.data))
      optimizedImages++
    } catch { /* Keep the exact original image if encoding fails. */ }
  }
  checkPdfCancellation(options)
  return {bytes:await save(doc),optimizedImages,profile}
}
function pageSignature(doc: PDFDocument) {
  return JSON.stringify(doc.getPages().map(page => ({
    media:page.getMediaBox(),crop:page.getCropBox(),bleed:page.getBleedBox(),trim:page.getTrimBox(),
    art:page.getArtBox(),rotation:page.getRotation().angle
  })))
}
async function compressOne(file: PdfCompressTaskFile, settings: PdfCompressSettings, options: PdfProcessingOptions, progress: (round: number)=>void): Promise<PdfCompressWorkerItem> {
  const base = { token:file.token,name:file.name,originalSize:file.size,outputSize:file.size,rounds:0,optimizedImages:0,skippedImages:0 }
  try {
    checkPdfCancellation(options)
    const bytes = await boundedSource(file.path)
    if (bytes.length !== file.size || hash(bytes)!==file.digest) throw new CompressionError('changed')
    const target = Math.floor(settings.targetMB*1_000_000)
    if (settings.mode==='target' && bytes.length<=target) return {...base,status:'alreadyUnder'}
    const doc = await parseDocument(bytes)
    const signature=pageSignature(doc)
    const catalogKeys=doc.catalog.keys()
    let best:Candidate={bytes,optimizedImages:0}
    const consider=(value:Candidate)=>{ if(value.bytes.length<best.bytes.length) best=value }
    const structural:Candidate={bytes:await save(doc), optimizedImages:0}
    consider(structural); progress(1)
    if (settings.mode==='target' && best.bytes.length<=target) {
      base.rounds=1
    } else {
      const {images,skipped}=collectImages(doc)
      base.skippedImages=skipped
      base.rounds=1
      if (images.length) {
        const attempt=async (profile:Profile) => {
          checkPdfCancellation(options); const result=await candidate(doc,images,profile,options); base.rounds++; progress(base.rounds); consider(result); return result
        }
        if(settings.mode==='target') {
          let failing: Profile|undefined, fitting: Profile|undefined, fit: Candidate|undefined
          for(const profile of targetProfiles) {
            const result=await attempt(profile)
            if(result.bytes.length<=target){ fitting=profile;fit=result;break }
            failing=profile
          }
          // The ladder is ordered by fidelity. Refine the first successful
          // interval toward higher DPI/quality, rather than just smallest bytes.
          if(fit && failing && fitting) {
            let high: Profile = failing, low: Profile = fitting
            for(let i=0;i<3;i++) {
              const mid: Profile={dpi:Math.floor((high.dpi+low.dpi)/2),quality:Math.floor((high.quality+low.quality)/2)}
              if(mid.dpi===low.dpi && mid.quality===low.quality) break
              const result=await attempt(mid)
              if(result.bytes.length<=target){ low=mid;fit=result } else high=mid
            }
          }
          if(fit) best=fit
        } else await attempt(settings.mode==='custom'?{dpi:settings.dpi,quality:settings.quality}:profiles[settings.mode])
      }
    }
    if(best.bytes.length>=bytes.length) return {...base,status:'unchanged'}
    checkPdfCancellation(options)
    const verified=await parseDocument(best.bytes)
    if(pageSignature(verified)!==signature || catalogKeys.some(key=>!verified.catalog.has(key))) throw new CompressionError('unsupported')
    try { await writeFile(options.outputPath?.(file.outputPath) ?? file.outputPath,best.bytes,{flag:'wx',mode:0o600}) } catch { throw new CompressionError('write') }
    return {...base,status:settings.mode==='target' && best.bytes.length>target?'targetMissed':'compressed', outputPath:file.outputPath,
      outputSize:best.bytes.length, outputDigest:hash(best.bytes), optimizedImages:best.optimizedImages, dpi:best.profile?.dpi,quality:best.profile?.quality}
  } catch (error) { checkPdfCancellation(options); return {...base,status:'error',issue:classify(error)} }
}
export async function compressPdfBatch(files: PdfCompressTaskFile[],input: PdfCompressSettings,options: PdfProcessingOptions={}): Promise<PdfCompressWorkerResult> {
  const settings=normalizePdfCompressSettings(input)
  if (!files.length || files.length>pdfCompressLimits.maxFiles || files.reduce((sum,file)=>sum+file.size,0)>pdfCompressLimits.maxBatchBytes) throw Error('PDF compression limits exceeded')
  const items:PdfCompressWorkerItem[]=[]
  const maxRounds=settings.mode==='target'?12:2
  for(const [index,file] of files.entries()) {
    checkPdfCancellation(options)
    items.push(await compressOne(file,settings,options,round=>options.onProgress?.({phase:'processing',completed:index*maxRounds+round,total:files.length*maxRounds,name:file.name})))
    options.onProgress?.({phase:'processing',completed:(index+1)*maxRounds,total:files.length*maxRounds,name:file.name})
  }
  checkPdfCancellation(options)
  return {items,outputs:items.flatMap(item=>item.outputPath?[item.outputPath]:[])}
}

/** Explicit local comparison of the exact source and output bytes; a changed
 * path is refused rather than displaying a misleading before/after result. */
export async function readCompressComparison(selection: PdfCompressPreviewSource): Promise<PdfCompressComparison> {
  const before=await boundedSource(selection.source.path), after=await boundedSource(selection.outputPath)
  if (hash(before)!==selection.source.digest || hash(after)!==selection.outputDigest || after.length!==selection.outputSize) throw new CompressionError('changed')
  const pageCount=selection.source.pageCount
  return {before:{token:selection.token+':before',name:selection.source.name,pageCount,bytes:before},
    after:{token:selection.token+':after',name:basename(selection.outputPath),pageCount,bytes:after}}
}
