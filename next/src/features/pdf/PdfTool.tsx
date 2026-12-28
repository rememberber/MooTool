import { CircleHelp, FilePlus2, Merge, Play, Split, Trash2, Save, FileDown } from 'lucide-react'
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { Dialog } from '@/shared/components/Dialog'
import { ToolPageHeader, ToolTabs } from '@/shared/components/ToolPage'
import { isPdfCancellation, normalizePdfCompressSettings, pdfCompressLimits } from '@/shared/contracts/pdf'
import type { PdfFileInfo, PdfSplitRule, PdfProgress, PdfOrganizeDocument, PdfOrganizePage, PdfCompressComparison, PdfCompressItem, PdfCompressSettings } from '@/shared/contracts/pdf'
import { useToolActions } from '@/shared/hooks/useToolActions'
import { useDesktopDialog } from '@/shared/feedback/DesktopDialogProvider'
import { useI18n } from '@/shared/i18n/I18nProvider'

import { PdfCompressPanel, type PdfCompressRow, initialPdfCompressSettings } from './PdfCompressPanel'
import { PdfOrganizePanel } from './PdfOrganizePanel'
import { initialPagePlan, changedPlan } from './pdfOrganizePlan'
import './pdfOrganize.css'

type PdfTab = 'split' | 'merge' | 'organize' | 'compress'
type TaskStatus = 'ready' | 'running' | 'done' | 'error' | 'cancelled'
type SplitRow = PdfFileInfo & { selected: boolean; pageRange: string; rule: PdfSplitRule; customRule: string; status: TaskStatus }
type MergeRow = PdfFileInfo & { selected: boolean; pages: string; status: TaskStatus }

