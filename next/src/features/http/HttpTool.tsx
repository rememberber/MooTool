import { SendToolText } from '@/shared/components/SendToolText'
import { Settings, ExternalLink, Braces, Clock3, Code2, Copy, FileInput, History, Plus, Save, Search, Send, Square, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Dialog } from '@/shared/components/Dialog'
import { FindReplaceBar } from '@/shared/components/FindReplaceBar'
import { ResizableColumns } from '@/shared/components/ResizableColumns'
import { PaneLayoutButton, ToolTabs, WorkspaceDragZone } from '@/shared/components/ToolPage'
import { TextCodeEditor, type TextCodeEditorHandle } from '@/shared/components/TextCodeEditor'
import { formatCodeEditorContent } from '@/shared/components/codeEditorFormatting'
import { resolveTextCodeEditorLanguage } from '@/shared/components/codeEditorLanguage'
import {
  defaultFindReplaceOptions,
  findAllMatches,
  findNextMatchWithWrap,
  type FindReplaceOptions
} from '@/shared/components/findReplace'
import { httpMethods, type HttpCookieEntry, type HttpEnvironment, type HttpRequestDraft, type HttpRequestHistory, type HttpResponseResult, type KeyValueEntry, type SavedHttpRequest } from '@/shared/contracts/network'
import { useToolActions } from '@/shared/hooks/useToolActions'
import { useDesktopDialog } from '@/shared/feedback/DesktopDialogProvider'
import { useI18n } from '@/shared/i18n/I18nProvider'
import { useSettings } from '@/features/settings/SettingsProvider'
import { cookie, emptyHttpRequest, entry, parseCurlCommand, toCurlCommand, toRedactedCurlCommand } from './httpTools'

import { HttpEnvironmentsDialog } from './HttpEnvironmentsDialog'
import { httpWorkspaceText } from './httpWorkspaceText'
import './httpWorkspace.css'

type RequestTab = 'params' | 'headers' | 'cookies' | 'body'
type ResponseTab = 'body' | 'headers' | 'cookies'

