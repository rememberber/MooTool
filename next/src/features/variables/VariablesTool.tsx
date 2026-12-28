import '@/shared/styles/privacy.css'
import { ClipboardCopy, Download, Eye, EyeOff, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Dialog } from '@/shared/components/Dialog'
import { useToolActivity } from '@/shared/components/ToolActivity'
import { formatEnvironmentRows } from './variablePrivacy'
import { ToolPageHeader, ToolTabs } from '@/shared/components/ToolPage'
import type { EnvironmentEntry, EnvironmentReadScope, EnvironmentScope, EnvironmentSnapshot } from '@/shared/contracts/system'
import { useToolActions } from '@/shared/hooks/useToolActions'
import { useDesktopDialog } from '@/shared/feedback/DesktopDialogProvider'
import { useI18n } from '@/shared/i18n/I18nProvider'

type VariableTab = 'environment' | 'runtime'
type DisplayScope = 'process' | EnvironmentScope

const emptySnapshot: EnvironmentSnapshot = { environment: [], runtime: [], user: [], system: [] }

export function VariablesTool() {
  const { t } = useI18n()
  const actions = useToolActions('variables')
  const desktopDialog = useDesktopDialog()
  const [tab, setTab] = useState<VariableTab>('environment')
  const [scope, setScope] = useState<DisplayScope>('process')
  const [targetScope, setTargetScope] = useState<EnvironmentScope>('user')
  const [snapshot, setSnapshot] = useState<EnvironmentSnapshot>(emptySnapshot)
  const [snapshotScope, setSnapshotScope] = useState<EnvironmentReadScope>()
  const readScope: EnvironmentReadScope = tab === 'runtime' ? 'runtime' : scope
  const currentScope = useRef(readScope)
  currentScope.current = readScope
  const requestVersion = useRef(0)
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const active = useToolActivity()
  const [revealed, setRevealed] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState<EnvironmentEntry | null | undefined>(undefined)
  const [keyValue, setKeyValue] = useState('')
  const [value, setValue] = useState('')
  const sourceEntries = snapshotScope !== readScope ? [] : tab === 'runtime'
    ? snapshot.runtime
    : scope === 'process' ? snapshot.environment : snapshot[scope]
  const entries = useMemo(
    () => sourceEntries.filter((entry) => !query || entry.key.toLowerCase().includes(query.toLowerCase())),
    [query, sourceEntries]
  )
  const canEdit = tab === 'environment'
  const canDelete = tab === 'environment' && scope !== 'process'

  useEffect(() => { setRevealed(null) }, [tab, scope, query, active])
  useEffect(() => {
    if (revealed === null) return
    const timeout = window.setTimeout(() => setRevealed(null), 30_000)
    const hide = () => setRevealed(null)
    window.addEventListener('blur', hide)
    return () => { window.clearTimeout(timeout); window.removeEventListener('blur', hide) }
  }, [revealed])

  async function refresh(): Promise<void> {
    const requested = currentScope.current
    const version = ++requestVersion.current
    setRevealed(null)
    setLoading(true)
    setSnapshot(emptySnapshot)
    setSnapshotScope(undefined)
    try {
      const result = await window.mootool.getEnvironmentSnapshot(requested)
      if (requestVersion.current === version && currentScope.current === requested) {
        setSnapshot(result)
        setSnapshotScope(requested)
      }
    } catch (error) {
      if (requestVersion.current === version && currentScope.current === requested) actions.reportError(error)
    } finally {
      if (requestVersion.current === version) setLoading(false)
    }
  }

  useEffect(() => { void refresh(); return () => { requestVersion.current += 1 } }, [readScope])

  async function exportValues(includeValues = false): Promise<void> {
    const exportScope = tab === 'runtime' ? 'runtime' : scope
    const selection = [...entries]
    if (includeValues && !await desktopDialog.confirm(t('privacy.variables.exportSensitiveConfirm', { count: String(selection.length) }), { confirmLabel: t('privacy.variables.exportSensitive'), danger: true })) return
    const content = formatEnvironmentRows(selection, includeValues)
    try {
      await window.mootool.saveTextFile({ kind: 'text', defaultName: `mootool-environment-${exportScope}${includeValues ? '' : '-redacted'}.txt`, content })
    } catch (error) {
      actions.reportError(error)
    }
  }

  async function copyEntry(entry: EnvironmentEntry): Promise<void> {
    if (!await desktopDialog.confirm(t('privacy.variables.copyConfirm', { key: entry.key }), { confirmLabel: t('common.action.copy') })) return
    await actions.copy(`${entry.key}=${entry.value}`)
  }

  async function openEditor(entry?: EnvironmentEntry): Promise<void> {
    if (entry && revealed !== entry.key && !await desktopDialog.confirm(t('privacy.variables.editConfirm', { key: entry.key }), { confirmLabel: t('variables.edit') })) return
    setRevealed(null)
    setEditing(entry ?? null)
    setKeyValue(entry?.key ?? '')
    setValue(entry?.value ?? '')
    setTargetScope(scope === 'process' ? 'user' : scope)
  }

  async function saveVariable(): Promise<void> {
    setSaving(true)
    try {
      await window.mootool.setEnvironmentVariable({ scope: targetScope, key: keyValue.trim(), value })
      setEditing(undefined)
      setValue('')
      await refresh()
      actions.toast.success(t('variables.saved'))
    } catch (error) {
      actions.reportError(error)
    } finally {
      setSaving(false)
    }
  }

  async function deleteVariable(entry: EnvironmentEntry): Promise<void> {
    if (scope === 'process' || !await desktopDialog.confirm(t('variables.confirmDelete', { key: entry.key }), { confirmLabel: t('common.action.delete'), danger: true })) return
    setSaving(true)
    try {
      await window.mootool.deleteEnvironmentVariable({ scope, key: entry.key })
      await refresh()
      actions.toast.success(t('variables.deleted'))
    } catch (error) {
      actions.reportError(error)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="tool-page p5-tool variables-tool-page">
      <ToolPageHeader title={t('variables.title')} />
      <div className="local-tool-shell variables-workspace">
        <header>
          <ToolTabs tabs={(['environment', 'runtime'] as VariableTab[]).map((id) => ({ id, label: t(`variables.tab.${id}` as 'variables.tab.environment') }))} active={tab} onChange={next => { setRevealed(null); setTab(next) }} windowDrag />
          {tab === 'environment' && (
            <label className="environment-scope">
              <span>{t('variables.scope')}</span>
              <select value={scope} onChange={(event) => { setRevealed(null); setScope(event.target.value as DisplayScope) }}>
                <option value="user">{t('variables.scope.user')}</option>
                <option value="system">{t('variables.scope.system')}</option>
                <option value="process">{t('variables.scope.process')}</option>
              </select>
            </label>
          )}
          <div className="compact-search"><Search size={13} /><input value={query} placeholder={t('privacy.variables.searchNames')} aria-label={t('privacy.variables.searchNames')} onChange={(event) => { setRevealed(null); setQuery(event.target.value) }} /></div>
          <div className="embedded-tool-actions">
            {tab === 'environment' && <button className="toolbar-button" type="button" disabled={saving} onClick={() => { void openEditor() }}><Plus size={14} />{t('variables.add')}</button>}
            <button className="toolbar-button" type="button" disabled={loading || saving} onClick={() => { void refresh() }}><RefreshCw size={14} className={loading ? 'spin' : undefined} />{t('common.refresh')}</button>
            <button className="toolbar-button" type="button" disabled={!entries.length} onClick={() => { void exportValues() }}><Download size={14} />{t('privacy.variables.exportRedacted')}</button>
            <button className="toolbar-button" type="button" disabled={!entries.length} onClick={() => { void exportValues(true) }}>{t('privacy.variables.exportSensitive')}</button>
          </div>
        </header>
        <EnvironmentTable
          entries={entries}
          canEdit={canEdit}
          canDelete={canDelete}
          revealed={active ? revealed : null}
          onReveal={(key) => setRevealed(current => current === key ? null : key)}
          onCopy={(entry) => { void copyEntry(entry) }}
          onEdit={(entry) => { void openEditor(entry) }}
          onDelete={(entry) => { void deleteVariable(entry) }}
        />
        <footer>
          <span>{t('variables.count', { count: String(entries.length), total: String(sourceEntries.length) })}</span>
          {tab === 'environment' && <span>{t(`variables.scopeHint.${scope}` as 'variables.scopeHint.user')}</span>}
          <span>{t('privacy.variables.maskHint')}</span>
        </footer>
      </div>
      <Dialog
        title={t(editing ? 'variables.editTitle' : 'variables.addTitle')}
        open={editing !== undefined}
        width={560}
        onClose={() => { setEditing(undefined); setValue('') }}
        footer={<>
          <button className="dialog-button" type="button" disabled={saving} onClick={() => { setEditing(undefined); setValue('') }}>{t('common.cancel')}</button>
          <button className="dialog-button dialog-button--primary" type="button" disabled={saving || !keyValue.trim()} onClick={() => { void saveVariable() }}>{t('common.save')}</button>
        </>}
      >
        <div className="environment-editor">
          <label className="dialog-field">
            <span>{t('variables.key')}</span>
            <input autoFocus readOnly={Boolean(editing)} value={keyValue} placeholder="JAVA_HOME" onChange={(event) => setKeyValue(event.target.value)} />
          </label>
          <label className="dialog-field">
            <span>{t('variables.value')}</span>
            <textarea value={value} onChange={(event) => setValue(event.target.value)} />
          </label>
          {scope === 'process' && (
            <label className="dialog-field">
              <span>{t('variables.targetScope')}</span>
              <select value={targetScope} onChange={(event) => setTargetScope(event.target.value as EnvironmentScope)}>
                <option value="user">{t('variables.scope.user')}</option>
                <option value="system">{t('variables.scope.system')}</option>
              </select>
            </label>
          )}
          <p>{t('variables.applyHint')}</p>
        </div>
      </Dialog>
    </section>
  )
}

function EnvironmentTable({ entries, canEdit, canDelete, revealed, onReveal, onCopy, onEdit, onDelete }: {
  entries: EnvironmentEntry[]
  canEdit: boolean
  canDelete: boolean
  revealed: string | null
  onReveal: (key: string) => void
  onCopy: (entry: EnvironmentEntry) => void
  onEdit: (entry: EnvironmentEntry) => void
  onDelete: (entry: EnvironmentEntry) => void
}) {
  const { t } = useI18n()
  return (
    <div className="environment-table-wrap">
      <table className="environment-table">
        <thead><tr><th>{t('variables.key')}</th><th>{t('variables.value')}</th><th /></tr></thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.key}>
              <td><code>{entry.key}</code></td>
              <td>{revealed === entry.key ? entry.value : '••••••••'}</td>
              <td>
                <div className="environment-row-actions">
                  <button className="icon-button" type="button" aria-label={t(revealed === entry.key ? 'privacy.variables.hide' : 'privacy.variables.reveal', { key: entry.key })} title={t(revealed === entry.key ? 'privacy.variables.hide' : 'privacy.variables.reveal', { key: entry.key })} onClick={() => onReveal(entry.key)}>{revealed === entry.key ? <EyeOff size={13} /> : <Eye size={13} />}</button>
                  <button className="icon-button" type="button" aria-label={t('common.action.copy')} onClick={() => onCopy(entry)}><ClipboardCopy size={13} /></button>
                  {canEdit && <button className="icon-button" type="button" aria-label={t('variables.edit')} onClick={() => onEdit(entry)}><Pencil size={13} /></button>}
                  {canDelete && <button className="icon-button" type="button" aria-label={t('common.action.delete')} onClick={() => onDelete(entry)}><Trash2 size={13} /></button>}
                </div>
              </td>
            </tr>
          ))}
          {!entries.length && <tr><td className="environment-empty" colSpan={3}>{t('variables.empty')}</td></tr>}
        </tbody>
      </table>
    </div>
  )
}