export function PdfTool() {
  const { t } = useI18n()
  const actions = useToolActions('pdf')
  const desktopDialog = useDesktopDialog()
  const [tab, setTab] = useState<PdfTab>('split')
  const [splitRows, setSplitRows] = useState<SplitRow[]>([])
  const [mergeRows, setMergeRows] = useState<MergeRow[]>([])
  const [organizeSource, setOrganizeSource] = useState<PdfOrganizeDocument | null>(null)
  const [organizePlan, setOrganizePlan] = useState<PdfOrganizePage[]>([])
  const [organizeSelected, setOrganizeSelected] = useState(1)
  const [previewReady, setPreviewReady] = useState<string | null>(null)
  const [compressRows, setCompressRows] = useState<PdfCompressRow[]>([])
  const [compressSettings, setCompressSettings] = useState<PdfCompressSettings>(initialPdfCompressSettings)
  const [compressResults, setCompressResults] = useState<PdfCompressItem[]>([])
  const [comparison, setComparison] = useState<PdfCompressComparison|null>(null)
  const [busy, setBusy] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [lastOutputs, setLastOutputs] = useState<string[]>([])
  const [progress, setProgress] = useState<PdfProgress | null>(null)
  const activeJob = useRef<string | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [summary, setSummary] = useState<{ kind: 'done' | 'cancelled' | 'error'; text: string } | null>(null)
  useEffect(() => {
    const unsubscribe = window.mootool.onPdfProgress(value => {
      if (value.jobId === activeJob.current) setProgress(value)
    })
    return () => { unsubscribe(); if (activeJob.current) void window.mootool.cancelPdfJob(activeJob.current) }
  }, [])

  function startJob(): string {
    const id = crypto.randomUUID()
    activeJob.current = id
    setCancelling(false)
    setSummary(null)
    setProgress(null)
    setBusy(true)
    return id
  }

  function finishJob(): void { activeJob.current = null; setBusy(false); setCancelling(false); setProgress(null) }

  async function cancelJob(): Promise<void> {
    const id = activeJob.current
    if (!id) return
    setCancelling(true)
    try {
      const accepted = await window.mootool.cancelPdfJob(id)
      if (activeJob.current === id && !accepted) setCancelling(false)
    } catch (error) { if (activeJob.current === id) { setCancelling(false); actions.reportError(error) } }
  }

  async function addSplitFiles(): Promise<void> {
    const id = startJob()
    try {
      const files = await window.mootool.choosePdfFiles(id)
      setSplitRows((current) => appendUnique(current, files.map((file) => ({ ...file, selected: true, pageRange: `1-${file.pageCount}`, rule: 'odd' as const, customRule: '', status: 'ready' as const }))))
    } catch (error) {
      if (isPdfCancellation(error)) setSummary({ kind: 'cancelled', text: t('pdf.status.cancelled') })
      else { setSummary({ kind: 'error', text: t('pdf.status.error') }); actions.reportError(error) }
    }
    finally { finishJob() }
  }

  async function addMergeFiles(): Promise<void> {
    const id = startJob()
    try {
      const files = await window.mootool.choosePdfFiles(id)
      setMergeRows((current) => appendUnique(current, files.map((file) => ({ ...file, selected: true, pages: `1-${file.pageCount}`, status: 'ready' as const }))))
    } catch (error) {
      if (isPdfCancellation(error)) setSummary({ kind: 'cancelled', text: t('pdf.status.cancelled') })
      else { setSummary({ kind: 'error', text: t('pdf.status.error') }); actions.reportError(error) }
    }
    finally { finishJob() }
  }

  async function splitFiles(): Promise<void> {
    const selected = splitRows.filter((row) => row.selected)
    if (selected.length === 0) { actions.toast.error(t('pdf.selectTask')); return }
    if (!await desktopDialog.confirm(t('pdf.confirmSplit'))) return
    const id = startJob()
    setLastOutputs([])
    setSplitRows((rows) => rows.map((row) => row.selected ? { ...row, status: 'running' } : row))
    try {
      const result = await window.mootool.splitPdfFiles(selected.map((row) => ({ path: row.path, pageRange: row.pageRange, rule: row.rule, customRule: row.customRule })), id)
      setLastOutputs(result.outputs)
      setSplitRows((rows) => rows.map((row) => row.selected ? { ...row, status: 'done' } : row))
      setSummary({ kind: 'done', text: t('pdf.splitComplete', { count: String(result.pageCount) }) })
      actions.toast.success(t('pdf.splitComplete', { count: String(result.pageCount) }))
    } catch (error) {
      setSplitRows((rows) => rows.map((row) => row.selected ? { ...row, status: isPdfCancellation(error) ? 'cancelled' : 'error' } : row))
      setSummary({ kind: isPdfCancellation(error) ? 'cancelled' : 'error', text: t(isPdfCancellation(error) ? 'pdf.status.cancelled' : 'pdf.status.error') })
      if (!isPdfCancellation(error)) actions.reportError(error)
    } finally { finishJob() }
  }

  async function mergeFiles(): Promise<void> {
    const selected = mergeRows.filter((row) => row.selected)
    if (selected.length < 2) { actions.toast.error(t('pdf.selectTwo')); return }
    const id = startJob()
    setLastOutputs([])
    setMergeRows((rows) => rows.map((row) => row.selected ? { ...row, status: 'running' } : row))
    try {
      const result = await window.mootool.mergePdfFiles(selected.map((row) => ({ path: row.path, pages: row.pages })), id)
      if (!result) { setMergeRows(rows => rows.map(row => row.status === 'running' ? { ...row, status: 'cancelled' } : row)); setSummary({ kind: 'cancelled', text: t('pdf.status.cancelled') }); return }
      setLastOutputs(result.outputs)
      setMergeRows((rows) => rows.map((row) => row.selected ? { ...row, status: 'done' } : row))
      setSummary({ kind: 'done', text: t('pdf.mergeComplete', { count: String(result.pageCount) }) })
      actions.toast.success(t('pdf.mergeComplete', { count: String(result.pageCount) }))
    } catch (error) {
      setMergeRows((rows) => rows.map((row) => row.selected ? { ...row, status: isPdfCancellation(error) ? 'cancelled' : 'error' } : row))
      setSummary({ kind: isPdfCancellation(error) ? 'cancelled' : 'error', text: t(isPdfCancellation(error) ? 'pdf.status.cancelled' : 'pdf.status.error') })
      if (!isPdfCancellation(error)) actions.reportError(error)
    } finally { finishJob() }
  }

  const currentPage = organizePlan.find(item => item.page === organizeSelected)
  const organizePreviewReady = !!organizeSource && !!currentPage
    && previewReady === `${organizeSource.token}:${currentPage.page}:${currentPage.rotation}`

  async function openOrganizer(): Promise<void> {
    if (activeJob.current) return
    if (organizeSource && changedPlan(organizePlan, organizeSource.pageCount)
      && !await desktopDialog.confirm(t('pdf.organize.confirmReplace'))) return
    if (activeJob.current) return
    const id = startJob()
    try {
      const document = await window.mootool.openPdfOrganizer(id)
      if (!document) return
      setPreviewReady(null)
      setOrganizeSource(document)
      setOrganizePlan(initialPagePlan(document.pageCount))
      setOrganizeSelected(1)
      setLastOutputs([])
    } catch (error) {
      setSummary({ kind: isPdfCancellation(error) ? 'cancelled' : 'error', text: t(isPdfCancellation(error) ? 'pdf.status.cancelled' : 'pdf.status.error') })
      if (!isPdfCancellation(error)) actions.reportError(error)
    } finally { finishJob() }
  }

  async function saveOrganizer(): Promise<void> {
    if (!organizeSource || !organizePreviewReady || activeJob.current) return
    if (!await desktopDialog.confirm(t('pdf.organize.confirmSave', { count: String(organizePlan.length) }))) return
    if (activeJob.current) return
    const id = startJob()
    setLastOutputs([])
    try {
      const result = await window.mootool.savePdfOrganizer({ token: organizeSource.token, pages: organizePlan }, id)
      if (!result) { setSummary({ kind: 'cancelled', text: t('pdf.status.cancelled') }); return }
      setLastOutputs(result.outputs)
      const text = t('pdf.organize.complete', { count: String(result.pageCount) })
      setSummary({ kind: 'done', text })
      actions.toast.success(text)
    } catch (error) {
      setSummary({ kind: isPdfCancellation(error) ? 'cancelled' : 'error', text: t(isPdfCancellation(error) ? 'pdf.status.cancelled' : 'pdf.status.error') })
      if (!isPdfCancellation(error)) actions.reportError(error)
    } finally { finishJob() }
  }

  async function addCompressFiles(): Promise<void> {
    if (activeJob.current) return
    const id=startJob()
    try {
      const chosen=await window.mootool.choosePdfCompressionFiles(id)
      const existing=new Set(compressRows.map(row=>row.token))
      const additions=chosen.filter(row=>!existing.has(row.token))
      const slots=pdfCompressLimits.maxFiles-compressRows.length
      for(const row of additions.slice(slots)) await window.mootool.forgetPdfCompressionFile(row.token)
      setCompressRows(current=>[...current,...additions.slice(0,slots).map(row=>({...row,selected:!row.issue}))])
      if(additions.length>slots) setSummary({kind:'error',text:t('pdf.compress.limits')})
    } catch(error) {
      setSummary({kind:isPdfCancellation(error)?'cancelled':'error',text:t(isPdfCancellation(error)?'pdf.status.cancelled':'pdf.status.error')})
      if(!isPdfCancellation(error)) actions.reportError(error)
    } finally {finishJob()}
  }
  function currentCompressSettings(): PdfCompressSettings {
    // Hidden controls must not prevent using a different valid mode.
    return normalizePdfCompressSettings({
      ...initialPdfCompressSettings, mode:compressSettings.mode,
      ...(compressSettings.mode==='target'?{targetMB:compressSettings.targetMB}:compressSettings.mode==='custom'
        ?{dpi:compressSettings.dpi,quality:compressSettings.quality}:{})
    })
  }
  let compressInvalid=false
  try {currentCompressSettings()} catch {compressInvalid=true}
  async function compressFiles(): Promise<void> {
    if(activeJob.current||compressInvalid) return
    const tokens=compressRows.filter(row=>row.selected&&!row.issue).map(row=>row.token)
    if(!tokens.length) return
    const id=startJob()
    setComparison(null)
    try {
      const result=await window.mootool.compressPdfFiles({tokens,settings:currentCompressSettings()},id)
      if(!result) {setSummary({kind:'cancelled',text:t('pdf.status.cancelled')});return}
      setCompressResults(result.items);setLastOutputs(result.outputs)
      const failed=result.items.filter(row=>row.status==='error').length
      setSummary({kind:failed===result.items.length?'error':'done',text:t('pdf.compress.complete',{count:String(result.outputs.length),failed:String(failed)})})
    } catch(error) {
      setSummary({kind:isPdfCancellation(error)?'cancelled':'error',text:t(isPdfCancellation(error)?'pdf.status.cancelled':'pdf.status.error')})
      if(!isPdfCancellation(error)) actions.reportError(error)
    } finally {finishJob()}
  }
  async function removeCompressFile(token:string) {
    if(activeJob.current) return
    try {
      await window.mootool.forgetPdfCompressionFile(token)
      setCompressRows(current=>current.filter(row=>row.token!==token))
      setCompressResults(current=>current.filter(row=>row.token!==token))
    } catch(error) {actions.reportError(error)}
  }
  async function previewComparison(token:string): Promise<void> {
    if(activeJob.current) return
    const id=startJob()
    try { setComparison(await window.mootool.previewPdfCompression(token,id)) }
    catch(error) {if(!isPdfCancellation(error)) actions.reportError(error)}
    finally {finishJob()}
  }
  const onChoose = () => { void (tab === 'split' ? addSplitFiles() : tab === 'merge' ? addMergeFiles() : tab === 'compress' ? addCompressFiles() : openOrganizer()) }
  const canRun = tab === 'split' ? splitRows.some(row => row.selected)
    : tab === 'merge' ? mergeRows.filter(row => row.selected).length >= 2 : tab === 'compress' ? !compressInvalid && compressRows.some(row=>row.selected&&!row.issue) : organizePreviewReady

  return (
    <section className="tool-page p4-tool">
      <ToolPageHeader title={t('pdf.title')} />
      <div className="local-tool-shell pdf-workspace">
        <ToolTabs tabs={[{ id: 'split', label: t('pdf.tab.split') }, { id: 'merge', label: t('pdf.tab.merge') }, { id: 'organize', label: t('pdf.tab.organize') },{ id:'compress',label:t('pdf.tab.compress') }]} active={tab} onChange={next => { if (!busy) { setPreviewReady(null); setComparison(null); setTab(next) } }} windowDrag actions={<button className="toolbar-button toolbar-button--icon" type="button" aria-label={t('common.help')} onClick={() => setHelpOpen(true)}><CircleHelp size={15} /></button>} />
        <div className="p4-toolbar">
          <span className="p4-toolbar__spacer" />
          <button className="dialog-button" type="button" disabled={busy || (tab === 'split' ? splitRows.length >= 20 : tab === 'merge' ? mergeRows.length >= 20 : tab === 'compress' ? compressRows.length >= pdfCompressLimits.maxFiles : false)} onClick={onChoose}>
            <FilePlus2 size={14} />{tab === 'split' ? t('pdf.addTask') : tab === 'merge' || tab === 'compress' ? t('pdf.addFile') : t('pdf.organize.open')}
          </button>
          <button className="primary-command" type="button" disabled={busy || !canRun} onClick={() => { void (tab === 'split' ? splitFiles() : tab === 'merge' ? mergeFiles() : tab === 'compress' ? compressFiles() : saveOrganizer()) }}>
            {tab === 'split' ? <Split size={14} /> : tab === 'merge' ? <Merge size={14} /> : tab === 'compress' ? <FileDown size={14}/> : <Save size={14} />}
            {busy ? t('common.processing') : tab === 'split' ? t('pdf.startSplit') : tab === 'merge' ? t('pdf.startMerge') : tab === 'compress' ? t('pdf.compress.start') : t('pdf.organize.save')}
          </button>
        </div>
        {busy && <div className="pdf-output-strip" role="status">
          <span>{progress ? t(`pdf.phase.${progress.phase}`) : t('common.processing')}</span>
          {tab==='compress'&&progress?.name&&<span className="pdf-compression-progress-name" title={progress.name}>{progress.name.split(/[\\/]/).at(-1)}</span>}
          {progress && <><progress value={progress.completed} max={Math.max(1, progress.total)} /><span>{progress.completed}/{progress.total}</span></>}
          <button type="button" className="dialog-button" disabled={cancelling || progress?.phase === 'saving'} onClick={() => { void cancelJob() }}>{t(cancelling ? 'pdf.cancelling' : 'common.cancel')}</button>
        </div>}
        {tab === 'split' ? <SplitTable busy={busy} rows={splitRows} setRows={setSplitRows} t={t} onChoose={onChoose} />
          : tab === 'merge' ? <MergeTable busy={busy} rows={mergeRows} setRows={setMergeRows} t={t} onChoose={onChoose} />
          : tab === 'compress' ? <PdfCompressPanel rows={compressRows} results={compressResults} settings={compressSettings}
            onSettings={setCompressSettings} onChoose={onChoose} onSelected={(token,selected)=>setCompressRows(current=>current.map(row=>row.token===token?{...row,selected}:row))}
            onRemove={token=>{void removeCompressFile(token)}} onCompare={token=>{void previewComparison(token)}} busy={busy} comparison={comparison}
            closeComparison={()=>setComparison(null)} error={compressInvalid}/>
          : <PdfOrganizePanel source={organizeSource} plan={organizePlan} selected={organizeSelected} setPlan={setOrganizePlan} setSelected={setOrganizeSelected}
            onPreviewReady={setPreviewReady} onOpen={onChoose} busy={busy} />}
        {summary && <p className={`pdf-operation-summary pdf-status--${summary.kind}`} role={summary.kind === 'error' ? 'alert' : 'status'}>{summary.text}</p>}
        <div className="pdf-output-strip pdf-output-strip--results"><span>{t('pdf.output')}</span>{lastOutputs.length === 0 ? <em>—</em> : lastOutputs.map(output => <div className="pdf-output-item" key={output}>
          <code title={output}>{output}</code>
          <div className="pdf-output-item__actions">
            <button className="dialog-button" type="button" aria-label={`${t('pdf.openOutput')} ${output}`} onClick={() => { void window.mootool.actOnPdfOutput(output, 'open').catch(actions.reportError) }}>{t('pdf.openOutput')}</button>
            <button className="dialog-button" type="button" aria-label={`${t('pdf.revealOutput')} ${output}`} onClick={() => { void window.mootool.actOnPdfOutput(output, 'reveal').catch(actions.reportError) }}>{t('pdf.revealOutput')}</button>
            <button className="dialog-button" type="button" aria-label={`${t('pdf.copyOutput')} ${output}`} onClick={() => { void actions.copy(output) }}>{t('pdf.copyOutput')}</button>
          </div>
        </div>)}</div>
      </div>
      <Dialog title={tab === 'split' ? t('pdf.helpSplitTitle') : tab === 'merge' ? t('pdf.helpMergeTitle') : tab === 'compress' ? t('pdf.tab.compress') : t('pdf.organize.help')} open={helpOpen} width={620} onClose={() => setHelpOpen(false)}><div className="pdf-help">{(tab === 'split' ? ['pdf.help.split1', 'pdf.help.split2', 'pdf.help.split3', 'pdf.help.split4'] : tab === 'merge' ? ['pdf.help.merge1', 'pdf.help.merge2', 'pdf.help.merge3'] : tab === 'compress' ? ['pdf.compress.note','pdf.compress.limits','pdf.compress.boundary','pdf.compress.detail.target','pdf.compress.review'] : ['pdf.organize.note', 'pdf.organize.limits']).map((key) => <p key={key}>{t(key as 'pdf.help.split1')}</p>)}</div></Dialog>
    </section>
  )
}

