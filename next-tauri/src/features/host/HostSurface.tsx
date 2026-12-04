import { Copy, Download, Eye, FileInput, Globe2, Plus, RefreshCw, Save, Search, ServerCog, Trash2, X } from 'lucide-react'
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
import { ResizableColumns } from '../../shared/ResizableColumns'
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
import { contentFingerprint } from '../../shared/fingerprint'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { useOperationHistory } from '../history/useOperationHistory'
import { useDesktopDialog } from '../../shared/DesktopDialogProvider'
import { hostMessages } from './hostMessages'
import './hostWorkspace.css'

const template = '# MooTool Next Tauri hosts profile\n127.0.0.1 localhost\n::1 localhost\n'
type HostMessageKey = LocalizedMessageKey<typeof hostMessages>
type Notice = { key: HostMessageKey; values?: MessageValues } | { raw: string }

export function HostSurface() {
  const dialog = useDesktopDialog()
  const { t, locale } = useLocalizedMessages(hostMessages)
  const [profiles, setProfiles] = useState<HostProfile[]>([])
  const [profilesReady, setProfilesReady] = useState(false)
  const [profilesRevision, setProfilesRevision] = useState(0)
  const searchVersion = useRef(0)
  const initialLoad = useRef(true)
  const [activeProfile, setActiveProfile] = useState<HostProfile | null>(null)
  const [name, setName] = useState(() => t('profile.new'))
  const [content, setContent] = useState(template)
  const [pristineNew, setPristineNew] = useState(true)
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
  const [findVisible, setFindVisible] = useState(false)
  const findInput = useRef<HTMLInputElement>(null)
  const [find, setFind] = useState('')
  const [replace, setReplace] = useState('')
  const [findOptions, setFindOptions] = useState<FindReplaceOptions>(defaultFindReplaceOptions)
  const [replacedCount, setReplacedCount] = useState(0)
  const [notice, setNotice] = useState<Notice>()
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const revisionRef = useRef(0)
  const editorView = useRef<EditorView | null>(null)
  const pendingSelection = useRef<{ start: number; end: number } | null>(null)
  const active = activeProfile
  const dirty = !active || active.name !== name || active.content !== content
  const findMatches = useMemo(() => findVisible ? findAllMatches(content, find, findOptions) : [], [content, find, findOptions, findVisible])
  const noticeText = notice ? ('raw' in notice ? notice.raw : t(notice.key, notice.values)) : ''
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
    view.focus()
  }, [content])

  useEffect(() => {
    const handleFindShortcut = (event: KeyboardEvent) => {
      if (systemOpen || dnsOpen || event.defaultPrevented || document.querySelector('[role="dialog"], [role="menu"]')) return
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
  }, [content, dnsOpen, findVisible, systemOpen])

  useEffect(() => {
    if (!contextMenu) return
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
  }, [contextMenu])

  useEffect(() => {
    if (pristineNew && !active) setName(t('profile.new'))
  }, [active, locale, pristineNew, t])

  useEffect(() => {
    if (active?.id == null || !dirty || !name.trim() || busy) return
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
    await persistCurrent(true)
  }

  async function persistCurrent(announce: boolean): Promise<boolean> {
    if (busy) return false
    if (!name.trim()) {
      failMessage('notice.nameRequired')
      return false
    }
    setBusy(true)
    try {
      const revision = revisionRef.current
      const snapshot = { name, content }
      const saved = await localDataApi.saveHostProfile({ id: active?.id, name: snapshot.name.trim(), content: snapshot.content })
      setActiveProfile(saved)
      refreshProfiles()
      const unchanged = revisionRef.current === revision
      if (unchanged) {
        setName(saved.name)
        setContent(saved.content)
      }
      if (announce) {
        succeed(unchanged ? 'notice.saved' : 'notice.savedPending')
        recordOperation(t('operation.save'), saved.name, 'success')
      } else {
        succeed(unchanged ? 'notice.autoSaved' : 'notice.autoSavedPending')
      }
      return unchanged
    } catch (cause) {
      fail(cause)
      return false
    } finally { setBusy(false) }
  }

  async function remove(profile: HostProfile | null | undefined = active): Promise<void> {
    if (!profile || busy || !await dialog.confirm(t('confirm.delete', { name: profile.name }), { dangerous: true })) return
    try {
      await localDataApi.deleteHostProfile(profile.id)
      const next = profiles.filter((item) => item.id !== profile.id)
      setProfiles(next)
      if (active?.id === profile.id) {
        if (next[0]) {
          setActiveProfile(next[0]); applyDraft(next[0].name, next[0].content, false)
        } else {
          setActiveProfile(null); applyDraft(t('profile.new'), template, true)
        }
      }
      refreshProfiles()
      succeed('notice.deleted')
    } catch (cause) { fail(cause) }
  }

  async function renameProfile(profile: HostProfile): Promise<void> {
    const useCurrent = profile.id === active?.id
    const currentName = useCurrent ? name : profile.name
    const nextName = (await dialog.prompt(t('action.rename'), currentName))?.trim()
    if (!nextName || nextName === currentName.trim()) return
    setBusy(true)
    try {
      const saved = await localDataApi.saveHostProfile({ id: profile.id, name: nextName, content: useCurrent ? content : profile.content })
      refreshProfiles()
      if (useCurrent) {
        setActiveProfile(saved)
        setName(saved.name)
      }
      succeed('notice.saved')
    } catch (cause) { fail(cause) } finally { setBusy(false) }
  }

  async function applySystem(): Promise<void> {
    if (!system || !content.trim() || busy || !await dialog.confirm(t('confirm.apply', { path: system.path }))) return
    setBusy(true)
    try { const updated = await hostApi.writeSystem(content, system.content, active?.id ?? null); setSystem(updated); succeed('notice.systemWritten'); recordOperation(t('operation.writeSystem'), updated.path, 'success') } catch (cause) { fail(cause); recordOperation(t('operation.writeSystem'), cause instanceof Error ? cause.message : String(cause), 'error') } finally { setBusy(false) }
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
    setFindVisible(true)
    setReplacedCount(0)
    window.requestAnimationFrame(() => {
      findInput.current?.focus()
      findInput.current?.select()
    })
  }

  function closeFind(): void {
    setFindVisible(false)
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
    if (!result) return failMessage('notice.noMatches')
    pendingSelection.current = { start: result.match.start, end: result.match.end }
    const view = editorView.current
    if (view && view.state.doc.toString() === content) {
      pendingSelection.current = null
      view.dispatch({ selection: { anchor: result.match.start, head: result.match.end }, scrollIntoView: true })
      view.focus()
    }
    if (result.wrapped) succeed(forward ? 'notice.wrappedStart' : 'notice.wrappedEnd')
    else succeed('notice.ready')
  }

  function replaceText(all: boolean): void {
    if (!find) return
    if (all) {
      const result = replaceAllMatches(content, find, replace, findOptions)
      if (!result.count) return failMessage('notice.noMatches')
      updateContent(result.content)
      setReplacedCount(result.count)
      succeed('notice.replaced', { count: result.count })
      return
    }
    const result = replaceCurrentMatch(content, find, replace, findOptions, editorSelection())
    if (!result.replaced) return failMessage('notice.noMatches')
    pendingSelection.current = { start: result.nextFrom, end: result.nextFrom }
    updateContent(result.content)
    setReplacedCount((count) => count + 1)
    succeed('notice.replaced', { count: 1 })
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

  function succeed(key: HostMessageKey, values?: MessageValues) { setNotice({ key, values }); setFailed(false) }
  function failMessage(key: HostMessageKey, values?: MessageValues) { setNotice({ key, values }); setFailed(true) }
  function fail(cause: unknown) { setNotice({ raw: cause instanceof Error ? cause.message : String(cause) }); setFailed(true) }
  function applyDraft(nextName: string, nextContent: string, pristine: boolean) {
    revisionRef.current += 1
    pendingSelection.current = null
    setName(nextName)
    setContent(nextContent)
    setPristineNew(pristine)
  }
  function updateName(nextName: string) { revisionRef.current += 1; setName(nextName); setPristineNew(false) }
  function updateContent(nextContent: string) { revisionRef.current += 1; setContent(nextContent); setPristineNew(false) }

  return (
    <main className="host-workbench">
      <h1 className="visually-hidden">{t('title')}</h1>
      <ResizableColumns id="host-workspace" className="host-layout" initialPrimary={220}
        defaultSizes={[220, 780]} minPrimary={170} minSecondary={360} overlayDivider>
        <aside className="host-profiles">
          <header>
            <label className="host-profile-search">
              <Search size={14} />
              <input value={query} aria-label={t('search.placeholder')} placeholder={t('search.placeholder')} onChange={(event) => {
                searchVersion.current += 1
                setQuery(event.target.value)
              }} />
            </label>
            <button className="toolbar-button host-icon" type="button" aria-label={t('action.newProfile')}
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
            <button className="toolbar-button host-icon" type="button" aria-label={t('action.import')} title={t('action.import')}
              disabled={busy} onClick={() => void importFile()}><FileInput size={14} /></button>
            <button className="toolbar-button host-icon" type="button" aria-label={t('action.export')} title={t('action.export')}
              disabled={!content} onClick={() => void exportFile()}><Download size={14} /></button>
            <button className="toolbar-button host-icon" type="button" aria-label={t('action.delete')} title={t('action.delete')}
              disabled={!active || busy} onClick={() => void remove()}><Trash2 size={14} /></button>
          </footer>
        </aside>
        <section className="host-editor">
          <header className="host-editor-toolbar">
            <input className="host-name" aria-label={t('editor.name')} value={name} onChange={(event) => updateName(event.target.value)} />
            <span className="host-editor-toolbar__drag" data-tauri-drag-region aria-hidden="true" />
            <button className="toolbar-button host-icon" type="button" aria-label={t('dns.placeholder')} title={t('dns.placeholder')} onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true })
              setDnsOpen(true)
            }}><Globe2 size={14} /></button>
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
            <button className="primary-button" type="button" disabled={!system || !content.trim() || busy} onClick={() => void applySystem()}>
              <ServerCog size={14} />{t('action.applySystem')}
            </button>
          </header>
          {findVisible && (
            <div className="host-find-replace">
              <div className="host-find-replace__row">
                <input ref={findInput} aria-label={t('find.placeholder')} value={find} placeholder={t('find.placeholder')} onChange={(event) => setFind(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); findAround(!event.shiftKey) } }} />
                <button type="button" disabled={!find} onClick={() => findAround(false)}>{t('find.previous')}</button>
                <button type="button" disabled={!find} onClick={() => findAround(true)}>{t('find.next')}</button>
                <span>{find ? t('find.matches', { count: findMatches.length }) : ''}</span>
                <label><input type="checkbox" checked={findOptions.matchCase} onChange={(event) => setFindOptions({ ...findOptions, matchCase: event.target.checked })} />{t('find.matchCase')}</label>
                <label><input type="checkbox" checked={findOptions.wholeWord} onChange={(event) => setFindOptions({ ...findOptions, wholeWord: event.target.checked })} />{t('find.wholeWord')}</label>
                <label><input type="checkbox" checked={findOptions.regex} onChange={(event) => setFindOptions({ ...findOptions, regex: event.target.checked })} />{t('find.regex')}</label>
                <button type="button" aria-label={t('action.closeFind')} onClick={closeFind}><X /></button>
              </div>
              <div className="host-find-replace__row">
                <input aria-label={t('replace.placeholder')} value={replace} placeholder={t('replace.placeholder')} onChange={(event) => setReplace(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); replaceText(false) } }} />
                <button type="button" disabled={!find} onClick={() => replaceText(false)}>{t('action.replace')}</button>
                <button type="button" disabled={!find} onClick={() => replaceText(true)}>{t('action.replaceAll')}</button>
                <span>{t('find.replaced', { count: replacedCount })}</span>
              </div>
            </div>
          )}
          <CodeEditor ariaLabel={t('editor.profile')} value={content} onChange={updateContent}
            onReady={(view) => { editorView.current = view }} className="host-code-editor" lineWrapping={false}
            searchQuery={findVisible ? find : ''} searchOptions={findOptions} />
          {noticeText && <p className={failed ? 'host-notice host-notice--error' : 'host-notice'}
            role={failed ? 'alert' : 'status'}>{noticeText}</p>}
        </section>
      </ResizableColumns>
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
      {contextMenu && createPortal(
        <div ref={contextMenuRef} className="host-profile-menu" role="menu" aria-label={t('menu.label')} style={{ left: contextMenu.left, top: contextMenu.top }} onPointerDown={(event) => event.stopPropagation()}>
          <button type="button" role="menuitem" onClick={() => { const profile = contextMenu.profile; setContextMenu(null); void renameProfile(profile) }}>{t('action.rename')}</button>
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
