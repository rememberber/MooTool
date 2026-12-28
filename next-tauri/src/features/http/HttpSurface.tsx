import { SendToolText } from '../../shared/components/SendToolText'
import { PaneLayoutButton } from '../../shared/components/PaneLayoutButton'
import {
  Braces,
  Clipboard, Clock3, Code2,
  Copy,
  ExternalLink,
  Eraser,
  History,
  FileInput,
  Plus,
  Save,
  Search,
  Send,
  Square,
  Trash2,
  X
} from 'lucide-react'
import { EditorView } from '@codemirror/view'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocalizedMessages, type LocalizedMessageKey, type MessageValues } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { HttpProfileDialog } from "./HttpProfileDialog"
import { httpWorkspaceCopy } from "./httpProfileMessages"
import { workspaceHttpApi, safeOrigin } from '../../platform/api/httpApi'
import { openHttpResponseWindow, prepareHttpResponseWindow } from '../../platform/api/httpResponseWindowApi'
import { useProductImportRevision } from '../../platform/api/useProductImportRevision'
import type {
  HttpCookieEntry,
  HttpProfile,
  HttpEntry,
  HttpRequestHistory,
  HttpRequestSpec,
  HttpResponseData,
  SavedHttpRequest
} from '../../platform/contracts/http'
import { resolveTextCodeEditorLanguage } from '../../shared/codeEditorLanguage'
import { CodeEditor } from '../../shared/CodeEditor'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { useToast } from '../../shared/ToastProvider'
import { useDesktopDialog } from '../../shared/DesktopDialogProvider'
import { contentFingerprint } from '../../shared/fingerprint'
import { defaultFindReplaceOptions, scanMatches, findNextMatchWithWrap, type FindReplaceOptions } from '../../shared/findReplace'
import { FindReplaceBar, useFindBar, useFindShortcuts } from '../../shared/FindReplaceBar'
import { useSettings } from '../settings/SettingsProvider'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { useOperationRestore } from '../history/operationRestore'
import { CurlImportDialog, HttpHistoryDialog, SaveRequestDialog } from './HttpDialogs'
import { ToolTabs } from '../../shared/components/ToolTabs'
import { httpMessages } from './httpMessages'
import { buildCurl, cookie, emptyHttpRequest, entry, formatHttpBody, httpEditorText, httpResponsePaneText, HttpToolError, isSuccessfulHttpStatus, parseCurl, recordToResponse, type HttpMethod, type HttpResponsePane } from './httpTools'

type RequestTab = 'params' | 'headers' | 'cookies' | 'body'
type HttpMessageKey = LocalizedMessageKey<typeof httpMessages>
type HttpNotice = { key: HttpMessageKey; values?: MessageValues } | { raw: string }
const bodyTypes = ['application/json', 'text/plain', 'application/xml', 'text/xml', 'text/html', 'application/javascript']

class HttpLocalizedError extends Error {
  constructor(readonly key: HttpMessageKey, readonly values?: MessageValues) {
    super(key)
    this.name = 'HttpLocalizedError'
  }
}