type Translate = ReturnType<typeof useI18n>['t']

function SplitTable({ rows, setRows, t, busy, onChoose }: { rows: SplitRow[]; setRows: Dispatch<SetStateAction<SplitRow[]>>; t: Translate; busy: boolean; onChoose: () => void }) {
  return <div className="pdf-table-wrap" inert={busy}><table className="pdf-table"><thead><tr><th>#</th><th>{t('pdf.fileName')}</th><th>{t('pdf.pageRange')}</th><th>{t('pdf.rule')}</th><th>{t('pdf.customRule')}</th><th>{t('pdf.progress')}</th><th /></tr></thead><tbody>{rows.length === 0 ? <tr><td className="pdf-empty" colSpan={7}><div className="pdf-empty-action"><p>{t('pdf.empty')}</p><button className="dialog-button" type="button" disabled={busy} onClick={onChoose}><FilePlus2 size={14} />{t('pdf.chooseEmpty')}</button></div></td></tr> : rows.map((row) => <tr key={row.path}><td><input type="checkbox" aria-label={`${t('pdf.select')} ${row.name}`} checked={row.selected} onChange={(event) => updateRow(setRows, row.path, { selected: event.target.checked })} /></td><td><strong>{row.name}</strong><small>{row.pageCount} {t('pdf.pages')} · {formatBytes(row.size)}</small></td><td><input aria-label={`${row.name} ${t('pdf.pageRange')}`} value={row.pageRange} onChange={(event) => updateRow(setRows, row.path, { pageRange: event.target.value })} /></td><td><select aria-label={`${row.name} ${t('pdf.rule')}`} value={row.rule} onChange={(event) => updateRow(setRows, row.path, { rule: event.target.value as PdfSplitRule })}><option value="odd">{t('pdf.rule.odd')}</option><option value="even">{t('pdf.rule.even')}</option><option value="custom">{t('pdf.rule.custom')}</option></select></td><td><input aria-label={`${row.name} ${t('pdf.customRule')}`} disabled={row.rule !== 'custom'} value={row.customRule} placeholder="1-5;8;10" onChange={(event) => updateRow(setRows, row.path, { customRule: event.target.value })} /></td><td><Status value={row.status} t={t} /></td><td><button className="icon-button" type="button" aria-label={t('common.action.delete')} onClick={() => setRows((current) => current.filter((item) => item.path !== row.path))}><Trash2 size={14} /></button></td></tr>)}</tbody></table></div>
}

