import { FilePlus2, Trash2, Eye, Lock, ArrowLeftRight } from 'lucide-react'
import { lazy, Suspense, useCallback, useState } from 'react'
import type { PdfCompressComparison, PdfCompressItem, PdfCompressMode, PdfCompressSettings, PdfCompressSourceInfo } from '@/shared/contracts/pdf'
import { useI18n } from '@/shared/i18n/I18nProvider'
import { Dialog } from '@/shared/components/Dialog'
import './pdfCompress.css'

const Preview = lazy(() => import('./PdfOrganizePreview').then(module => ({default:module.PdfOrganizePreview})))
export type PdfCompressRow = PdfCompressSourceInfo & { selected: boolean }
export const initialPdfCompressSettings: PdfCompressSettings = {mode:'target',targetMB:5,dpi:180,quality:80}
const modes = ['target','light','standard','strong','custom'] as const
const scale = (bytes:number)=> bytes<1024 ? `${bytes} B` : bytes<1024**2 ? `${(bytes/1024).toFixed(1)} KiB` : `${(bytes/1024**2).toFixed(2)} MiB`

export function PdfCompressPanel({rows,results,settings,onSettings,onChoose,onSelected,onRemove,onCompare,busy,comparison,closeComparison,error}:{
  rows:PdfCompressRow[]; results:PdfCompressItem[]; settings:PdfCompressSettings
  onSettings:(value:PdfCompressSettings)=>void;onChoose:()=>void;onSelected:(token:string,selected:boolean)=>void
  onRemove:(token:string)=>void;onCompare:(token:string)=>void;busy:boolean;comparison:PdfCompressComparison|null
  closeComparison:()=>void;error:boolean
}) {
  const {t}=useI18n()
  const resultsByToken=new Map(results.map(result=>[result.token,result]))
  const saved=results.reduce((sum,row)=>sum+(row.outputPath ? row.originalSize-row.outputSize : 0),0)
  return <div className="pdf-compression">
    <div className="pdf-compression-options">
      <label><span>{t('pdf.compress.mode')}</span>
        <select disabled={busy} aria-label={t('pdf.compress.mode')} value={settings.mode} onChange={event=>onSettings({...settings,mode:event.target.value as PdfCompressMode})}>
          {modes.map(mode=><option key={mode} value={mode}>{t(`pdf.compress.mode.${mode}`)}</option>)}
        </select>
      </label>
      {settings.mode==='target' && <label><span>{t('pdf.compress.target')}</span><div className="pdf-compression-input">
        <input type="number" aria-label={t('pdf.compress.target')} min={0.01} max={50} step={0.01} disabled={busy} value={Number.isNaN(settings.targetMB)?'':settings.targetMB} onChange={event=>onSettings({...settings,targetMB:event.target.valueAsNumber})}/><small title="1 MB = 1,000,000 B">MB</small>
      </div></label>}
      {settings.mode==='custom' && <>
        <label><span>{t('pdf.compress.dpi')}</span><input type="number" min={72} max={600} step={1} aria-label={t('pdf.compress.dpi')} disabled={busy} value={Number.isNaN(settings.dpi)?'':settings.dpi} onChange={event=>onSettings({...settings,dpi:event.target.valueAsNumber})}/></label>
        <label><span>{t('pdf.compress.quality')}</span><div className="pdf-compression-input"><input type="number" min={20} max={95} step={1} aria-label={t('pdf.compress.quality')} disabled={busy} value={Number.isNaN(settings.quality)?'':settings.quality} onChange={event=>onSettings({...settings,quality:event.target.valueAsNumber})}/><small>%</small></div></label>
      </>}
      <p className="pdf-compression-mode-detail">{t(`pdf.compress.detail.${settings.mode}`)}</p>
      {error && <p className="pdf-status--error" role="alert">{t('pdf.compress.invalidSettings')}</p>}
    </div>
    <aside className="pdf-compression-privacy"><Lock size={15} aria-hidden="true"/><span>{t('pdf.compress.note')}</span></aside>
    {rows.length===0 ? <div className="pdf-organizer-empty">
      <FilePlus2 size={28} aria-hidden="true"/><strong>{t('pdf.compress.empty')}</strong><p>{t('pdf.compress.limits')}</p>
      <button className="dialog-button" type="button" disabled={busy} onClick={onChoose}><FilePlus2 size={14}/>{t('pdf.chooseEmpty')}</button>
    </div> : <div className="pdf-table-wrap pdf-compression-table" inert={busy}><table className="pdf-table">
      <thead><tr><th>#</th><th>{t('pdf.fileName')}</th><th>{t('pdf.compress.before')}</th><th>{t('pdf.compress.after')}</th><th>{t('pdf.compress.saving')}</th><th>{t('pdf.progress')}</th><th/></tr></thead>
      <tbody>{rows.map(row=>{
        const result=resultsByToken.get(row.token)
        const reason=result?.issue??row.issue
        const hasOutput=Boolean(result?.outputPath)
        return <tr key={row.token}>
          <td><input type="checkbox" checked={row.selected} aria-label={`${t('pdf.select')} ${row.name}`} disabled={Boolean(row.issue)} onChange={event=>onSelected(row.token,event.target.checked)}/></td>
          <td><strong title={row.name}>{row.name}</strong><small>{row.pageCount>0?`${row.pageCount} ${t('pdf.pages')}`:'—'}</small></td>
          <td>{row.size>0?scale(row.size):'—'}</td><td>{result && result.status!=='error'?scale(result.outputSize):'—'}</td>
          <td>{result && result.originalSize>0 && result.status!=='error'?`${Math.max(0,100*(1-result.outputSize/result.originalSize)).toFixed(1)}%`:'—'}</td>
          <td><span className={`pdf-status pdf-status--${reason?'error':result?.status==='targetMissed'?'warning':hasOutput?'done':'ready'}`}>
            {reason?t(`pdf.compress.issue.${reason}`):result?t(`pdf.compress.status.${result.status}`):t('pdf.status.ready')}</span>
            {result&&result.rounds>0&&<small>{t('pdf.compress.rounds',{count:String(result.rounds)})} · {t('pdf.compress.images',{optimized:String(result.optimizedImages),skipped:String(result.skippedImages)})}</small>}
            {result?.quality&&<small>{t('pdf.compress.dpi')} {result.dpi} · JPEG {result.quality}%</small>}
          </td>
          <td><div className="pdf-compression-row-actions">
            {hasOutput&&<button className="icon-button" type="button" aria-label={`${t('pdf.compress.compare')} ${row.name}`} title={t('pdf.compress.compare')} onClick={()=>onCompare(row.token)}><Eye size={15}/></button>}
            <button className="icon-button" type="button" aria-label={`${t('common.action.delete')} ${row.name}`} onClick={()=>onRemove(row.token)}><Trash2 size={14}/></button>
          </div></td>
        </tr>
      })}</tbody>
    </table></div>}
    {results.length>0&&<div className="pdf-compression-total"><ArrowLeftRight size={14} aria-hidden="true"/>{t('pdf.compress.total',{count:String(results.filter(result=>result.outputPath).length),bytes:scale(saved)})}</div>}
    <p className="pdf-organizer-note">{t('pdf.compress.limits')} {t('pdf.compress.boundary')}</p>
    {comparison&&<ComparisonDialog comparison={comparison} onClose={closeComparison}/>}
  </div>
}
function ComparisonDialog({comparison,onClose}:{comparison:PdfCompressComparison;onClose:()=>void}) {
  const {t}=useI18n()
  const [page,setPage]=useState(1)
  const onReady=useCallback(()=>{},[])
  return <Dialog title={t('pdf.compress.compare')} open width={960} onClose={onClose}>
    <div className="pdf-comparison-controls">
      <button type="button" className="dialog-button" disabled={page<=1} onClick={()=>setPage(value=>value-1)}>‹</button>
      <label>{t('pdf.compress.page')} <input type="number" min={1} max={comparison.before.pageCount} value={page} onChange={event=>{const next=event.target.valueAsNumber;if(Number.isInteger(next)&&next>=1&&next<=comparison.before.pageCount)setPage(next)}}/> / {comparison.before.pageCount}</label>
      <button type="button" className="dialog-button" disabled={page>=comparison.before.pageCount} onClick={()=>setPage(value=>value+1)}>›</button>
    </div>
    <div className="pdf-comparison">
      {([['before',comparison.before],['after',comparison.after]] as const).map(([key,source])=><div className="pdf-comparison-pane" key={key}>
        <header><strong>{t(`pdf.compress.${key}`)}</strong><small>{scale(source.bytes.length)}</small></header>
        <Suspense fallback={<p role="status">{t('common.loading')}</p>}><Preview source={source} page={{page,rotation:0}} onReady={onReady}/></Suspense>
      </div>)}
    </div>
    <p className="pdf-organizer-note">{t('pdf.compress.review')}</p>
  </Dialog>
}