export function HttpSurface({ active = true }: { active?: boolean }) {
  const { settings, workspace, save: saveSettings } = useSettings()
  const httpApi = useMemo(() => workspaceHttpApi(workspace?.key ?? ''), [workspace?.key])
  const currentData = useRef(httpApi)
  const dialog = useDesktopDialog()
  const showToast = useToast()
  const { t, locale } = useLocalizedMessages(httpMessages)
  const workspaceText = httpWorkspaceCopy[locale]
  const [profiles,setProfiles] = useState<HttpProfile[]>([])
  const [profileOpen,setProfileOpen] = useState(false)
  const [folderFilter,setFolderFilter] = useState('')
  const [profileRevision,setProfileRevision] = useState(0)
  useEffect(() => { let live = true; setProfiles([]); void httpApi.listProfiles().then(rows => { if(live) setProfiles(rows) }).catch(() => { if(live) setProfiles([]) }); return () => {live=false} }, [httpApi,profileRevision])
  const [request, setRequest] = useState<HttpRequestSpec>(() => emptyHttpRequest(settings.network.requestTimeoutMs, t('prompt.unnamed')))
  const [saved, setSaved] = useState<SavedHttpRequest[]>([])
  const [stacked, setStacked] = useState(true)
  const [savedQuery, setSavedQuery] = useState('')
  const [savedRevision, setSavedRevision] = useState(0)
  const importRevision = useProductImportRevision()
  const activeSavedId = request.savedId
  const lockedSaved = saved.some(item=>item.id===activeSavedId && item.locked)
  const [response, setResponse] = useState<HttpResponseData>()
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<HttpNotice>({ key: 'progress.ready' })
  const [notice, setNotice] = useState<HttpNotice>({ key: 'notice.ready' })
  const [requestTab, setRequestTab] = useState<RequestTab>('params')
  const [responseTab, setResponseTab] = useState<HttpResponsePane>('body')
  const [copied, setCopied] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [saveOpen, setSaveOpen] = useState(false)
  const [curlOpen, setCurlOpen] = useState(false)
  const findBar = useFindBar()
  const findVisible = findBar.visible
  const [findQuery, setFindQuery] = useState('')
  const [findOptions, setFindOptions] = useState<FindReplaceOptions>(defaultFindReplaceOptions)
  const responseEditor = useRef<EditorView | undefined>(undefined)
  const workspaceRevision = useRef(0)
  const activeExchange = useRef<{ id: string; revision: number } | undefined>(undefined)
  const progressText = localize(progress, t)
  const noticeText = localize(notice, t)

  useLayoutEffect(() => {
    if (currentData.current === httpApi) return
    currentData.current = httpApi
    workspaceRevision.current += 1
    setSaved([])
    setSaveOpen(false)
    setRequest(current => ({ ...current, savedId: undefined, profileId:undefined, name: t('prompt.unnamed') }))
  }, [httpApi])

  useEffect(() => {
    setRequest((current) => ({ ...current, timeoutMs: settings.network.requestTimeoutMs }))
  }, [settings.network.requestTimeoutMs])

  useEffect(() => {
    let disposed = false
    const timer = window.setTimeout(async () => {
      try {
        const items = await httpApi.listSaved(savedQuery)
        if (!disposed) setSaved(items)
      } catch (cause) {
        if (!disposed) fail(cause)
      }
    }, 120)
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [httpApi, savedQuery, savedRevision, importRevision])

  const session = useMemo(() => ({
    digest: JSON.stringify({
      method: request.method,
      urlHash: contentFingerprint(request.url),
      bodyHash: contentFingerprint(request.body),
      status: response?.status,
      running
    }),
    summary: `${request.method} · ${response ? `${response.status} · ${response.durationMs} ms` : running ? progressText : t('session.pending')}`
  }), [progressText, request.body, request.method, request.url, response, running, t])
  const { reportError } = useToolSessionReport('http', session.digest, session.summary)
  useOperationRestore('http', (entry) => {
    try {
      const restored = JSON.parse(entry.inputText) as HttpRequestSpec
      openRequest({ ...restored, requestId: crypto.randomUUID(), savedId: undefined })
      succeed('notice.historyRestored')
    } catch (cause) { fail(cause) }
  })

  const responseStatus = response?.status || response?.statusText
  const responseOutput = httpResponsePaneText(response, responseTab, t('response.binary'))
  const editorText = useMemo(() => httpEditorText(responseOutput), [responseOutput])
  const findMatchCount = useMemo(
    () => (findVisible && findQuery ? scanMatches(editorText, findQuery, findOptions).count : 0),
    [findOptions, findQuery, findVisible, editorText]
  )
  const requestLanguage = resolveTextCodeEditorLanguage(request.bodyType)
  const responseStart = responseOutput.trimStart()[0]
  const responseLanguage = responseTab !== 'body' ? 'text'
    : responseStart === '{' || responseStart === '[' ? 'json'
      : responseStart === '<' ? 'xml' : resolveTextCodeEditorLanguage(response?.contentType)

  useFindShortcuts({
    active, open: openFind,
    close: findVisible ? closeFind : undefined,
    findOnly: true, exclude: '.http-request-card'
  })

  async function send(separateWindow = false) {
    if (activeExchange.current) return
    if (lockedSaved) { fail(new Error(workspaceText.locked)); return }
    if (!request.url.trim()) { fail(new HttpLocalizedError('error.url')); return }
    const next: HttpRequestSpec = {
      ...request,
      requestId: crypto.randomUUID(),
      url: request.url.trim(),
      timeoutMs: clampTimeout(request.timeoutMs)
    }
    const revision = workspaceRevision.current
    const isCurrent = () => workspaceRevision.current === revision
    const responseWindow = separateWindow ? prepareHttpResponseWindow() : undefined
    activeExchange.current = { id: next.requestId, revision }
    setRequest(next)
    setRunning(true)
    setResponse(undefined)
    try {
      const result = await httpApi.execute(next, (event) => {
        if (!isCurrent()) return
        setProgress(event.kind === 'download'
          ? { key: 'progress.download', values: { size: formatBytes(event.receivedBytes) } }
          : event.kind === 'headers' ? { raw: `HTTP ${event.status}` } : { key: 'progress.connecting' })
      })
      if (isCurrent()) {
        setResponse(result)
        if (isSuccessfulHttpStatus(result.status)) {
          succeed('notice.complete', { status: result.status })
        } else {
          const issue = result.status === 0 ? t(httpFailureKey(result.statusText)) : result.statusText || 'HTTP ' + result.status
          setNotice({ raw: issue })
          showToast({ tone: 'error', message: issue })
        }
      }
      if (responseWindow) {
        await responseWindow.show(result).catch((cause) => {
          responseWindow.close()
          if (isCurrent()) fail(cause)
        })
      }
    } catch (cause) {
      responseWindow?.close()
      if (isCurrent()) fail(cause)
    } finally {
      activeExchange.current = undefined
      setRunning(false)
    }
  }

  async function cancel() {
    const exchange = activeExchange.current
    if (!exchange) return
    try {
      const cancelled = await httpApi.cancel(exchange.id)
      if (cancelled && activeExchange.current === exchange && exchange.revision === workspaceRevision.current) succeed('notice.cancelling')
    } catch (cause) {
      if (activeExchange.current === exchange && exchange.revision === workspaceRevision.current) fail(cause)
    }
  }

  function openRequest(next: HttpRequestSpec, nextResponse?: HttpResponseData): void {
    workspaceRevision.current += 1
    setRequest(next)
    setResponse(nextResponse)
    setRequestTab('params')
    setResponseTab('body')
    findBar.close()
  }

  function createNew() {
    openRequest(emptyHttpRequest(settings.network.requestTimeoutMs, t('prompt.unnamed')))
    succeed('notice.new')
  }

  function openSaved(item: SavedHttpRequest) {
    openRequest(savedToRequest(item, request.timeoutMs, request.followRedirects, item.id), item.locked ? undefined : recordToResponse(item))
    if (item.locked) { showToast({tone:'info',message:workspaceText.locked}); return }
    succeed('notice.opened', { name: item.name })
  }

  async function openHistory(_item: HttpRequestHistory, savedId: number | undefined) {
    const revision = workspaceRevision.current
    try {
      const item = savedId === undefined ? undefined : (await httpApi.listSaved()).find(row => row.id === savedId)
      if (workspaceRevision.current !== revision) return
      if (item) openSaved(item)
      else showToast({tone:'info',message:workspaceText.historyOnly})
    } catch(cause) { fail(cause) }
  }

  async function saveRequest(name: string): Promise<void> {
    const revision = workspaceRevision.current
    const item = await httpApi.save({
      id: activeSavedId,
      name,
      folder: request.folder, profileId: request.profileId,
      method: request.method,
      url: request.url,
      params: request.params,
      headers: request.headers,
      cookies: request.cookies,
      body: request.body,
      bodyType: request.bodyType,
      responseBody: response?.bodyText ?? '',
      responseHeaders: httpResponsePaneText(response, 'headers', ''),
      responseCookies: httpResponsePaneText(response, 'cookies', '')
    })
    setSavedRevision((value) => value + 1)
    if (workspaceRevision.current === revision) {
      setRequest((current) => ({ ...current, name: item.name, savedId: item.id }))
      succeed('notice.saved', { name: item.name })
      showToast({ tone: 'success', message: t('notice.saved', { name: item.name }) })
    }
  }

  async function removeSaved() {
    if (!activeSavedId) return
    const revision = workspaceRevision.current
    const item = saved.find((value) => value.id === activeSavedId)
    if (!await dialog.confirm(t('confirm.deleteSaved', { name: item?.name ?? (request.name || t('prompt.unnamed')) }), { dangerous: true })) return
    try {
      if (currentData.current !== httpApi) return
      await httpApi.deleteSaved(activeSavedId)
      if (currentData.current !== httpApi) return
      setSavedRevision((value) => value + 1)
      if (workspaceRevision.current === revision) {
        createNew()
        succeed('notice.deleted')
      }
    } catch (cause) { if (workspaceRevision.current === revision) fail(cause) }
  }

  function importCurl(command: string) {
    const imported = parseCurl(command, request.timeoutMs)
    openRequest(imported)
    if (imported.body) setRequestTab('body')
    else if (imported.headers.length) setRequestTab('headers')
    else if (imported.cookies.length) setRequestTab('cookies')
    succeed('notice.curlImported')
  }

  async function copyCurl(raw = false) {
    try {
      if (raw) {
        if (!await dialog.confirm(workspaceText.rawCurl, { dangerous: true })) return
        await clipboardApi.writeText(buildCurl(request))
      } else {
        await clipboardApi.writeText(buildCurl({ ...request, url: safeOrigin(request.url) || 'https://example.invalid', params:[], headers:[], cookies:[], body:'', followRedirects:false }))
      }
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1_200)
      succeed('notice.curlCopied')
    } catch (cause) { fail(cause) }
  }

  async function formatBody() {
    const revision = workspaceRevision.current
    try {
      if (!request.body.trim()) return
      const body = await formatHttpBody(request.body, request.bodyType)
      if (workspaceRevision.current !== revision) return
      setRequest((current) => current.body === request.body && current.bodyType === request.bodyType ? { ...current, body } : current)
      succeed('notice.bodyFormatted')
    } catch (cause) { if (workspaceRevision.current === revision) fail(cause) }
  }

  function updateTimeout(value: number) {
    const timeoutMs = clampTimeout(value)
    setRequest({ ...request, timeoutMs })
    if (timeoutMs !== settings.network.requestTimeoutMs) {
      void saveSettings((current) => ({ ...current, network: { ...current.network, requestTimeoutMs: timeoutMs } })).catch(fail)
    }
  }

  function openFind() {
    const selection = responseEditor.current?.state.selection.main
    const selected = selection && selection.head !== selection.anchor
      ? editorText.slice(selection.from, selection.to)
      : undefined
    findBar.open()
    if (selected !== undefined) setFindQuery(selected)
  }

  function closeFind() {
    findBar.close()
    if (findVisible) responseEditor.current?.focus()
  }

  function findAround(forward: boolean) {
    if (!findQuery) return
    const view = responseEditor.current
    const selection = view?.state.selection.main
    const from = forward ? (selection?.to ?? 0) : (selection?.from ?? 0)
    const result = findNextMatchWithWrap(editorText, findQuery, findOptions, from, forward)
    if (!result) {
      findBar.notify('noMatches')
      return
    }
    if (result.wrapped) findBar.notify(forward ? 'wrappedStart' : 'wrappedEnd')
    view?.dispatch({
      selection: { anchor: result.match.start, head: result.match.end },
      effects: EditorView.scrollIntoView(result.match.start, { y: 'center' })
    })
  }

  function fail(cause: unknown) {
    showToast({ tone: 'error', message: errorText(cause, t) })
  }

  function succeed(key: HttpMessageKey, values?: MessageValues) {
    setNotice({ key, values })
  }

  return (
    <main className="utility-workbench http-workbench">
      <h1 className="visually-hidden">{t('title')}</h1>
      <ResizableColumns id="http-workspace" legacyId="http-collection" className="http-workspace-layout" defaultSizes={[230, 770]} minPaneWidths={[180, 420]}>
        <aside className="http-collection-panel">
          <header><label className="compound-field"><Search /><input aria-label={t('search.saved')} value={savedQuery} placeholder={t('search.saved')} onChange={(event) => setSavedQuery(event.target.value)} /></label><button type="button" title={t('action.new')} onClick={createNew}><Plus /></button></header>
          <div style={{display:'flex',flexDirection:'column',gap:4}}>
            <select aria-label={workspaceText.folders} value={folderFilter} onChange={e=>setFolderFilter(e.target.value)}><option value="">{workspaceText.allFolders}</option>{[...new Set(saved.map(item=>item.folder||'').filter(Boolean))].map(folder=><option key={folder}>{folder}</option>)}</select>
            <select aria-label={workspaceText.environment} value={request.profileId||''} onChange={e=>setRequest({...request,profileId:e.target.value||undefined})}><option value="">{workspaceText.noEnvironment}</option>{profiles.map(profile=><option key={profile.id} value={profile.id}>{profile.name}</option>)}</select>
            <button type="button" onClick={()=>setProfileOpen(true)}>{workspaceText.manage}</button>
            <input aria-label={workspaceText.folder} placeholder={workspaceText.folder} value={request.folder||''} onChange={e=>setRequest({...request,folder:e.target.value})}/>
            <label><input type="checkbox" checked={request.privateMode||false} onChange={e=>setRequest({...request,privateMode:e.target.checked})}/>{workspaceText.privateMode}</label>
            <small>{lockedSaved ? workspaceText.locked : workspaceText.historyOnly}</small><button type="button" title={workspaceText.rawCurl} onClick={()=>void copyCurl(true)}>cURL (raw)</button>
            {saved.length ? saved.filter(item=>!folderFilter || item.folder===folderFilter).map((item) => <button className={item.id === activeSavedId ? 'http-saved-request http-saved-request--active' : 'http-saved-request'} type="button" key={item.id} onClick={() => openSaved(item)}><strong>{item.name}</strong><span><em>{item.method}</em>{item.locked ? '🔒' : item.folder || ''}</span></button>) : <p>{t('saved.empty')}</p>}</div>
          <footer><button type="button" title={t('action.history')} onClick={(event) => { event.currentTarget.focus(); setHistoryOpen(true) }}><History /></button><button type="button" title={t('action.importCurl')} onClick={(event) => { event.currentTarget.focus(); setCurlOpen(true) }}><FileInput /></button><button type="button" title={workspaceText.safeCurl} onClick={() => void copyCurl()}>{copied ? <Clipboard /> : <Code2 />}</button><button type="button" title={t('action.save')} disabled={lockedSaved} onClick={(event) => { event.currentTarget.focus(); setSaveOpen(true) }}><Save /></button><button type="button" title={t('action.delete')} disabled={!activeSavedId} onClick={() => void removeSaved()}><Trash2 /></button></footer>
        </aside>
        <section className="http-editor-grid" data-pane-layout={stacked ? 'stacked' : 'side-by-side'}>
          <div className="http-url-line">
            <select aria-label={t('aria.method')} value={request.method} onChange={(event) => setRequest({ ...request, method: event.target.value as HttpMethod })}>{['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((item) => <option key={item}>{item}</option>)}</select>
            <input aria-label="URL" value={request.url} placeholder="https://api.example.com" spellCheck={false} onChange={(event) => setRequest({ ...request, url: event.target.value })} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && !running) void send() }} />
            <div className="http-timeout compound-field" title={t('option.timeoutHint')}>
              <button type="button" aria-label={t('option.follow')} aria-pressed={false} title={workspaceText.redirects} disabled><Clock3 size={13} /></button>
              <input type="number" aria-label={t('aria.timeout')} min="1000" max="120000" step="1000" value={Number.isFinite(request.timeoutMs) ? request.timeoutMs : ''}
                onChange={(event) => setRequest({ ...request, timeoutMs: event.target.valueAsNumber })} onBlur={() => updateTimeout(request.timeoutMs)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                  event.preventDefault()
                  updateTimeout(request.timeoutMs)
                  if (!running) void send()
                }} />
              <span>ms</span>
            </div>
            <span className="http-url-space" data-tauri-drag-region />
            <button type="button" aria-label={t('action.sendWindow')} title={t('action.sendWindow')} disabled={running} onClick={() => void send(true)}><ExternalLink /></button>
            {running ? <button className="primary-button http-stop" type="button" onClick={() => void cancel()}><Square />{t('action.stop')}</button> : <button className="primary-button" type="button" onClick={() => void send()}><Send />{t('action.send')}</button>}
          </div>
          <section className="http-request-card">
            <header>
              <ToolTabs<RequestTab> label={t('title')} active={requestTab} onChange={setRequestTab}
                labels={{ params: t('tab.params'), headers: t('tab.headers'), cookies: t('tab.cookies'), body: t('tab.body') }} />
              {activeSavedId && <span>{request.name}</span>}
            </header>
            {requestTab === 'params' && <EntryEditor values={request.params} onChange={(params) => setRequest({ ...request, params })} />}
            {requestTab === 'headers' && <EntryEditor values={request.headers} onChange={(headers) => setRequest({ ...request, headers })} />}
            {requestTab === 'cookies' && <CookieEditor values={request.cookies} onChange={(cookies) => setRequest({ ...request, cookies })} />}
            {requestTab === 'body' && <div className="http-body-pane" onKeyDown={(event) => { if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') { event.preventDefault(); void formatBody() } }}><header><select aria-label={t('aria.bodyType')} value={request.bodyType} onChange={(event) => setRequest({ ...request, bodyType: event.target.value })}>
              {!bodyTypes.includes(request.bodyType) && <option>{request.bodyType}</option>}
              {bodyTypes.map((type) => <option key={type}>{type}</option>)}
            </select><button type="button" disabled={!request.body.trim()} onClick={() => void formatBody()}><Braces />{t('action.format')}</button><button type="button" disabled={!request.body} onClick={() => setRequest({ ...request, body: '' })}><Eraser />{t('action.clear')}</button></header><CodeEditor ariaLabel={t('aria.requestBody')} value={request.body} language={requestLanguage} onChange={(body) => setRequest({ ...request, body })} className="utility-code-editor text-code-editor" /></div>}
          </section>
          <section className="http-response-card">
            <header>
              <ToolTabs<HttpResponsePane> label={t('aria.response')} active={responseTab} onChange={setResponseTab}
                labels={{ body: t('tab.responseBody'), headers: t('tab.responseHeaders'), cookies: t('tab.responseCookies') }} />
              {response && (
                <div className="http-response-meta">
                  {responseStatus && <>
                    <span className={isSuccessfulHttpStatus(response.status) ? 'http-status http-status--ok' : 'http-status http-status--error'}
                      title={response.statusText}>{responseStatus}</span>
                    <span title={formatBytes(response.sizeBytes)}>{response.durationMs} ms{response.truncated ? ` · ${t('response.truncated')}` : ''}</span>
                  </>}
                  <SendToolText source="http" value={responseOutput} />
                  <button type="button" aria-label={t('action.openResponse')} title={t('action.openResponse')}
                    onClick={() => void openHttpResponseWindow(response).catch(fail)}><ExternalLink /></button>
                  <button type="button" aria-label={t('action.find')} title={t('action.find')}
                    onClick={findVisible ? closeFind : openFind}><Search /></button>
                  <button type="button" aria-label={t('action.copyResponse')} title={t('action.copyResponse')}
                    onClick={() => void clipboardApi.writeText(responseOutput).catch(fail)}><Copy /></button>
                </div>
              )}
              <PaneLayoutButton stacked={stacked} onChange={setStacked} iconOnly />
            </header>
            {findVisible && (
              <FindReplaceBar className="http-find" focusRequest={findBar.focusRequest}
                findText={findQuery} options={findOptions} matchCount={findMatchCount}
                onFindTextChange={setFindQuery}
                onOptionsChange={setFindOptions}
                onFind={findAround} onClose={closeFind} />
            )}
            <CodeEditor ariaLabel={t('aria.response')} placeholder={response ? undefined : t('response.empty')} value={editorText} language={responseLanguage} readOnly className="utility-code-editor text-code-editor" searchQuery={findVisible ? findQuery : ''} searchOptions={findOptions} onReady={(view) => { responseEditor.current = view }} />
          </section>
        </section>
      </ResizableColumns>
      <span className="visually-hidden" role="status">{running ? progressText : noticeText}</span>
      {profileOpen && <HttpProfileDialog api={httpApi} profiles={profiles} onClose={()=>setProfileOpen(false)} onChange={()=>setProfileRevision(v=>v+1)} />}
      {saveOpen && <SaveRequestDialog initialName={request.name || t('prompt.unnamed')} onClose={() => setSaveOpen(false)} onSave={saveRequest} />}
      {historyOpen && <HttpHistoryDialog key={workspace?.key} httpApi={httpApi} importRevision={importRevision} onClose={() => setHistoryOpen(false)} onApply={(item,id)=>void openHistory(item,id)} />}
      {curlOpen && <CurlImportDialog onClose={() => setCurlOpen(false)} onImport={importCurl} />}
      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
    </main>
  )
}