function MergeTable({ rows, setRows, t, busy, onChoose }: { rows: MergeRow[]; setRows: Dispatch<SetStateAction<MergeRow[]>>; t: Translate; busy: boolean; onChoose: () => void }) {
  return <div className="pdf-table-wrap" inert={busy}><table className="pdf-table"><thead><tr><th>#</th><th>{t('pdf.fileName')}</th><th>{t('pdf.mergeRange')}</th><th>{t('pdf.progress')}</th><th /></tr></thead><tbody>{rows.length === 0 ? <tr><td className="pdf-empty" colSpan={5}><div className="pdf-empty-action"><p>{t('pdf.empty')}</p><button className="dialog-button" type="button" disabled={busy} onClick={onChoose}><FilePlus2 size={14} />{t('pdf.chooseEmpty')}</button></div></td></tr> : rows.map((row) => <tr key={row.path}><td><input type="checkbox" aria-label={`${t('pdf.select')} ${row.name}`} checked={row.selected} onChange={(event) => updateRow(setRows, row.path, { selected: event.target.checked })} /></td><td><strong>{row.name}</strong><small>{row.pageCount} {t('pdf.pages')} · {formatBytes(row.size)}</small></td><td><input aria-label={`${row.name} ${t('pdf.mergeRange')}`} value={row.pages} onChange={(event) => updateRow(setRows, row.path, { pages: event.target.value })} /></td><td><Status value={row.status} t={t} /></td><td><button className="icon-button" type="button" aria-label={t('common.action.delete')} onClick={() => setRows((current) => current.filter((item) => item.path !== row.path))}><Trash2 size={14} /></button></td></tr>)}</tbody></table></div>
}

function Status({ value, t }: { value: TaskStatus; t: Translate }) {
  return <span className={`pdf-status pdf-status--${value}`}>{value === 'running' && <Play size={12} />}{t(`pdf.status.${value}` as 'pdf.status.ready')}</span>
}

function updateRow<Row extends { path: string }>(setter: Dispatch<SetStateAction<Row[]>>, path: string, patch: Partial<Row>): void {
  setter((rows) => rows.map((row) => row.path === path ? { ...row, ...patch } : row))
}

function appendUnique<Row extends { path: string }>(current: Row[], additions: Row[]): Row[] {
  const existing = new Set(current.map((row) => row.path))
  return [...current, ...additions.filter((row) => !existing.has(row.path))].slice(0, 20)
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
