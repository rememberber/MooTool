import { randomUUID } from 'node:crypto'
import { basename, join, parse } from 'node:path'
import { pdfCompressLimits, normalizePdfCompressSettings, type PdfCompressRequest, type PdfCompressSourceInfo } from '../../src/shared/contracts/pdf'
import type { PdfCompressInspection, PdfCompressSource, PdfCompressTaskFile, PdfCompressWorkerResult, PdfCompressPreviewSource } from './pdfCompressService'

/** Only native dialog-selected PDF hashes can be used by this renderer. */
export class PdfCompressAccess {
  private readonly comparisons = new Map<number, Map<string,PdfCompressPreviewSource>>()
  private readonly sources = new Map<number, Map<string, PdfCompressSource>>()
  remember(owner: number, inspection: PdfCompressInspection[]): PdfCompressSourceInfo[] {
    const selected = this.sources.get(owner) ?? new Map<string,PdfCompressSource>()
    this.sources.set(owner, selected)
    return inspection.map(item => {
      const token = randomUUID()
      if (!item.source || item.issue) return { token, name:item.name, size:item.size,pageCount:0,issue:item.issue??'invalid' }
      // Retain bounded capabilities per renderer; UI explicitly releases removed
      // rows, and duplicate selection reuses the original capability.
      for (const [existing, file] of selected) if (file.path===item.source.path && file.digest===item.source.digest) return {
        token:existing,name:file.name,size:file.size,pageCount:file.pageCount
      }
      if (selected.size>=pdfCompressLimits.maxFiles || [...selected.values()].reduce((n,f)=>n+f.size,0)+item.source.size>pdfCompressLimits.maxBatchBytes) return {token,name:item.name,size:item.size,pageCount:0,issue:'limit'}
      selected.set(token,item.source)
      return {token,name:item.source.name,size:item.source.size,pageCount:item.source.pageCount}
    })
  }
  forget(owner: number, token?: unknown): void {
    if (typeof token==='string') { this.sources.get(owner)?.delete(token); this.comparisons.get(owner)?.delete(token) }
    else if (token===undefined) { this.sources.delete(owner); this.comparisons.delete(owner) }
  }
  rememberResults(owner:number,result:PdfCompressWorkerResult): void {
    const sources=this.sources.get(owner), comparisons=new Map<string,PdfCompressPreviewSource>()
    for(const item of result.items) {
      const source=sources?.get(item.token)
      if(source && item.outputPath && item.outputDigest) comparisons.set(item.token, {
        token:item.token,source,outputPath:item.outputPath,outputDigest:item.outputDigest,outputSize:item.outputSize
      })
    }
    this.comparisons.set(owner, comparisons)
  }
  preview(owner:number,token:unknown): PdfCompressPreviewSource {
    const result=typeof token==='string'?this.comparisons.get(owner)?.get(token):undefined
    if(!result) throw Error('Invalid PDF compression comparison')
    return result
  }
  authorize(owner: number, input: unknown): { sources: { token:string;source:PdfCompressSource }[]; settings: PdfCompressRequest['settings'] } {
    if (!input || typeof input!=='object' || Array.isArray(input)) throw Error('Invalid PDF compression request')
    const {tokens,settings}=input as Partial<PdfCompressRequest>
    const map=this.sources.get(owner)
    if (!map || !Array.isArray(tokens) || !tokens.length || tokens.length>pdfCompressLimits.maxFiles
      || new Set(tokens).size!==tokens.length || tokens.some(token=>typeof token!=='string'||!map.has(token))) throw Error('Invalid PDF compression input')
    const sources=tokens.map(token=>({token,source:map.get(token)!}))
    if (sources.reduce((sum,item)=>sum+item.source.size,0)>pdfCompressLimits.maxBatchBytes) throw Error('PDF compression batch too large')
    return {sources,settings:normalizePdfCompressSettings(settings)}
  }
}
export function planCompressOutputs(sources: ReturnType<PdfCompressAccess['authorize']>['sources'], directory:string): PdfCompressTaskFile[] {
  // Avoid collisions even for equal basenames from different directories and
  // case-insensitive systems; actual destination publication is exclusive.
  const names=new Set<string>()
  return sources.map(({token,source})=>{
    const stem=parse(basename(source.path)).name.slice(0,170)
    let fileName=`${stem}_compressed.pdf`, sequence=2
    while(names.has(fileName.toLocaleLowerCase())) fileName=`${stem}_compressed_${sequence++}.pdf`
    names.add(fileName.toLocaleLowerCase())
    return {...source,token,outputPath:join(directory,fileName)}
  })
}