export function HttpTool() {
  const { t, language } = useI18n()
  const l = httpWorkspaceText(language)
  const { settings, updateSettings } = useSettings()
  const actions = useToolActions('http')
  const desktopDialog = useDesktopDialog()
  const [saved, setSaved] = useState<SavedHttpRequest[]>([])
  const [environments, setEnvironments] = useState<HttpEnvironment[]>([])
  const [environmentId, setEnvironmentId] = useState<number>()
  const [environmentOpen, setEnvironmentOpen] = useState(false)
  const [storageAvailable, setStorageAvailable] = useState(false)
  const [privateMode, setPrivateMode] = useState(false)
  const [exportCurlOpen, setExportCurlOpen] = useState(false)
  const [saveFolder, setSaveFolder] = useState('')
  const [search, setSearch] = useState('')
  const [request, setRequest] = useState<HttpRequestDraft>(() => emptyHttpRequest(t('http.untitled')))
  const baseline = useRef(requestFingerprint(request))
  const [response, setResponse] = useState<HttpResponseResult | null>(null)
  const [requestTab, setRequestTab] = useState<RequestTab>('params')
  const [responseTab, setResponseTab] = useState<ResponseTab>('body')
  const [stacked, setStacked] = useState(true)
  const [sending, setSending] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)
  const [saveName, setSaveName] = useState('')
  const [curlOpen, setCurlOpen] = useState(false)
  const [curlValue, setCurlValue] = useState('')
  const [timeoutMs, setTimeoutMs] = useState(settings.network.requestTimeoutMs)
  const [findVisible, setFindVisible] = useState(false)
  const [find, setFind] = useState('')
  const [findOptions, setFindOptions] = useState<FindReplaceOptions>(defaultFindReplaceOptions)
  const activeRequestId = useRef('')
  const responseEditorRef = useRef<TextCodeEditorHandle>(null)

  const loadSaved = useCallback(async () => setSaved(await window.mootool.listHttpRequests(search)), [search])
  useEffect(() => { const timer = window.setTimeout(() => { void loadSaved().catch(actions.reportError) }, 100); return () => window.clearTimeout(timer) }, [loadSaved])
  useEffect(() => { setTimeoutMs(settings.network.requestTimeoutMs) }, [settings.network.requestTimeoutMs])
  const globalPrivate = (settings as { privacy?: { privateMode?: boolean } }).privacy?.privateMode === true
  useEffect(() => {
    void window.mootool.listHttpEnvironments().then(setEnvironments).catch(actions.reportError)
    void window.mootool.getHttpStorageStatus().then(setStorageAvailable).catch(() => setStorageAvailable(false))
  }, [])
  const folders = useMemo(() => {
    const groups = new Map<string, SavedHttpRequest[]>()
    for (const item of saved) {
      const key = item.folder || ''
      const group = groups.get(key) ?? []
      group.push(item); groups.set(key, group)
    }
    return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))
  }, [saved])
  async function updateEnvironments(id?: number) {
    setEnvironments(await window.mootool.listHttpEnvironments())
    setEnvironmentId(id)
  }

  const responseValue = responseTab === 'body' ? response?.body : responseTab === 'headers' ? response?.headers : response?.cookies
  const responseText = responseValue || ''
  const findMatches = useMemo(
    () => (findVisible && find ? findAllMatches(responseText, find, findOptions) : []),
    [find, findOptions, findVisible, responseText]
  )

  useEffect(() => {
    const handleFindShortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return
      if (event.key.toLowerCase() !== 'f') return
      const target = event.target
      if (target instanceof HTMLElement && target.closest('.http-request-pane')) return
      event.preventDefault()
      openFind()
    }
    window.addEventListener('keydown', handleFindShortcut)
    return () => window.removeEventListener('keydown', handleFindShortcut)
  })

  function clampTimeout(value: number): number {
    if (!Number.isFinite(value)) return 30_000
    return Math.max(1_000, Math.min(120_000, Math.round(value)))
  }

  function commitTimeout(value: number): void {
    const next = clampTimeout(value)
    setTimeoutMs(next)
    if (next !== settings.network.requestTimeoutMs) {
      void updateSettings({ network: { requestTimeoutMs: next } }).catch((error) => actions.reportError(error))
    }
  }

  async function confirmDraftSwitch(): Promise<boolean> {
    return baseline.current === requestFingerprint(request) || await desktopDialog.confirm(l.discardDraft, { confirmLabel: l.discard, danger: true })
  }

  async function newRequest(): Promise<void> {
    if (!await confirmDraftSwitch()) return
    const next = emptyHttpRequest(t('http.untitled'))
    baseline.current = requestFingerprint(next); setRequest(next); setResponse(null)
  }

  async function openSaved(item: SavedHttpRequest): Promise<boolean> {
    if (item.locked) { actions.toast.error(l.locked); return false }
    if (!await confirmDraftSwitch()) return false
    baseline.current = requestFingerprint(item)
    setRequest(item)
    setResponse({ requestId: 'saved', ok: true, status: 0, statusText: '', url: item.url, durationMs: 0, body: item.responseBody, headers: item.responseHeaders, cookies: item.responseCookies })
    return true
  }

  async function sendRequest(separateWindow = false): Promise<void> {
    if (!request.url.trim()) { actions.toast.error(t('http.urlRequired')); return }
    const nextTimeout = clampTimeout(timeoutMs)
    setTimeoutMs(nextTimeout)
    activeRequestId.current = `http-${Date.now()}-${Math.random().toString(36).slice(2)}`
    setSending(true)
    try {
      if (nextTimeout !== settings.network.requestTimeoutMs) {
        await updateSettings({ network: { requestTimeoutMs: nextTimeout } })
      }
      const result = await window.mootool.sendHttpRequest({ requestId: activeRequestId.current, request, timeoutMs: nextTimeout, environmentId, privateMode: privateMode || globalPrivate })
      if (activeRequestId.current !== result.requestId) return
      setResponse(result)
      if (separateWindow) await window.mootool.openHttpResponseWindow(result)
      if (!result.ok) actions.toast.error(result.statusText || t(`http.error.${result.errorCode ?? 'NETWORK'}` as 'http.error.NETWORK'))
    } catch (error) { actions.reportError(error) } finally { setSending(false) }
  }

  async function stopRequest(): Promise<void> {
    await window.mootool.cancelNetworkRequest(activeRequestId.current)
    // Keep the request busy until the original request actually settles.
  }

  async function saveRequest(): Promise<void> {
    const name = saveName.trim()
    if (!name) return
    try {
      if (!storageAvailable) { actions.toast.error(l.storageUnavailable); return }
      const next = await window.mootool.saveHttpRequest({ ...request, name, folder: saveFolder.trim() }, response ?? undefined)
      baseline.current = requestFingerprint(next)
      setRequest(next)
      await loadSaved()
      setSaveOpen(false)
      actions.toast.success(t('common.saved'))
    } catch (error) { actions.reportError(error) }
  }

  async function deleteRequest(): Promise<void> {
    if (!request.id || !await desktopDialog.confirm(t('http.confirmDelete'), { confirmLabel: t('common.action.delete'), danger: true })) return
    try { await window.mootool.deleteHttpRequest(request.id); const next = emptyHttpRequest(t('http.untitled')); baseline.current = requestFingerprint(next); setRequest(next); setResponse(null); await loadSaved() } catch (error) { actions.reportError(error) }
  }

  async function importCurl(): Promise<void> {
    if (!curlValue.trim()) return
    try {
      const imported = parseCurlCommand(curlValue)
      if (!await confirmDraftSwitch()) return
      baseline.current = requestFingerprint(emptyHttpRequest(t('http.untitled')))
      setRequest(imported)
      setResponse(null)
      setCurlOpen(false)
      setCurlValue('')
    } catch (error) { actions.reportError(error) }
  }

  async function formatRequestBody(): Promise<void> {
    try {
      const body = await formatCodeEditorContent(request.body, request.bodyType)
      setRequest({ ...request, body })
    } catch (error) {
      actions.reportError(error)
    }
  }

  function openFind(): void {
    const selection = responseEditorRef.current?.getSelection()
    const selectedText = selection && selection.end > selection.start
      ? responseText.slice(selection.start, selection.end)
      : undefined
    setFindVisible(true)
    if (selectedText !== undefined) setFind(selectedText)
  }

  function findAround(forward: boolean): void {
    if (!find) return
    const selection = responseEditorRef.current?.getSelection()
    const fromIndex = forward ? (selection?.end ?? 0) : (selection?.start ?? 0)
    const result = findNextMatchWithWrap(responseText, find, findOptions, fromIndex, forward)
    if (!result) {
      actions.toast.info(t('findReplace.noMatches'))
      return
    }
    const { match, wrapped } = result
    if (wrapped) actions.toast.info(t(forward ? 'findReplace.wrappedToStart' : 'findReplace.wrappedToEnd'))
    responseEditorRef.current?.selectRange(match.start, match.end)
  }

  function closeFind(): void {
    setFindVisible(false)
  }

  const responseLanguage = responseTab === 'body'
    ? resolveTextCodeEditorLanguage(
      responseText.trim().startsWith('{') || responseText.trim().startsWith('[')
        ? 'application/json'
        : responseText.trim().startsWith('<')
          ? 'application/xml'
          : 'text/plain'
    )
    : 'text'

  return (
    <section className="tool-page tool-page--workspace p5-tool http-tool-page" aria-label={t('http.title')}>
      <ResizableColumns className="local-tool-shell http-workspace" columns={2} defaultSizes={[230, 770]} minPaneWidths={[180, 420]} storageKey="http-workspace">
        <aside className="http-collection">
          <header><div className="compact-search"><Search size={13} /><input value={search} aria-label={t('common.search')} placeholder={t('common.search')} onChange={(event) => setSearch(event.target.value)} /></div><button className="icon-button" type="button" aria-label={t('common.new')} disabled={sending} onClick={() => void newRequest()}><Plus size={14} /></button></header>
          <div className="http-environment-picker"><select aria-label={l.environment} value={environmentId ?? ''} disabled={sending} onChange={event => setEnvironmentId(Number(event.target.value) || undefined)}><option value="">{l.none}</option>{environments.map(item => <option key={item.id} value={item.id} disabled={item.locked}>{item.name}</option>)}</select><button className="icon-button" type="button" aria-label={l.manage} title={l.manage} disabled={sending} onClick={() => { setEnvironmentOpen(true); void window.mootool.getHttpStorageStatus().then(setStorageAvailable).catch(() => setStorageAvailable(false)) }}><Settings size={14} /></button></div>
          <label className="http-private-toggle"><input type="checkbox" checked={privateMode || globalPrivate} disabled={globalPrivate || sending} onChange={event => setPrivateMode(event.target.checked)} />{l.privateMode}</label>
          {(request as SavedHttpRequest).legacyUnprotected && <p className="http-save-privacy-hint http-legacy-hint" role="status">{l.legacy}</p>}
          <div className="http-saved-list">{saved.length === 0 ? <div className="history-empty">{t('http.savedEmpty')}</div> : folders.map(([folder, items]) => <section key={folder} aria-label={folder || l.unfiled}><h3 className="http-saved-group-label">{folder || l.unfiled}</h3>{items.map(item => <button className={item.id === request.id ? 'http-saved-item http-saved-item--active' : 'http-saved-item'} type="button" key={item.id} disabled={sending} onClick={() => void openSaved(item)}><strong>{item.name}</strong><span><em>{item.method}</em>{item.locked ? l.locked : (item.url ? safeDisplayOrigin(item.url) : t('http.noUrl'))}</span></button>)}</section>)}</div>
          <footer><button className="icon-button" type="button" aria-label={t('common.action.history')} disabled={sending} onClick={() => setHistoryOpen(true)}><History size={14} /></button><button className="icon-button" type="button" aria-label={t('http.importCurl')} disabled={sending} onClick={() => setCurlOpen(true)}><FileInput size={14} /></button><button className="icon-button" type="button" aria-label={t('http.copyCurl')} onClick={() => setExportCurlOpen(true)}><Code2 size={14} /></button><button className="icon-button" type="button" aria-label={t('common.save')} disabled={sending} onClick={() => { setSaveName(request.name || t('http.untitled')); setSaveFolder(request.folder ?? ''); setSaveOpen(true); void window.mootool.getHttpStorageStatus().then(setStorageAvailable).catch(() => setStorageAvailable(false)) }}><Save size={14} /></button><button className="icon-button icon-button--danger" type="button" disabled={!request.id || sending} aria-label={t('common.action.delete')} onClick={() => { void deleteRequest() }}><Trash2 size={14} /></button></footer>
        </aside>
        <main className={stacked ? 'http-editor' : 'http-editor http-editor--side-by-side'}>
          <div className="http-url-bar">
            <select aria-label={t('http.method')} value={request.method} onChange={(event) => setRequest({ ...request, method: event.target.value as HttpRequestDraft['method'] })}>{httpMethods.map((method) => <option key={method}>{method}</option>)}</select>
            <input data-testid="http-url" value={request.url} placeholder="https://api.example.com" spellCheck={false} onChange={(event) => setRequest({ ...request, url: event.target.value })} onKeyDown={(event) => { if (event.key === 'Enter' && !sending) void sendRequest() }} />
            <label className="http-timeout" title={t('http.timeoutHint')}>
              <Clock3 size={13} aria-hidden />
              <input
                data-testid="http-timeout"
                type="number"
                min={1_000}
                max={120_000}
                step={1_000}
                value={timeoutMs}
                aria-label={t('http.timeout')}
                onChange={(event) => setTimeoutMs(Number(event.target.value))}
                onBlur={() => commitTimeout(timeoutMs)}
                onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commitTimeout(timeoutMs); if (!sending) void sendRequest() } }}
              />
              <span>ms</span>
            </label>
            <WorkspaceDragZone className="http-window-drag-zone" />
            <button className="toolbar-button toolbar-button--icon" aria-label={t('http.sendWindow')} title={t('http.sendWindow')} disabled={sending} onClick={() => void sendRequest(true)}><ExternalLink size={14} /></button>
            {sending ? <button className="toolbar-button" type="button" onClick={() => { void stopRequest() }}><Square size={13} />{t('common.stop')}</button> : <button className="primary-execution-button" data-testid="http-send" type="button" onClick={() => { void sendRequest() }}><Send size={13} />{t('http.send')}</button>}
          </div>
          <div className="http-request-pane"><ToolTabs tabs={(['params', 'headers', 'cookies', 'body'] as RequestTab[]).map((id) => ({ id, label: t(`http.tab.${id}` as 'http.tab.params') }))} active={requestTab} onChange={setRequestTab} />
            {requestTab === 'params' && <KeyValueEditor entries={request.params} onChange={(params) => setRequest({ ...request, params })} />}
            {requestTab === 'headers' && <KeyValueEditor entries={request.headers} onChange={(headers) => setRequest({ ...request, headers })} />}
            {requestTab === 'cookies' && <CookieEditor entries={request.cookies} onChange={(cookies) => setRequest({ ...request, cookies })} />}
            {requestTab === 'body' && <div className="http-body-editor"><div className="http-body-controls"><select aria-label={t('http.bodyType')} value={request.bodyType} onChange={(event) => setRequest({ ...request, bodyType: event.target.value })}>{['application/json', 'text/plain', 'application/xml', 'text/xml', 'text/html', 'application/javascript'].map((type) => <option key={type}>{type}</option>)}</select><button className="toolbar-button" type="button" disabled={!request.body.trim()} onClick={() => { void formatRequestBody() }}><Braces size={13} />{t('common.action.format')}</button></div><TextCodeEditor className="http-body-code-editor" testId="http-body" ariaLabel={t('http.tab.body')} language={resolveTextCodeEditorLanguage(request.bodyType)} value={request.body} onChange={(body) => setRequest({ ...request, body })} onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLocaleLowerCase() === 'f') { event.preventDefault(); void formatRequestBody() } }} /></div>}
          </div>
          <div className="http-response-pane">
            <header>
              <ToolTabs tabs={(['body', 'headers', 'cookies'] as ResponseTab[]).map((id) => ({ id, label: t(`http.response.${id}` as 'http.response.body') }))} active={responseTab} onChange={setResponseTab} />
              <div className={response?.ok ? 'http-status http-status--ok' : 'http-status'}>
                {response && (
                  <>
                    <span>{response.status || response.errorCode}</span>
                    <span>{response.durationMs} ms</span>
                    <SendToolText source="http" value={responseText} />
                    <button className="icon-button" aria-label={t('http.openResponse')} title={t('http.openResponse')} onClick={() => void window.mootool.openHttpResponseWindow(response).catch(actions.reportError)}><ExternalLink size={13} /></button>
                    <button className="icon-button" type="button" aria-label={t('http.find')} onClick={() => { if (findVisible) closeFind(); else openFind() }}><Search size={13} /></button>
                    <button className="icon-button" type="button" aria-label={t('common.action.copy')} onClick={() => { void actions.copy(responseText || '') }}><Copy size={13} /></button>
                  </>
                )}
              </div>
              <PaneLayoutButton stacked={stacked} onChange={setStacked} iconOnly />
            </header>
            {response && response.status >= 300 && response.status < 400 && <p className="http-history-note" role="status">{l.redirectHint}</p>}
            {findVisible && (
              <FindReplaceBar
                className="http-findbar"
                findText={find}
                replaceText=""
                options={findOptions}
                matchCount={findMatches.length}
                replacedCount={0}
                showReplace={false}
                onFindTextChange={setFind}
                onReplaceTextChange={() => undefined}
                onOptionsChange={setFindOptions}
                onFind={() => findAround(true)}
                onFindPrevious={() => findAround(false)}
                onFindNext={() => findAround(true)}
                onReplace={() => undefined}
                onReplaceAll={() => undefined}
                onClose={closeFind}
              />
            )}
            <TextCodeEditor
              ref={responseEditorRef}
              className="http-response-code-editor"
              testId="http-response"
              ariaLabel={t(`http.response.${responseTab}` as 'http.response.body')}
              language={responseLanguage}
              value={responseText}
              placeholder={t('http.responseEmpty')}
              readOnly
              wrap
              searchQuery={findVisible ? find : ''}
              searchOptions={findOptions}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
                  event.preventDefault()
                  openFind()
                }
              }}
            />
          </div>
        </main>
      </ResizableColumns>
      <HttpHistoryDialog open={historyOpen} onClose={() => setHistoryOpen(false)} onApply={async item => { const original = (await window.mootool.listHttpRequests()).find(row => row.id === item.requestIdValue); if (!original || original.locked) { actions.toast.error(l.unavailable); return false } return openSaved(original) }} />
      <HttpEnvironmentsDialog open={environmentOpen} onClose={() => setEnvironmentOpen(false)} environments={environments} selectedId={environmentId} onChanged={updateEnvironments} storageAvailable={storageAvailable} onError={actions.reportError} />
      <Dialog title={l.copyCurl} open={exportCurlOpen} width={520} onClose={() => setExportCurlOpen(false)} footer={<>
        <button className="dialog-button" type="button" onClick={() => void desktopDialog.confirm(l.confirmFull, { confirmLabel: l.copyFull }).then(confirmed => { if (confirmed) { void actions.copy(toCurlCommand(request)); setExportCurlOpen(false) } })}>{l.copyFull}</button>
        <button className="dialog-button dialog-button--primary" type="button" onClick={() => { void actions.copy(toRedactedCurlCommand(request)); setExportCurlOpen(false) }}>{l.copyRedacted}</button>
      </>}><p>{l.exportHint}</p></Dialog>
      <Dialog title={t('http.saveName')} open={saveOpen} width={420} onClose={() => setSaveOpen(false)} footer={<><button className="dialog-button" type="button" onClick={() => setSaveOpen(false)}>{t('common.cancel')}</button><button className="dialog-button dialog-button--primary" type="button" disabled={!saveName.trim() || !storageAvailable} onClick={() => { void saveRequest() }}><Save size={14} />{t('common.save')}</button></>}><label className="vault-new-field"><span>{t('http.saveName')}</span><input autoFocus value={saveName} onChange={(event) => setSaveName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && saveName.trim() && storageAvailable) void saveRequest() }} /></label><label className="vault-new-field"><span>{l.folder}</span><input value={saveFolder} maxLength={100} list="http-folder-suggestions" onChange={event => setSaveFolder(event.target.value)} /></label><datalist id="http-folder-suggestions">{folders.filter(([key]) => key).map(([key]) => <option key={key} value={key} />)}</datalist><p className="http-save-privacy-hint">{l.saveHint}</p>{!storageAvailable && <p role="alert">{l.storageUnavailable}</p>}{(request as SavedHttpRequest).legacyUnprotected && <p role="status">{l.legacy}</p>}</Dialog>
      <Dialog title={t('http.importCurl')} open={curlOpen} width={720} onClose={() => setCurlOpen(false)} footer={<><button className="dialog-button" type="button" onClick={() => setCurlOpen(false)}>{t('common.cancel')}</button><button className="dialog-button dialog-button--primary" type="button" disabled={!curlValue.trim()} onClick={() => void importCurl()}><FileInput size={14} />{t('common.import')}</button></>}><label className="dialog-editor-label"><span>{t('http.curlPrompt')}</span><textarea autoFocus value={curlValue} spellCheck={false} onChange={(event) => setCurlValue(event.target.value)} /></label></Dialog>
    </section>
  )
}

