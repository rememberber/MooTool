import { afterEach, beforeEach, describe, expect,it } from 'vitest'
import { mkdtemp,readFile,rm,writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { PDFDocument,PDFName,PDFArray,PDFRawStream } from 'pdf-lib'
import { compressPdfBatch, inspectCompressSources, readCompressComparison } from './pdfCompressService'
import { createCompressionFixture,images } from './pdfCompressFixture'
import { analyzeImagePlacement } from './pdfCompressPlacement'
import { PdfCompressAccess,planCompressOutputs } from './pdfCompressAccess'
import { normalizePdfCompressSettings,type PdfCompressSettings } from '../../src/shared/contracts/pdf'

let dir:string
beforeEach(async()=>{dir=await mkdtemp(join(tmpdir(),'mootool-pdf-compress-test-'))})
afterEach(async()=>{await rm(dir,{recursive:true,force:true})})
const config:PdfCompressSettings={mode:'target',targetMB:0.12,dpi:150,quality:78}
async function task(options:Parameters<typeof createCompressionFixture>[0]={},fileName='scan.pdf'){
  const fixture=await createCompressionFixture(options)
  const path=join(dir,fileName),outputPath=join(dir,fileName.replace('.pdf','_compressed.pdf'))
  await writeFile(path,fixture.bytes)
  const [inspection]=await inspectCompressSources([path])
  expect(inspection.issue).toBeUndefined()
  return {...fixture,task:{...inspection.source!,token:'token-'+fileName,outputPath}}
}
function contentStreams(doc:PDFDocument){
  return doc.getPages().map(page=>{
    const contents=page.node.Contents()
    const streams=contents instanceof PDFArray?contents.asArray().map(ref=>doc.context.lookup(ref)):[contents]
    return streams.map(stream=>Buffer.from((stream as PDFRawStream).contents))
  })
}
describe('PDF stream compression',()=>{
  it('searches a target while preserving page content, boxes, bookmarks, and both transparency streams',async()=>{
    const fixture=await task({transparent:true,shared:true})
    const original=await PDFDocument.load(fixture.bytes)
    const placement=analyzeImagePlacement(original)
    expect(placement.canDownsample).toBe(true)
    expect(placement.placements.get(fixture.imageRef)).toMatchObject({width:360,height:270})
    const progress:number[]=[]
    const result=await compressPdfBatch([fixture.task],config,{onProgress:value=>progress.push(value.completed)})
    const item=result.items[0]
    expect(item).toMatchObject({status:'compressed',optimizedImages:1,skippedImages:2})
    expect(item.rounds).toBeGreaterThan(2)
    expect(item.outputSize).toBeLessThanOrEqual(Math.floor(config.targetMB*1_000_000))
    expect(progress.at(-1)).toBe(12)
    const bytes=await readFile(item.outputPath!)
    expect(bytes.length).toBe(item.outputSize)
    const optimized=await PDFDocument.load(bytes)
    expect(optimized.getPages().map(page=>[page.getCropBox(),page.getRotation().angle])).toEqual(original.getPages().map(page=>[page.getCropBox(),page.getRotation().angle]))
    expect(contentStreams(optimized)).toEqual(contentStreams(original))
    expect(optimized.catalog.has(PDFName.of('Outlines'))).toBe(true)
    const baseImages=images(original),outImages=images(optimized)
    expect(outImages.filter(x=>x.width===2)).toEqual(baseImages.filter(x=>x.width===2))
    const scan=outImages.find(x=>x.ref===fixture.imageRef.toString())!
    expect(scan.width).toBeLessThan(1200)
    expect(scan.width).toBeGreaterThanOrEqual(Math.ceil(360*item.dpi!/72)-1)
    expect(await readFile(fixture.task.path)).toEqual(Buffer.from(fixture.bytes))
    const comparison=await readCompressComparison({token:item.token,source:fixture.task,outputPath:item.outputPath!,outputDigest:item.outputDigest!,outputSize:item.outputSize})
    expect(comparison.before.bytes).toEqual(Buffer.from(fixture.bytes))
    expect(comparison.after.bytes.length).toBe(bytes.length)
    await writeFile(item.outputPath!,'changed')
    await expect(readCompressComparison({token:item.token,source:fixture.task,outputPath:item.outputPath!,outputDigest:item.outputDigest!,outputSize:item.outputSize})).rejects.toThrow()
  },120_000)

  it('stops at a cooperative cancellation checkpoint without publishing any file',async()=>{
    const fixture=await task({width:700,height:550,transparent:true})
    let cancelled=false
    await expect(compressPdfBatch([fixture.task],{...config,targetMB:.01},{
      cancelled:()=>cancelled,
      onProgress:()=>{cancelled=true}
    })).rejects.toMatchObject({name:'AbortError'})
    await expect(readFile(fixture.task.outputPath)).rejects.toMatchObject({code:'ENOENT'})
    expect(await readFile(fixture.task.path)).toEqual(Buffer.from(fixture.bytes))
  })

  it('compresses Flate raster data at explicit physical DPI and reports impossible targets honestly',async()=>{
    const fixture=await task({width:1000,height:800,flate:true})
    const result=await compressPdfBatch([fixture.task],{...config,mode:'custom',dpi:150,quality:75})
    expect(result.items[0]).toMatchObject({status:'compressed',dpi:150,quality:75,optimizedImages:1})
    const out=await PDFDocument.load(await readFile(result.outputs[0]))
    const img=images(out)[0]
    expect(img.filter).toBe('/DCTDecode')
    expect(img.width).toBeGreaterThanOrEqual(375)
    expect(img.width).toBeLessThan(500)
    await rm(result.outputs[0])
    // Target is smaller than minimum structural overhead + image.
    const difficult=await task({width:1000,height:800,flate:true,transparent:true,transparentSize:128},'difficult.pdf')
    const impossible=await compressPdfBatch([difficult.task],{...config,targetMB:.01})
    expect(impossible.items[0].status).toBe('targetMissed')
    expect(impossible.items[0].outputSize).toBeGreaterThan(10000)
    expect(impossible.items[0].outputSize).toBeLessThan(difficult.bytes.length)
    const already=await compressPdfBatch([fixture.task],{...config,targetMB:50})
    expect(already).toMatchObject({outputs:[],items:[{status:'alreadyUnder'}]})
  },120_000)

  it('keeps dimensions when placement is uncertain and rejects signed, stale or malformed inputs',async()=>{
    const fixture=await task({width:700,height:550})
    const source=await PDFDocument.load(fixture.bytes)
    // A benign annotation makes downsample placement conservative; original
    // image resolution must remain even under strong compression.
    source.getPages()[0].node.set(PDFName.of('Annots'),source.context.obj([{Type:'Annot',Subtype:'Text',Rect:[0,0,5,5]}]))
    const uncertain=await source.save()
    await writeFile(fixture.task.path,uncertain)
    const [inspection]=await inspectCompressSources([fixture.task.path])
    expect(inspection.source).toBeDefined()
    const result=await compressPdfBatch([{...fixture.task,...inspection.source!}],{...config,mode:'strong'})
    expect(result.items[0].status).toBe('compressed')
    expect(images(await PDFDocument.load(await readFile(result.outputs[0])))[0]).toMatchObject({width:700,height:550})
    await writeFile(fixture.task.path,'changed')
    expect((await compressPdfBatch([fixture.task],config)).items[0]).toMatchObject({status:'error',issue:'changed'})
    const signed=await PDFDocument.create();signed.addPage();signed.catalog.set(PDFName.of('Perms'),signed.context.obj({}))
    const path=join(dir,'signed.pdf');await writeFile(path,await signed.save())
    expect((await inspectCompressSources([path,fixture.task.path])).map(row=>row.issue)).toEqual(['signed','invalid'])
  })
  it('bounds settings, scopes the selected tokens by renderer and creates distinct output names',async()=>{
    expect(()=>normalizePdfCompressSettings({...config,dpi:1000})).toThrow()
    const fixture=await task({width:300,height:200})
    const access=new PdfCompressAccess()
    const [source]=access.remember(4,[{source:fixture.task,name:fixture.task.name,size:fixture.task.size}])
    const request={tokens:[source.token],settings:config}
    expect(()=>access.authorize(5,request)).toThrow()
    expect(()=>access.authorize(4,{...request,tokens:[source.token,source.token]})).toThrow()
    const authorized=access.authorize(4,request)
    expect(planCompressOutputs([...authorized.sources,{token:'another',source:{...fixture.task,path:'/tmp/Scan.pdf'}}],dir).map(file=>file.outputPath)).toEqual([join(dir,'scan_compressed.pdf'),join(dir,'Scan_compressed_2.pdf')])
    access.forget(4,source.token)
    expect(()=>access.authorize(4,request)).toThrow()
  })
})