function EntryEditor({ values, onChange }: { values: HttpEntry[]; onChange: (values: HttpEntry[]) => void }) {
  const { t } = useLocalizedMessages(httpMessages)
  function update(id: string, patch: Partial<HttpEntry>) { onChange(values.map((item) => item.id === id ? { ...item, ...patch } : item)) }
  const add = () => onChange([...values, entry()])
  return (
    <div className="http-entry-editor">
      <header>
        <span /><span>{t('editor.name')}</span><span>{t('editor.value')}</span>
        <button type="button" aria-label={t('editor.add')} title={t('editor.add')} onClick={add}><Plus /></button>
      </header>
      {values.map((item) => (
        <div key={item.id}>
          <input type="checkbox" aria-label={t('editor.enabled')} checked={item.enabled}
            onChange={(event) => update(item.id, { enabled: event.target.checked })} />
          {(['name', 'value'] as const).map((key) => (
            <input key={key} value={item[key]} aria-label={t(`editor.${key}`)} placeholder={t(`editor.${key}`)}
              onChange={(event) => update(item.id, { [key]: event.target.value })} />
          ))}
          <button type="button" aria-label={t('editor.remove')} title={t('editor.remove')}
            onClick={() => onChange(values.filter((value) => value.id !== item.id))}><X /></button>
        </div>
      ))}
      {!values.length && <button className="http-add-first" type="button" onClick={add}><Plus />{t('editor.add')}</button>}
    </div>
  )
}