function requestFingerprint(request: HttpRequestDraft): string {
  return JSON.stringify({ name: request.name, folder: request.folder || '', method: request.method, url: request.url, params: request.params, headers: request.headers, cookies: request.cookies, body: request.body, bodyType: request.bodyType })
}

function KeyValueEditor({ entries, onChange }: { entries: KeyValueEntry[]; onChange: (entries: KeyValueEntry[]) => void }) {
  const { t } = useI18n()
  function update(id: string, patch: Partial<KeyValueEntry>) { onChange(entries.map((item) => item.id === id ? { ...item, ...patch } : item)) }
  return <div className="http-entry-table"><div className="http-entry-head"><span /><span>{t('http.name')}</span><span>{t('http.value')}</span><button className="icon-button" type="button" aria-label={t('common.add')} onClick={() => onChange([...entries, entry()])}><Plus size={13} /></button></div>{entries.length === 0 ? <button className="http-add-empty" type="button" onClick={() => onChange([entry()])}><Plus size={14} />{t('http.addEntry')}</button> : entries.map((item) => <div className="http-entry-row" key={item.id}><input type="checkbox" checked={item.enabled} aria-label={t('http.enabled')} onChange={(event) => update(item.id, { enabled: event.target.checked })} /><input value={item.name} aria-label={t('http.name')} onChange={(event) => update(item.id, { name: event.target.value })} /><input value={item.value} aria-label={t('http.value')} onChange={(event) => update(item.id, { value: event.target.value })} /><button className="icon-button" type="button" aria-label={t('common.action.delete')} onClick={() => onChange(entries.filter((entryItem) => entryItem.id !== item.id))}><X size={13} /></button></div>)}</div>
}

