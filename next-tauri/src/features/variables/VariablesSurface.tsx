import { ClipboardCopy, Download, Eye, EyeOff, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { useDesktopDialog } from '../../shared/DesktopDialogProvider'
import { useToast } from '../../shared/ToastProvider'
import { userFilesApi } from '../../platform/api/userFilesApi'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { ToolDialog } from '../../shared/ToolDialog'
import { errorMessage } from '../../shared/errors'
import { formatEnvironment, type EnvironmentEntry, type EnvironmentSnapshot } from './environmentFile'
import { readEnvironmentSnapshot, updateEnvironmentVariable, type PersistentScope } from './environmentApi'
import { variablesMessages } from './variablesMessages'
import './variablesWorkspace.css'

type VariableTab = 'environment' | 'runtime'
type DisplayScope = 'process' | PersistentScope

const emptySnapshot: EnvironmentSnapshot = { user: [], system: [], environment: [], runtime: [] }
const tabs = ['environment', 'runtime'] as const

export function VariablesSurface({ active = true }: { active?: boolean }) {
  const { t } = useLocalizedMessages(variablesMessages)
  const toast = useToast()
  const dialog = useDesktopDialog()
  const [revealed, setRevealed] = useState<string | null>(null)
  const id = useId()
  const [tab, setTab] = useState<VariableTab>('environment')
  const [scope, setScope] = useState<DisplayScope>('process')
  const [targetScope, setTargetScope] = useState<PersistentScope>('user')
  const [snapshot, setSnapshot] = useState<EnvironmentSnapshot>(emptySnapshot)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const refreshRevision = useRef(0)
  const [saving, setSaving] = useState(false)
  const writePending = useRef(false)
  const addButton = useRef<HTMLButtonElement>(null)
  const dialogOpener = useRef<HTMLElement>(null)
  const [editing, setEditing] = useState<EnvironmentEntry | null | undefined>(undefined)
  const [deleting, setDeleting] = useState<{ scope: PersistentScope; key: string }>()
  const [keyValue, setKeyValue] = useState('')
  const [value, setValue] = useState('')
  const [editError, setEditError] = useState('')
  const sourceEntries = tab === 'runtime' ? snapshot.runtime
    : scope === 'process' ? snapshot.environment : snapshot[scope]
  const entries = useMemo(() => {
    const needle = query.toLowerCase()
    return needle ? sourceEntries.filter((entry) => entry.key.toLowerCase().includes(needle)) : sourceEntries
  }, [query, sourceEntries])
  const canEdit = tab === 'environment'
  const session = useMemo(() => ({
    digest: JSON.stringify({ tab, scope, count: sourceEntries.length, query: query.length }),
    summary: t('count.line', { count: entries.length, total: sourceEntries.length })
  }), [entries.length, query.length, scope, sourceEntries.length, t, tab])
  const { reportError } = useToolSessionReport('variables', session.digest, session.summary, !loading)

  useEffect(() => {
    void refresh()
    return () => { refreshRevision.current += 1 }
  }, [])

  useEffect(() => { setRevealed(null) }, [active, tab, scope, query])
  useEffect(() => {
    if (revealed === null) return
    const hide = () => setRevealed(null)
    const timeout = window.setTimeout(hide, 30_000)
    window.addEventListener('blur', hide)
    return () => { window.clearTimeout(timeout); window.removeEventListener('blur', hide) }
  }, [revealed])

  async function refresh(): Promise<boolean> {
    setRevealed(null)
    const revision = ++refreshRevision.current
    setLoading(true)
    try {
      const next = await readEnvironmentSnapshot()
      if (revision !== refreshRevision.current) return false
      setSnapshot(next)
      return true
    } catch (cause) {
      if (revision === refreshRevision.current) {
        toast({ tone: 'error', message: t('error.processing', { message: errorMessage(cause) }) })
      }
      return false
    } finally {
      if (revision === refreshRevision.current) setLoading(false)
    }
  }

  async function openEditor(entry?: EnvironmentEntry): Promise<void> {
    if (loading || writePending.current) return
    if (entry && revealed !== entry.key && !await dialog.confirm(t('confirm.editValue', { key: entry.key }), { confirmLabel: t('action.edit') })) return
    setRevealed(null)
    dialogOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setEditError('')
    setEditing(entry ?? null)
    setKeyValue(entry?.key ?? '')
    setValue(entry?.value ?? '')
    setTargetScope(scope === 'process' ? 'user' : scope)
  }

  async function changeVariable(destination: PersistentScope, key: string, newValue?: string): Promise<void> {
    if (writePending.current) return
    writePending.current = true
    const opener = dialogOpener.current
    let restoreFocus = newValue === undefined
    setSaving(true)
    try {
      await updateEnvironmentVariable(destination, key, newValue)
      setEditing(undefined)
      restoreFocus = true
      if (await refresh()) {
        toast({ tone: 'success', message: t(newValue === undefined ? 'notice.removed' : 'notice.saved') })
      }
    } catch (cause) {
      if (newValue === undefined) toast({ tone: 'error', message: t('error.processing', { message: errorMessage(cause) }) })
      else setEditError(errorMessage(cause))
    } finally {
      writePending.current = false
      setSaving(false)
      if (restoreFocus) window.requestAnimationFrame(() => {
        if (document.activeElement !== document.body) return
        const target = opener?.isConnected ? opener : addButton.current
        target?.focus({ preventScroll: true })
      })
    }
  }

  async function exportValues(includeValues = false): Promise<void> {
    const selected = [...entries]
    const exportScope = tab === 'runtime' ? 'runtime' : scope
    if (includeValues && !await dialog.confirm(t('confirm.exportValues', { count: selected.length }), { dangerous: true, confirmLabel: t('action.exportRaw') })) return
    try {
      await userFilesApi.exportText(`mootool-environment-${exportScope}${includeValues ? '' : '-redacted'}.txt`, formatEnvironment(selected, includeValues))
    } catch (cause) {
      toast({ tone: 'error', message: t('error.processing', { message: errorMessage(cause) }) })
    }
  }

  async function copy(entry: EnvironmentEntry): Promise<void> {
    if (!await dialog.confirm(t('confirm.copyValue', { key: entry.key }), { dangerous: true, confirmLabel: t('action.copy') })) return
    try {
      await clipboardApi.writeText(`${entry.key}=${entry.value}`)
      toast({ tone: 'success', message: t('notice.copied') })
    } catch {
      toast({ tone: 'error', message: t('error.clipboard') })
    }
  }

  return (
    <main className="variables-workbench" aria-label={t('title')}>
      <h1 className="visually-hidden">{t('title')}</h1>
      <div className="variables-workspace">
        <header className="variables-header" data-tauri-drag-region>
          <div className="variables-tablist" data-tauri-drag-region role="tablist" aria-label={t('title')} onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            const next = event.key === 'Home' ? 'environment' : event.key === 'End' ? 'runtime' : tab === 'environment' ? 'runtime' : 'environment'
            setRevealed(null); setTab(next)
            event.currentTarget.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus()
          }}>
            {tabs.map((name) => (
              <button key={name} type="button" role="tab" data-tab={name} id={`${id}-${name}`}
                aria-selected={tab === name} aria-controls={`${id}-panel`} tabIndex={tab === name ? 0 : -1}
                onClick={() => { setRevealed(null); setTab(name) }}>{t(`tab.${name}`)}</button>
            ))}
            <span className="variables-drag-zone" data-tauri-drag-region aria-hidden="true" />
          </div>
          {tab === 'environment' && (
            <label className="variables-scope"><span>{t('scope.label')}</span>
              <select value={scope} onChange={(event) => { setRevealed(null); setScope(event.target.value as DisplayScope) }}>
                <option value="user">{t('scope.user')}</option>
                <option value="system">{t('scope.system')}</option>
                <option value="process">{t('scope.current')}</option>
              </select>
            </label>
          )}
          <label className="variables-search compound-field"><Search size={13} /><input aria-label={t('search.placeholder')} value={query}
            placeholder={t('search.placeholder')} onChange={(event) => { setRevealed(null); setQuery(event.target.value) }} /></label>
          <div className="variables-header-actions">
            {canEdit && <button ref={addButton} className="variables-toolbar-button" type="button" disabled={loading || saving} onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true })
              openEditor()
            }}><Plus size={14} />{t('action.add')}</button>}
            <button className="variables-toolbar-button" type="button" disabled={loading || saving} onClick={() => void refresh()}><RefreshCw size={14} className={loading ? 'spin' : undefined} />{t('action.refresh')}</button>
            <button className="variables-toolbar-button" type="button" disabled={loading || saving || !entries.length} onClick={() => void exportValues()}><Download size={14} />{t('action.export')}</button>
            <button className="variables-toolbar-button" type="button" disabled={loading || saving || !entries.length} onClick={() => void exportValues(true)}>{t('action.exportRaw')}</button>
          </div>
        </header>
        <div className="variables-table-wrap" id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${tab}`} aria-busy={loading}>
          <table className="variables-data-table">
            <thead><tr><th scope="col">{t('field.key')}</th><th scope="col">{t('field.value')}</th><th scope="col"><span className="visually-hidden">{t('column.action')}</span></th></tr></thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.key} onDoubleClick={(event) => {
                  if (!canEdit || (event.target instanceof Element && event.target.closest('button'))) return
                  event.currentTarget.querySelector<HTMLButtonElement>('[data-variable-edit]')?.focus({ preventScroll: true })
                  openEditor(entry)
                }}>
                  <td><code>{entry.key}</code></td>
                  <td>{active && revealed === entry.key ? entry.value : '••••••••'}</td>
                  <td><div className="variables-row-actions">
                    <button type="button" aria-label={t(revealed === entry.key ? 'action.hideRow' : 'action.revealRow', { key: entry.key })} onClick={() => setRevealed(current => current === entry.key ? null : entry.key)}>{revealed === entry.key ? <EyeOff size={13} /> : <Eye size={13} />}</button>
                    <button type="button" aria-label={t('action.copy')} onClick={() => void copy(entry)}><ClipboardCopy size={13} /></button>
                    {canEdit && <button type="button" aria-label={t('action.edit')} data-variable-edit disabled={loading || saving} onClick={(event) => {
                      event.currentTarget.focus({ preventScroll: true })
                      openEditor(entry)
                    }}><Pencil size={13} /></button>}
                    {canEdit && scope !== 'process' && <button type="button" aria-label={t('action.delete')} disabled={loading || saving} onClick={(event) => {
                      event.currentTarget.focus({ preventScroll: true })
                      dialogOpener.current = event.currentTarget
                      setDeleting({ scope, key: entry.key })
                    }}><Trash2 size={13} /></button>}
                  </div></td>
                </tr>
              ))}
              {!entries.length && <tr><td className="variables-empty" colSpan={3}>{t('empty.none')}</td></tr>}
            </tbody>
          </table>
        </div>
        <footer className="variables-footer">
          <span>{t('count.line', { count: entries.length, total: sourceEntries.length })}</span>
          <span>{t('maskHint')}</span>
          {tab === 'environment' && <span>{t(`scopeHint.${scope}`)}</span>}
        </footer>
      </div>
      {active && editing !== undefined && (
        <ToolDialog width={560} title={t(editing ? 'editor.editTitle' : 'editor.addTitle')} closeLabel={t('action.close')}
          onClose={() => { if (!writePending.current) setEditing(undefined) }} footer={<>
            <button type="button" className="tool-dialog-command" disabled={saving} onClick={() => setEditing(undefined)}>{t('action.cancel')}</button>
            <button type="submit" form={`${id}-edit`} className="tool-dialog-command tool-dialog-command--primary" disabled={saving || !keyValue.trim()}>{t('action.save')}</button>
          </>}>
          <form id={`${id}-edit`} className="variables-edit-form" onSubmit={(event) => {
            event.preventDefault()
            if (keyValue.trim()) void changeVariable(scope === 'process' ? targetScope : scope, keyValue.trim(), value)
          }}>
            <label><span>{t('field.key')}</span><input data-dialog-initial-focus={!editing || undefined} readOnly={Boolean(editing)} value={keyValue} placeholder="JAVA_HOME" onChange={(event) => setKeyValue(event.target.value)} /></label>
            <label><span>{t('field.value')}</span><textarea data-dialog-initial-focus={Boolean(editing) || undefined} value={value} onChange={(event) => setValue(event.target.value)} /></label>
            {scope === 'process' && (
              <label><span>{t('targetScope')}</span>
                <select value={targetScope} onChange={(event) => setTargetScope(event.target.value as PersistentScope)}>
                  <option value="user">{t('scope.user')}</option>
                  <option value="system">{t('scope.system')}</option>
                </select>
              </label>
            )}
            <p className="variables-edit-hint">{t('applyHint')}</p>
            {editError && <p className="variables-edit-error" role="alert">{editError}</p>}
          </form>
        </ToolDialog>
      )}
      {active && deleting && (
        <ToolDialog width={420} title={t('action.delete')} closeLabel={t('action.close')} onClose={() => setDeleting(undefined)} footer={<>
          <button type="button" className="tool-dialog-command" data-dialog-initial-focus onClick={() => setDeleting(undefined)}>{t('action.cancel')}</button>
          <button type="button" className="tool-dialog-command tool-dialog-command--danger" onClick={() => {
            setDeleting(undefined)
            void changeVariable(deleting.scope, deleting.key)
          }}>{t('action.delete')}</button>
        </>}><p className="variables-delete-message">{t('confirm.remove', { key: deleting.key })}</p></ToolDialog>
      )}
      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
    </main>
  )
}