function CookieEditor({ values, onChange }: { values: HttpCookieEntry[]; onChange: (values: HttpCookieEntry[]) => void }) {
  const { t } = useLocalizedMessages(httpMessages)
  const fields = ['name', 'value', 'domain', 'path', 'expires'] as const
  const labels = { name: t('editor.name'), value: t('editor.value'), domain: 'Domain', path: 'Path', expires: 'Expires' }
  function update(id: string, patch: Partial<HttpCookieEntry>) {
    onChange(values.map((item) => item.id === id ? { ...item, ...patch } : item))
  }
  const add = () => onChange([...values, cookie()])
  return (
    <div className="http-cookie-editor">
      <header>
        <span />{fields.map((key) => <span key={key}>{labels[key]}</span>)}
        <button type="button" aria-label={t('editor.addCookie')} title={t('editor.addCookie')} onClick={add}><Plus /></button>
      </header>
      {values.map((item) => (
        <div key={item.id}>
          <input type="checkbox" aria-label={t('editor.enabled')} checked={item.enabled}
            onChange={(event) => update(item.id, { enabled: event.target.checked })} />
          {fields.map((key) => (
            <label key={key}>
              <span>{labels[key]}</span>
              <input aria-label={labels[key]} value={item[key]} placeholder={labels[key]} onChange={(event) => update(item.id, { [key]: event.target.value })} />
            </label>
          ))}
          <button type="button" aria-label={t('editor.removeCookie')} title={t('editor.removeCookie')}
            onClick={() => onChange(values.filter((value) => value.id !== item.id))}><X /></button>
        </div>
      ))}
      {!values.length && <button className="http-add-first" type="button" onClick={add}><Plus />{t('editor.addCookie')}</button>}
    </div>
  )
}