function CookieEditor({ entries, onChange }: { entries: HttpCookieEntry[]; onChange: (entries: HttpCookieEntry[]) => void }) {
  const { t } = useI18n()
  function update(id: string, patch: Partial<HttpCookieEntry>) { onChange(entries.map((item) => item.id === id ? { ...item, ...patch } : item)) }
  return <div className="http-cookie-table"><div className="http-cookie-head"><span /><span>{t('http.name')}</span><span>{t('http.value')}</span><span>{t('http.domain')}</span><span>{t('http.path')}</span><span>{t('http.expires')}</span><button className="icon-button" type="button" aria-label={t('common.add')} onClick={() => onChange([...entries, cookie()])}><Plus size={13} /></button></div>{entries.map((item) => <div className="http-cookie-row" key={item.id}><input type="checkbox" checked={item.enabled} aria-label={t('http.enabled')} onChange={(event) => update(item.id, { enabled: event.target.checked })} />{(['name', 'value', 'domain', 'path', 'expires'] as const).map((key) => <input key={key} value={item[key]} aria-label={t(`http.${key}` as 'http.name')} onChange={(event) => update(item.id, { [key]: event.target.value })} />)}<button className="icon-button" type="button" aria-label={t('common.action.delete')} onClick={() => onChange(entries.filter((entryItem) => entryItem.id !== item.id))}><X size={13} /></button></div>)}</div>
}

