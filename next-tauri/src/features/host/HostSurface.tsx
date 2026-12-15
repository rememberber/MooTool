import { Check, Copy, Download, Eye, FileInput, Globe2, Plus, RefreshCw, Save, Search, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  useLocalizedMessages,
  type LocalizedMessageKey,
  type MessageValues
} from '../../app/localizedMessages'
import { localDataApi } from '../../platform/api/localDataApi'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { hostApi } from '../../platform/api/hostApi'
import { userFilesApi } from '../../platform/api/userFilesApi'
import type { HostProfile } from '../../platform/contracts/localData'
import type { SystemHostsFile } from '../../platform/contracts/host'
import { EditorView } from '@codemirror/view'
import { CodeEditor } from '../../shared/CodeEditor'
import { WorkspacePanes } from '../../shared/WorkspacePanes'
import { useToast } from '../../shared/ToastProvider'
import { ToolDialog } from '../../shared/ToolDialog'
import {
  defaultFindReplaceOptions,
  findAllMatches,
  findNextMatch,
  findNextMatchWithWrap,
  replaceAllMatches,
  replaceCurrentMatch,
  type FindReplaceOptions
} from '../../shared/findReplace'
import { FindReplaceBar, useFindBar } from '../../shared/FindReplaceBar'
import { contentFingerprint } from '../../shared/fingerprint'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { useOperationHistory } from '../history/useOperationHistory'
import { useDesktopDialog } from '../../shared/DesktopDialogProvider'
import { hostMessages } from './hostMessages'
import './hostWorkspace.css'

const template = '# MooTool hosts profile\n127.0.0.1 localhost\n::1 localhost\n'
type HostMessageKey = LocalizedMessageKey<typeof hostMessages>