function localize(notice: HttpNotice, t: (key: HttpMessageKey, values?: MessageValues) => string): string {
  return 'raw' in notice ? notice.raw : t(notice.key, notice.values)
}

function errorText(cause: unknown, t: (key: HttpMessageKey, values?: MessageValues) => string): string {
  if (cause instanceof HttpLocalizedError) return t(cause.key, cause.values)
  if (cause instanceof HttpToolError) return t(`error.${cause.code}`, cause.values)
  return cause instanceof Error ? cause.message : String(cause)
}

function savedToRequest(item: SavedHttpRequest, timeoutMs: number, followRedirects: boolean, savedId?: number): HttpRequestSpec {
  return {
    requestId: crypto.randomUUID(),
    savedId,
    name: item.name,
    folder: item.folder, profileId: item.profileId,
    method: item.method,
    url: item.url,
    params: item.params,
    headers: item.headers,
    cookies: item.cookies,
    body: item.body,
    bodyType: item.bodyType,
    timeoutMs,
    followRedirects
  }
}

function httpFailureKey(statusText: string | undefined): HttpMessageKey {
  if (statusText === 'ABORTED' || statusText === 'TIMEOUT' || statusText === 'NETWORK' || statusText === 'INVALID_REQUEST' || statusText === 'RESPONSE_TOO_LARGE') {
    return `error.${statusText}`
  }
  return 'error.NETWORK'
}

function clampTimeout(value: number) { return Math.max(1_000, Math.min(120_000, Number.isFinite(value) ? Math.round(value) : 30_000)) }
function formatBytes(value: number) { return value < 1024 ? `${value} B` : value < 1024 ** 2 ? `${(value / 1024).toFixed(1)} KiB` : `${(value / 1024 ** 2).toFixed(2)} MiB` }