function safeDisplayOrigin(value: string): string {
  try { return new URL(value).origin } catch { return value.includes('{{baseUrl}}') ? '{{baseUrl}}' : '…' }
}

function HttpHistoryDialog({ open, onClose, onApply }: { open: boolean; onClose: () => void; onApply: (item: HttpRequestHistory) => Promise<boolean> }) {
  const { t, language } = useI18n()
  const l = httpWorkspaceText(language)
  const desktopDialog = useDesktopDialog()
  const [items, setItems] = useState<HttpRequestHistory[]>([])
  const [query, setQuery] = useState('')
  const load = useCallback(async () => setItems(await window.mootool.listHttpHistory(query)), [query])
  useEffect(() => { if (open) void load() }, [load, open])
  async function clearAll(): Promise<void> {
    if (!await desktopDialog.confirm(t('history.confirmClear'), { confirmLabel: t('history.clearAll'), danger: true })) return
    await window.mootool.clearHttpHistory()
    await load()
  }
  return <Dialog title={t('http.history')} open={open} width={820} onClose={onClose} footer={<button className="dialog-button dialog-button--danger" type="button" disabled={!items.length} onClick={() => { void clearAll() }}><Trash2 size={14} />{t('history.clearAll')}</button>}>
    <p className="http-history-note">{l.historyHint}</p>
    <div className="history-search"><Search size={14} /><input value={query} placeholder={t('history.search')} onChange={(event) => setQuery(event.target.value)} /></div>
    <div className="http-history-list">{items.length === 0 ? <div className="history-empty">{t('history.empty')}</div> : items.map(item => <article key={item.id}>
      <div className="http-history-summary"><strong>{item.method} {item.url}</strong><p>{item.status} · {item.costTime} ms · {item.createTime}</p></div>
      {item.requestIdValue != null && <button className="icon-button" type="button" aria-label={l.openSaved} title={l.openSaved} onClick={() => void onApply(item).then(applied => { if (applied) onClose() })}><FileInput size={13} /></button>}
      <button className="icon-button" type="button" aria-label={t('history.delete')} onClick={() => { void window.mootool.deleteHttpHistory(item.id).then(load) }}><Trash2 size={13} /></button>
    </article>)}</div>
  </Dialog>
}