export function HostSurface({ active: toolActive = true }: { active?: boolean }) {
  const toast = useToast()
  const dialog = useDesktopDialog()
  const { t, locale } = useLocalizedMessages(hostMessages)
  const [profiles, setProfiles] = useState<HostProfile[]>([])
  const [profilesReady, setProfilesReady] = useState(false)
  const [profilesRevision, setProfilesRevision] = useState(0)
  const searchVersion = useRef(0)
  const initialLoad = useRef(true)
  const [activeProfile, setActiveProfile] = useState<HostProfile | null>(null)
  const [name, setName] = useState('')
  const [content, setContent] = useState('')
  const [draftSession, setDraftSession] = useState(0)
  const [pristineNew, setPristineNew] = useState(false)
  const [system, setSystem] = useState<SystemHostsFile>()
  const [systemOpen, setSystemOpen] = useState(false)
  const [systemError, setSystemError] = useState('')
  const [systemBusy, setSystemBusy] = useState(false)
  const [systemCopied, setSystemCopied] = useState(false)
  const systemRequest = useRef(0)
  const [dnsOpen, setDnsOpen] = useState(false)
  const [dnsHost, setDnsHost] = useState('localhost')
  const [addresses, setAddresses] = useState<string[]>()
  const [dnsError, setDnsError] = useState('')
  const dnsRequest = useRef(0)
  const [query, setQuery] = useState('')
  const [includeContent, setIncludeContent] = useState(true)
  const [contextMenu, setContextMenu] = useState<{ profile: HostProfile; left: number; top: number } | null>(null)
  const contextMenuRef = useRef<HTMLDivElement>(null)
  const findBar = useFindBar()
  const findVisible = findBar.visible
  const [find, setFind] = useState('')
  const [replace, setReplace] = useState('')
  const [findOptions, setFindOptions] = useState<FindReplaceOptions>(defaultFindReplaceOptions)
  const [replacedCount, setReplacedCount] = useState(0)
  const [applying, setApplying] = useState(false)
  const failedRevision = useRef<number | null>(null)
  const dismissSaveError = useRef<(() => void) | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const revisionRef = useRef(0)
  const editorView = useRef<EditorView | null>(null)
  const pendingSelection = useRef<{ start: number; end: number } | null>(null)
  const active = activeProfile
  const dirty = active ? active.name !== name || active.content !== content : Boolean(name || content)
  const findMatches = useMemo(() => findVisible ? findAllMatches(content, find, findOptions) : [], [content, find, findOptions, findVisible])
  const session = useMemo(() => ({
    digest: JSON.stringify({ activeId: active?.id ?? null, name, hash: contentFingerprint(content), profiles: profiles.length, systemOpen }),
    summary: t('session.summary', { count: profiles.length, state: t(dirty ? 'session.unsaved' : 'session.saved') })
  }), [active, content, dirty, name, profiles.length, systemOpen, t])
  const { reportError } = useToolSessionReport('host', session.digest, session.summary, profilesReady)
  const recordOperation = useOperationHistory('host')

  useEffect(() => { void refreshSystem() }, [])

  useEffect(() => {
    const request = ++searchVersion.current
    let disposed = false
    const timer = window.setTimeout(() => {
      void localDataApi.listHostProfiles(query, includeContent).then((loaded) => {
        if (disposed || request !== searchVersion.current) return
        setProfiles(loaded)
        if (initialLoad.current && revisionRef.current === 0 && loaded[0]) {
          setActiveProfile(loaded[0])
          applyDraft(loaded[0].name, loaded[0].content, false)
        }
        initialLoad.current = false
        setProfilesReady(true)
      }).catch((cause: unknown) => {
        if (disposed || request !== searchVersion.current) return
        setProfilesReady(true)
        fail(cause)
      })
    }, 100)
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [includeContent, profilesRevision, query])

  useEffect(() => {
    const pending = pendingSelection.current
    const view = editorView.current
    if (!pending || !view || view.state.doc.toString() !== content) return
    pendingSelection.current = null
    view.dispatch({ selection: { anchor: pending.start, head: pending.end }, scrollIntoView: true })
  }, [content])

  useEffect(() => {
    if (!toolActive) return
    const handleFindShortcut = (event: KeyboardEvent) => {
      if (event.isComposing || systemOpen || dnsOpen || event.defaultPrevented || document.querySelector('[role="dialog"], [role="menu"]')) return
      if (event.key === 'Escape' && findVisible) {
        event.preventDefault()
        closeFind()
        return
      }
      if (event.shiftKey || event.altKey || !(event.metaKey || event.ctrlKey)) return
      if (event.key.toLowerCase() !== 'f' && event.key.toLowerCase() !== 'r') return
      event.preventDefault()
      openFind()
    }
    window.addEventListener('keydown', handleFindShortcut)
    return () => window.removeEventListener('keydown', handleFindShortcut)
  }, [content, dnsOpen, findVisible, systemOpen, toolActive])

  useEffect(() => {
    if (!contextMenu) return
    if (!toolActive) {
      setContextMenu(null)
      return
    }
    const focusFrame = window.requestAnimationFrame(() => contextMenuRef.current?.querySelector('button')?.focus())
    const close = () => setContextMenu(null)
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', closeOnEscape)
    window.addEventListener('blur', close)
    return () => {
      window.cancelAnimationFrame(focusFrame)
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('blur', close)
    }
  }, [contextMenu, toolActive])

  useEffect(() => {
    if (pristineNew && !active) setName(t('profile.new'))
  }, [active, locale, pristineNew, t])

  useEffect(() => {
    if (active?.id == null || !dirty || !name.trim() || busy || failedRevision.current === revisionRef.current) return
    const timer = window.setTimeout(() => {
      void persistCurrent(false)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [active, busy, content, dirty, name])

  function refreshProfiles(): void {
    searchVersion.current += 1
    setProfilesRevision((revision) => revision + 1)
  }

  async function refreshSystem(): Promise<void> {
    const request = ++systemRequest.current
    setSystemBusy(true)
    setSystemCopied(false)
    setSystemError('')
    try {
      const next = await hostApi.readSystem()
      if (request === systemRequest.current) setSystem(next)
    } catch (cause) {
      if (request === systemRequest.current) setSystemError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (request === systemRequest.current) setSystemBusy(false)
    }
  }

  async function select(profile: HostProfile): Promise<boolean> {
    if (profile.id === active?.id) return true
    if (active && dirty && !await persistCurrent(false)) return false
    setActiveProfile(profile); applyDraft(profile.name, profile.content, false)
    return true
  }

  async function openProfileMenu(profile: HostProfile, left: number, top: number): Promise<void> {
    if (profile.id !== active?.id && !await select(profile)) return
    setContextMenu({ profile, left, top })
  }

  async function create(): Promise<void> {
    if (active && dirty && !await persistCurrent(false)) return
    setActiveProfile(null); applyDraft(t('profile.new'), template, true)
  }

  async function save(): Promise<void> {
    if (name.trim()) {
      await persistCurrent(true)
      return
    }
    await promptForName(t('profile.namePrompt'), t('profile.new'), true)
  }

  async function promptForName(title: string, defaultName: string, announce: boolean): Promise<void> {
    if (busy) return
    setBusy(true)
    try {
      await dialog.prompt(t('editor.name'), defaultName, {
        title, confirmLabel: t('action.save'),
        async submit(value) {
          const nextName = value.trim()
          if (!announce && nextName === name) return
          await writeProfile(nextName, announce)
        }
      })
    } finally { setBusy(false) }
  }

  async function writeProfile(nextName: string, announce: boolean): Promise<boolean> {
    const revision = revisionRef.current
    const saved = await localDataApi.saveHostProfile({ id: active?.id, name: nextName, content })
    dismissSaveError.current?.()
    failedRevision.current = null
    setActiveProfile(saved)
    // A quick switch back can happen before the debounced list refresh.
    setProfiles(items => [saved, ...items.filter(item => item.id !== saved.id)])
    refreshProfiles()
    const unchanged = revisionRef.current === revision
    if (unchanged) {
      setName(saved.name)
      setContent(saved.content)
    }
    if (announce) {
      succeed(unchanged ? 'notice.saved' : 'notice.savedPending')
      recordOperation(t('operation.save'), saved.name, 'success')
    }
    return unchanged
  }

  async function persistCurrent(announce: boolean): Promise<boolean> {
    const nextName = name.trim() || active?.name
    if (busy || !nextName) return false
    const revision = revisionRef.current
    setBusy(true)
    try {
      return await writeProfile(nextName, announce)
    } catch (cause) {
      // Releasing busy must not reschedule the same failed autosave indefinitely.
      failedRevision.current = revision
      dismissSaveError.current?.()
      dismissSaveError.current = fail(cause)
      return false
    } finally { setBusy(false) }
  }

  async function remove(profile: HostProfile | null | undefined = active): Promise<void> {
    if (!profile || busy) return
    setBusy(true)
    try {
      if (!await dialog.confirm(t('confirm.delete', { name: profile.name }), { dangerous: true, confirmLabel: t('action.delete') })) return
      await localDataApi.deleteHostProfile(profile.id)
      const next = profiles.filter((item) => item.id !== profile.id)
      setProfiles(next)
      if (active?.id === profile.id) {
        if (next[0]) {
          setActiveProfile(next[0]); applyDraft(next[0].name, next[0].content, false)
        } else {
          setActiveProfile(null); applyDraft('', '', false)
        }
      }
      refreshProfiles()
      succeed('notice.deleted')
    } catch (cause) { fail(cause) } finally { setBusy(false) }
  }

  async function applySystem(): Promise<void> {
    if (!system || !content.trim() || busy || applying) return
    if (!await dialog.confirm(t('confirm.apply', { path: system.path }))) return
    setApplying(true)
    try {
      const updated = await hostApi.writeSystem(content, system.content, active?.id ?? null)
      setSystem(updated)
      succeed('notice.systemWritten')
      recordOperation(t('operation.writeSystem'), updated.path, 'success')
    } catch (cause) {
      fail(cause)
      recordOperation(t('operation.writeSystem'), cause instanceof Error ? cause.message : String(cause), 'error')
    } finally { setApplying(false) }
  }

  async function resolve(): Promise<void> {
    const host = dnsHost.trim()
    if (!host) return
    const request = ++dnsRequest.current
    setAddresses(undefined)
    setDnsError('')
    try {
      const result = await hostApi.resolve(host)
      if (request === dnsRequest.current) setAddresses(result)
    } catch (cause) {
      if (request === dnsRequest.current) setDnsError(cause instanceof Error ? cause.message : String(cause))
    }
  }

  async function importFile(): Promise<void> {
    if (active && dirty && !await persistCurrent(false)) return
    try {
      const file = await userFilesApi.pickText()
      if (!file) return
      setActiveProfile(null)
      applyDraft(file.name.replace(/\.[^.]+$/, '') || t('profile.imported'), file.content, false)
      succeed('notice.imported', { file: file.name })
    } catch (cause) { fail(cause) }
  }

  async function exportFile(profile?: HostProfile): Promise<void> {
    const useCurrent = !profile || profile.id === active?.id
    const exportName = useCurrent ? name : profile.name
    const exportContent = useCurrent ? content : profile.content
    try {
      const target = await userFilesApi.exportText(`${safeFileName(exportName || 'hosts')}.txt`, exportContent)
      if (target) succeed('notice.exported', { path: target })
    } catch (cause) { fail(cause) }
  }

  function editorSelection(): { start: number; end: number } | null {
    const main = editorView.current?.state.selection.main
    return main ? { start: main.from, end: main.to } : null
  }

  function openFind(): void {
    const selected = editorSelection()
    if (selected && selected.end > selected.start) setFind(content.slice(selected.start, selected.end))
    findBar.open()
    setReplacedCount(0)
  }

  function closeFind(): void {
    findBar.close()
    setReplacedCount(0)
    editorView.current?.focus()
  }

  async function copySystem(): Promise<void> {
    if (!system) return
    try {
      await clipboardApi.writeText(system.content)
      setSystemCopied(true)
    } catch (cause) { setSystemError(cause instanceof Error ? cause.message : String(cause)) }
  }

  function findAround(forward: boolean): void {
    if (!find) return
    const current = editorSelection()
    const fromIndex = forward ? (current?.end ?? 0) : (current?.start ?? 0)
    const result = findNextMatchWithWrap(content, find, findOptions, fromIndex, forward)
    if (!result) return findBar.notify('noMatches')
    pendingSelection.current = { start: result.match.start, end: result.match.end }
    const view = editorView.current
    if (view && view.state.doc.toString() === content) {
      pendingSelection.current = null
      view.dispatch({ selection: { anchor: result.match.start, head: result.match.end }, scrollIntoView: true })
    }
    if (result.wrapped) findBar.notify(forward ? 'wrappedStart' : 'wrappedEnd')
  }

  function replaceText(all: boolean): void {
    if (!find) return
    if (all) {
      const result = replaceAllMatches(content, find, replace, findOptions)
      if (!result.count) return findBar.notify('noMatches')
      updateContent(result.content)
      setReplacedCount(result.count)
      return
    }
    const result = replaceCurrentMatch(content, find, replace, findOptions, editorSelection())
    if (!result.replaced) return findBar.notify('noMatches')
    pendingSelection.current = { start: result.nextFrom, end: result.nextFrom }
    updateContent(result.content)
    setReplacedCount((count) => count + 1)
    const query = find
    const options = findOptions
    window.requestAnimationFrame(() => {
      const match = findNextMatch(result.content, query, options, result.nextFrom, true)
      if (!match) return
      pendingSelection.current = { start: match.start, end: match.end }
      const view = editorView.current
      if (view && view.state.doc.toString() === result.content) {
        pendingSelection.current = null
        view.dispatch({ selection: { anchor: match.start, head: match.end }, scrollIntoView: true })
      }
    })
  }

  function succeed(key: HostMessageKey, values?: MessageValues) {
    toast({ tone: 'success', message: t(key, values) })
  }
  function fail(cause: unknown) {
    return toast({ tone: 'error', message: cause instanceof Error ? cause.message : String(cause) })
  }
  function applyDraft(nextName: string, nextContent: string, pristine: boolean) {
    revisionRef.current += 1
    pendingSelection.current = null
    dismissSaveError.current?.()
    setDraftSession((session) => session + 1)
    setName(nextName)
    setContent(nextContent)
    setPristineNew(pristine)
  }
  function updateName(nextName: string) { revisionRef.current += 1; setName(nextName); setPristineNew(false) }
  function updateContent(nextContent: string) { revisionRef.current += 1; setContent(nextContent); setPristineNew(false) }

  return (
    <main className="host-workbench">
      <h1 className="visually-hidden">{t('title')}</h1>
      <WorkspacePanes className="host-layout"
        layout={{ id: 'host-workspace', sizes: [220, 780], minimums: [170, 360] }}
        left={<aside className="host-profiles">
          <header data-tauri-drag-region>
            <label className="host-profile-search">
              <Search size={13} />
              <input value={query} aria-label={t('search.placeholder')} placeholder={t('search.short')} onChange={(event) => {
                searchVersion.current += 1
                setQuery(event.target.value)
              }} />
            </label>
            <button className="icon-button" type="button" aria-label={t('action.newProfile')}
              disabled={busy} onClick={() => void create()}><Plus size={14} /></button>
            <label className="host-search-content">
              <input type="checkbox" checked={includeContent} onChange={(event) => {
                searchVersion.current += 1
                setIncludeContent(event.target.checked)
              }} />{t('search.content')}
            </label>
          </header>
          <div className="host-profile-list">
            {profilesReady && !profiles.length && <p>{t('profile.empty')}</p>}
            {profiles.map((profile) => (
              <button className={profile.id === active?.id ? 'host-profile host-profile--active' : 'host-profile'}
                type="button" key={profile.id} aria-pressed={profile.id === active?.id} disabled={busy}
                onClick={() => void select(profile)} onContextMenu={(event) => {
                  event.preventDefault()
                  if (!busy) void openProfileMenu(profile, Math.max(4, Math.min(event.clientX, window.innerWidth - 176)),
                    Math.max(4, Math.min(event.clientY, window.innerHeight - 126)))
                }}>
                <strong>{profile.name}</strong>
                <span>{profile.modifiedTime}</span>
              </button>
            ))}
          </div>
          <footer>
            <button className="icon-button host-dns-button" type="button" aria-label={t('dns.placeholder')} title={t('dns.placeholder')} onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true })
              setDnsOpen(true)
            }}><Globe2 size={14} /></button>
            <button className="icon-button" type="button" aria-label={t('action.import')} title={t('action.import')}
              disabled={busy} onClick={() => void importFile()}><FileInput size={14} /></button>
            <button className="icon-button" type="button" aria-label={t('action.export')} title={t('action.export')}
              disabled={!content} onClick={() => void exportFile()}><Download size={14} /></button>
            <button className="icon-button icon-button--danger" type="button" aria-label={t('action.delete')} title={t('action.delete')}
              disabled={!active || busy} onClick={() => void remove()}><Trash2 size={14} /></button>
          </footer>
        </aside>}
        editor={<section className="host-editor">
          <header className="host-editor-toolbar" data-tauri-drag-region>
            <input className="host-name" aria-label={t('editor.name')} placeholder={t('editor.name')} value={name} onChange={(event) => updateName(event.target.value)} />
            <span className="host-editor-toolbar__drag" data-tauri-drag-region aria-hidden="true" />
            <button className="toolbar-button" type="button" onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true })
              setSystemOpen(true)
              void refreshSystem()
            }}><Eye size={14} />{t('action.viewSystem')}</button>
            <button className="toolbar-button" type="button" aria-pressed={findVisible} onClick={findVisible ? closeFind : openFind}>
              <Search size={14} />{t('action.findReplace')}
            </button>
            <button className="toolbar-button" type="button" disabled={!dirty || busy} onClick={() => void save()}>
              <Save size={14} />{t('action.save')}
            </button>
            <button className="primary-button" type="button" disabled={!system || !content.trim() || busy || applying} onClick={() => void applySystem()}>
              <Check size={14} />{t(applying ? 'action.applying' : 'action.applySystem')}
            </button>
          </header>
          {findVisible && (
            <FindReplaceBar className="host-find-replace" focusRequest={findBar.focusRequest}
              findText={find} options={findOptions} matchCount={findMatches.length}
              onFindTextChange={(value) => { setReplacedCount(0); setFind(value) }}
              onOptionsChange={(options) => { setReplacedCount(0); setFindOptions(options) }}
              onFind={findAround} onClose={closeFind}
              replace={{ text: replace, count: replacedCount, onChange: setReplace, onReplace: replaceText }} />
          )}
          <CodeEditor key={draftSession} ariaLabel={t('editor.profile')} value={content} onChange={updateContent}
            onReady={(view) => { editorView.current = view }} className="host-code-editor text-code-editor" placeholder={t('editor.placeholder')}
            searchQuery={findVisible ? find : ''} searchOptions={findOptions} />
        </section>}
      />
      {reportError && <p className="tool-surface-report-error" role="alert">{t('report.error', { error: reportError })}</p>}
      {systemOpen && <ToolDialog title={t('system.title')} closeLabel={t('action.close')} width={820} onClose={() => setSystemOpen(false)}
        footer={<>
          <button className="secondary-button" type="button" disabled={systemBusy} onClick={() => void refreshSystem()}>
            <RefreshCw size={14} />{t('action.refresh')}
          </button>
          <button className="secondary-button" type="button" disabled={!system || systemBusy} onClick={() => void copySystem()}>
            <Copy size={14} />{t(systemCopied ? 'action.copied' : 'action.copy')}
          </button>
          <button className="secondary-button" type="button" onClick={() => setSystemOpen(false)}>{t('action.close')}</button>
        </>}>
        <div className="host-system-meta">
          {system && <><code>{system.path}</code><span>{t(system.writable ? 'footer.writable' : 'footer.mayRequireAdmin')}</span></>}
        </div>
        {systemBusy && <p role="status">{t('system.loading')}</p>}
        {systemError && <p className="host-notice--error" role="alert">{systemError}</p>}
        {system && <textarea className="host-system-content" readOnly aria-label={t('system.title')} value={system.content} />}
      </ToolDialog>}
      {dnsOpen && <ToolDialog title={t('dns.placeholder')} closeLabel={t('action.close')} width={460} onClose={() => {
        dnsRequest.current += 1
        setDnsOpen(false)
      }}>
        <form className="host-dns-form" onSubmit={(event) => {
          event.preventDefault()
          void resolve()
        }}>
          <input data-dialog-initial-focus aria-label={t('dns.placeholder')} value={dnsHost} onChange={(event) => {
            dnsRequest.current += 1
            setDnsHost(event.target.value)
            setAddresses(undefined)
            setDnsError('')
          }} />
          <button className="primary-button" type="submit" disabled={!dnsHost.trim()}>{t('action.resolve')}</button>
        </form>
        {addresses && <p role="status">{addresses.length ? t('notice.resolved', { count: addresses.length }) : t('notice.noAddress')}</p>}
        {Boolean(addresses?.length) && <ul className="host-dns-addresses">{addresses?.map((address) => <li key={address}><code>{address}</code></li>)}</ul>}
        {dnsError && <p role="alert" className="host-notice--error">{dnsError}</p>}
      </ToolDialog>}
      {toolActive && contextMenu && createPortal(
        <div ref={contextMenuRef} className="host-profile-menu" role="menu" aria-label={t('menu.label')} style={{ left: contextMenu.left, top: contextMenu.top }} onPointerDown={(event) => event.stopPropagation()}>
          <button type="button" role="menuitem" onClick={() => { setContextMenu(null); void promptForName(t('action.rename'), name, false) }}>{t('action.rename')}</button>
          <button type="button" role="menuitem" onClick={() => { const profile = contextMenu.profile; setContextMenu(null); void exportFile(profile) }}>{t('action.export')}</button>
          <button type="button" role="menuitem" onClick={() => { const profile = contextMenu.profile; setContextMenu(null); void remove(profile) }}>{t('action.delete')}</button>
        </div>,
        document.body
      )}
    </main>
  )
}

function safeFileName(value: string): string {
  return value.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^\.+/, '').slice(0, 120) || 'hosts'
}
