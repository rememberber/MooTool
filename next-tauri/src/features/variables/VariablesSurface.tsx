import { ClipboardCopy, Download, Pencil, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { diagnosticsApi } from '../../platform/api/diagnosticsApi'
import { userFilesApi } from '../../platform/api/userFilesApi'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { ToolDialog } from '../../shared/ToolDialog'
import { errorMessage } from '../../shared/errors'
import { formatEnvironment, parseEnvironmentContent, updateEnvironmentContent, type EnvironmentEntry } from './environmentFile'
import { variablesMessages } from './variablesMessages'
import './variablesWorkspace.css'

type VariableTab = 'environment' | 'runtime'
type DisplayScope = 'process' | 'user' | 'system'
type PersistentScope = 'user' | 'system'

const previewKey = (scope: PersistentScope) => `mootool-next-tauri:environment-${scope}`
const tabs = ['environment', 'runtime'] as const

export function VariablesSurface({ active = true }: { active?: boolean }) {
  const { t } = useLocalizedMessages(variablesMessages)
  const id = useId()
  const [tab, setTab] = useState<VariableTab>('environment')
  const [scope, setScope] = useState<DisplayScope>('process')
  const [targetScope, setTargetScope] = useState<PersistentScope>('user')
  const [inheritedEntries, setInheritedEntries] = useState<EnvironmentEntry[]>([])
  const [modifiedKeys, setModifiedKeys] = useState<ReadonlySet<string>>(() => new Set())
  const [userContent, setUserContent] = useState('')
  const [systemContent, setSystemContent] = useState('')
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
  const [notice, setNotice] = useState<{ text: string; failed?: boolean }>()
  const [editError, setEditError] = useState('')
  const [runtimeInfo, setRuntimeInfo] = useState<RuntimeProcessInfo>()
  const runtimeEntries = useMemo(() => runtimeProperties(runtimeInfo), [runtimeInfo])
  const userEntries = useMemo(() => parseEnvironmentContent(userContent), [userContent])
  const systemEntries = useMemo(() => parseEnvironmentContent(systemContent), [systemContent])
  const processEntries = useMemo(() => {
    const effective = new Map([...systemEntries, ...userEntries].map((entry) => [entry.key, entry]))
    const entries = inheritedEntries.filter((entry) => !modifiedKeys.has(entry.key))
    for (const key of modifiedKeys) {
      const entry = effective.get(key)
      if (entry) entries.push(entry)
    }
    return entries.sort((left, right) => left.key.localeCompare(right.key))
  }, [inheritedEntries, modifiedKeys, systemEntries, userEntries])
  const sourceEntries = tab === 'runtime'
    ? runtimeEntries
    : scope === 'process' ? processEntries : scope === 'user' ? userEntries : systemEntries
  const entries = useMemo(() => {
    const needle = query.toLowerCase()
    return needle ? sourceEntries.filter((entry) => `${entry.key}\n${entry.value}`.toLowerCase().includes(needle)) : sourceEntries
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

  useEffect(() => {
    if (!notice || notice.failed) return
    const timeout = window.setTimeout(() => setNotice(undefined), 2600)
    return () => window.clearTimeout(timeout)
  }, [notice])

  async function refresh(): Promise<void> {
    const revision = ++refreshRevision.current
    setLoading(true)
    setNotice(undefined)
    try {
      const [processVariables, userFile, systemFile, processInfo] = await Promise.all([
        diagnosticsApi.environment(true),
        readPersistent('user'),
        readPersistent('system'),
        readRuntimeProcess()
      ])
      if (revision !== refreshRevision.current) return
      setRuntimeInfo(processInfo)
      setInheritedEntries(processVariables.map((item) => ({ key: item.name, value: item.value })))
      setUserContent(userFile)
      setSystemContent(systemFile)
    } catch (cause) {
      if (revision !== refreshRevision.current) return
      setNotice({ text: errorMessage(cause), failed: true })
    } finally {
      if (revision === refreshRevision.current) setLoading(false)
    }
  }

  function openEditor(entry?: EnvironmentEntry): void {
    if (loading || writePending.current) return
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
      const current = await readPersistent(destination)
      const next = updateEnvironmentContent(current, key, newValue, shellExport(destination))
      await writePersistent(destination, next)
      if (destination === 'user') setUserContent(next)
      else setSystemContent(next)
      setEditing(undefined)
      restoreFocus = true
      setModifiedKeys((keys) => new Set(keys).add(key))
      setNotice({ text: t(newValue === undefined ? 'notice.removed' : 'notice.saved') })
    } catch (cause) {
      if (newValue === undefined) setNotice({ text: errorMessage(cause), failed: true })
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

  async function exportValues(): Promise<void> {
    const content = formatEnvironment({
      user: userEntries,
      system: systemEntries,
      environment: processEntries,
      runtime: runtimeEntries
    })
    try {
      const path = await userFilesApi.exportText('mootool-environment.txt', content)
      if (path) setNotice({ text: t('notice.exported', { path }) })
    } catch (cause) {
      setNotice({ text: errorMessage(cause), failed: true })
    }
  }

  async function copy(entry: EnvironmentEntry): Promise<void> {
    try {
      await clipboardApi.writeText(`${entry.key}=${entry.value}`)
      setNotice({ text: t('notice.copied', { name: entry.key }) })
    } catch {
      setNotice({ text: t('error.clipboard'), failed: true })
    }
  }

  return (
    <main className="variables-workspace">
      <h1 className="visually-hidden">{t('title')}</h1>
      <header className="variables-header" data-tauri-drag-region>
        <div className="variables-tablist" data-tauri-drag-region role="tablist" aria-label={t('title')} onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const next = event.key === 'Home' ? 'environment' : event.key === 'End' ? 'runtime' : tab === 'environment' ? 'runtime' : 'environment'
          setTab(next)
          event.currentTarget.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus()
        }}>
          {tabs.map((name) => (
            <button key={name} type="button" role="tab" data-tab={name} id={`${id}-${name}`}
              aria-selected={tab === name} aria-controls={`${id}-panel`} tabIndex={tab === name ? 0 : -1}
              onClick={() => setTab(name)}>{t(`tab.${name}`)}</button>
          ))}
          <span className="variables-drag-zone" data-tauri-drag-region aria-hidden="true" />
        </div>
        {tab === 'environment' && (
          <label className="variables-scope"><span>{t('scope.label')}</span>
            <select value={scope} onChange={(event) => setScope(event.target.value as DisplayScope)}>
              <option value="user">{t('scope.user')}</option>
              <option value="system">{t('scope.system')}</option>
              <option value="process">{t('scope.current')}</option>
            </select>
          </label>
        )}
        <label className="variables-search"><Search size={13} /><input aria-label={t('search.placeholder')} value={query}
          placeholder={t('search.placeholder')} onChange={(event) => setQuery(event.target.value)} /></label>
        <div className="variables-header-actions">
          {canEdit && <button ref={addButton} className="variables-toolbar-button" type="button" disabled={loading || saving} onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true })
            openEditor()
          }}><Plus size={14} />{t('action.add')}</button>}
          <button className="variables-toolbar-button" type="button" disabled={loading || saving} onClick={() => void refresh()}><RefreshCw size={14} className={loading ? 'spin' : undefined} />{t('action.refresh')}</button>
          <button className="variables-toolbar-button" type="button" onClick={() => void exportValues()}><Download size={14} />{t('action.export')}</button>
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
                <td title={entry.value}>{entry.value}</td>
                <td><div className="variables-row-actions">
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
        {tab === 'environment' && <span>{t(`scopeHint.${scope}`)}</span>}
      </footer>
      {active && notice && editing === undefined && !deleting && (
        <div className="variables-notice" data-failed={Boolean(notice.failed)}>
          <span role={notice.failed ? 'alert' : 'status'}>{notice.text}</span>
          <button type="button" className="tool-dialog-icon" aria-label={t('action.close')} onClick={() => setNotice(undefined)}><X size={14} /></button>
        </div>
      )}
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

interface RuntimeProcessInfo {
  platform: string
  arch: string
  execPath: string
  cwd: string
}

function runtimeProperties(info: RuntimeProcessInfo = browserRuntimeProcess()): EnvironmentEntry[] {
  const locale = Intl.DateTimeFormat().resolvedOptions()
  return [
    ['process.version', ''],
    ['process.versions.electron', ''],
    ['process.versions.chrome', ''],
    ['process.versions.node', ''],
    ['process.execPath', info.execPath],
    ['process.platform', info.platform],
    ['process.arch', info.arch],
    ['process.cwd', info.cwd],
    ['process.locale', locale.locale],
    ['process.timeZone', locale.timeZone ?? '']
  ].map(([key, value]) => ({ key, value })).sort((left, right) => left.key.localeCompare(right.key))
}

function browserRuntimeProcess(): RuntimeProcessInfo {
  const agent = navigator.userAgent
  const platform = /Win/.test(navigator.platform) ? 'win32' : /Linux/.test(navigator.platform) ? 'linux' : /Mac/.test(navigator.platform) ? 'darwin' : navigator.platform
  const arch = /arm64|aarch64/i.test(agent) ? 'arm64' : /x64|x86_64|Win64|WOW64/i.test(agent) ? 'x64' : /i686|ia32/i.test(agent) ? 'ia32' : ''
  return { platform, arch, execPath: '', cwd: '' }
}

async function readRuntimeProcess(): Promise<RuntimeProcessInfo> {
  if (window.__TAURI_INTERNALS__) return invoke<RuntimeProcessInfo>('read_runtime_process')
  return browserRuntimeProcess()
}

function shellExport(scope: PersistentScope): boolean {
  return scope === 'user' || /Mac|iPhone|iPad/.test(navigator.platform + navigator.userAgent)
}

async function readPersistent(scope: PersistentScope): Promise<string> {
  if (window.__TAURI_INTERNALS__) return invoke<string>('read_persistent_environment', { scope })
  return localStorage.getItem(previewKey(scope)) ?? ''
}

async function writePersistent(scope: PersistentScope, content: string): Promise<void> {
  if (window.__TAURI_INTERNALS__) {
    await invoke('write_persistent_environment', { scope, content })
    return
  }
  localStorage.setItem(previewKey(scope), content)
}
