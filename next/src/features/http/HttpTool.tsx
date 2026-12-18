import { SendToolText } from '@/shared/components/SendToolText'
import { ExternalLink, Braces, Clock3, Code2, Copy, FileInput, History, Plus, Save, Search, Send, Square, Trash2, X } from 'lucide-react'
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
import { httpMethods, type HttpCookieEntry, type HttpRequestDraft, type HttpRequestHistory, type HttpResponseResult, type KeyValueEntry, type SavedHttpRequest } from '@/shared/contracts/network'
import { useToolActions } from '@/shared/hooks/useToolActions'
import { useDesktopDialog } from '@/shared/feedback/DesktopDialogProvider'
import { useI18n } from '@/shared/i18n/I18nProvider'
import { useSettings } from '@/features/settings/SettingsProvider'
import { cookie, emptyHttpRequest, entry, parseCurlCommand, toCurlCommand } from './httpTools'

type RequestTab = 'params' | 'headers' | 'cookies' | 'body'
type ResponseTab = 'body' | 'headers' | 'cookies'

export function HttpTool() {
  const { t } = useI18n()
  const { settings, updateSettings } = useSettings()
  const actions = useToolActions('http')
  const desktopDialog = useDesktopDialog()
  const [saved, setSaved] = useState<SavedHttpRequest[]>([])
  const [search, setSearch] = useState('')
  const [request, setRequest] = useState<HttpRequestDraft>(() => emptyHttpRequest(t('http.untitled')))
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
  useEffect(() => { const timer = window.setTimeout(() => { void loadSaved() }, 100); return () => window.clearTimeout(timer) }, [loadSaved])
  useEffect(() => { setTimeoutMs(settings.network.requestTimeoutMs) }, [settings.network.requestTimeoutMs])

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

  function openSaved(item: SavedHttpRequest): void {
    setRequest(item)
    setResponse({ requestId: 'saved', ok: true, status: 0, statusText: '', url: item.url, durationMs: 0, body: item.responseBody, headers: item.responseHeaders, cookies: item.responseCookies })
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
      const result = await window.mootool.sendHttpRequest({ requestId: activeRequestId.current, request, timeoutMs: nextTimeout })
      setResponse(result)
      if (separateWindow) await window.mootool.openHttpResponseWindow(result)
      if (!result.ok) actions.toast.error(result.statusText || t(`http.error.${result.errorCode ?? 'NETWORK'}` as 'http.error.NETWORK'))
    } catch (error) { actions.reportError(error) } finally { setSending(false) }
  }

  async function stopRequest(): Promise<void> {
    await window.mootool.cancelNetworkRequest(activeRequestId.current)
    setSending(false)
  }

  async function saveRequest(): Promise<void> {
    const name = saveName.trim()
    if (!name) return
    try {
      const next = await window.mootool.saveHttpRequest({ ...request, name }, response ?? undefined)
      setRequest(next)
      await loadSaved()
      setSaveOpen(false)
      actions.toast.success(t('common.saved'))
    } catch (error) { actions.reportError(error) }
  }

  async function deleteRequest(): Promise<void> {
    if (!request.id || !await desktopDialog.confirm(t('http.confirmDelete'), { confirmLabel: t('common.action.delete'), danger: true })) return
    try { await window.mootool.deleteHttpRequest(request.id); setRequest(emptyHttpRequest(t('http.untitled'))); setResponse(null); await loadSaved() } catch (error) { actions.reportError(error) }
  }

  function importCurl(): void {
    if (!curlValue.trim()) return
    try {
      setRequest(parseCurlCommand(curlValue))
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
          <header><div className="compact-search"><Search size={13} /><input value={search} aria-label={t('common.search')} placeholder={t('common.search')} onChange={(event) => setSearch(event.target.value)} /></div><button className="icon-button" type="button" aria-label={t('common.new')} onClick={() => { setRequest(emptyHttpRequest(t('http.untitled'))); setResponse(null) }}><Plus size={14} /></button></header>
          <div className="http-saved-list">{saved.length === 0 ? <div className="history-empty">{t('http.savedEmpty')}</div> : saved.map((item) => <button className={item.id === request.id ? 'http-saved-item http-saved-item--active' : 'http-saved-item'} type="button" key={item.id} onClick={() => openSaved(item)}><strong>{item.name}</strong><span><em>{item.method}</em>{item.url || t('http.noUrl')}</span></button>)}</div>
          <footer><button className="icon-button" type="button" aria-label={t('common.action.history')} onClick={() => setHistoryOpen(true)}><History size={14} /></button><button className="icon-button" type="button" aria-label={t('http.importCurl')} onClick={() => setCurlOpen(true)}><FileInput size={14} /></button><button className="icon-button" type="button" aria-label={t('http.copyCurl')} onClick={() => { void actions.copy(toCurlCommand(request)) }}><Code2 size={14} /></button><button className="icon-button" type="button" aria-label={t('common.save')} onClick={() => { setSaveName(request.name || t('http.untitled')); setSaveOpen(true) }}><Save size={14} /></button><button className="icon-button icon-button--danger" type="button" disabled={!request.id} aria-label={t('common.action.delete')} onClick={() => { void deleteRequest() }}><Trash2 size={14} /></button></footer>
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
      <HttpHistoryDialog open={historyOpen} onClose={() => setHistoryOpen(false)} onApply={(item) => { setRequest(item); setResponse({ requestId: 'history', ok: item.status.startsWith('2'), status: Number(item.status.split(' ')[0]) || 0, statusText: item.status, url: item.url, durationMs: item.costTime, body: item.responseBody, headers: item.responseHeaders, cookies: item.responseCookies }) }} />
      <Dialog title={t('http.saveName')} open={saveOpen} width={420} onClose={() => setSaveOpen(false)} footer={<><button className="dialog-button" type="button" onClick={() => setSaveOpen(false)}>{t('common.cancel')}</button><button className="dialog-button dialog-button--primary" type="button" disabled={!saveName.trim()} onClick={() => { void saveRequest() }}><Save size={14} />{t('common.save')}</button></>}><label className="vault-new-field"><span>{t('http.saveName')}</span><input autoFocus value={saveName} onChange={(event) => setSaveName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && saveName.trim()) void saveRequest() }} /></label></Dialog>
      <Dialog title={t('http.importCurl')} open={curlOpen} width={720} onClose={() => setCurlOpen(false)} footer={<><button className="dialog-button" type="button" onClick={() => setCurlOpen(false)}>{t('common.cancel')}</button><button className="dialog-button dialog-button--primary" type="button" disabled={!curlValue.trim()} onClick={importCurl}><FileInput size={14} />{t('common.import')}</button></>}><label className="dialog-editor-label"><span>{t('http.curlPrompt')}</span><textarea autoFocus value={curlValue} spellCheck={false} onChange={(event) => setCurlValue(event.target.value)} /></label></Dialog>
    </section>
  )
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

function HttpHistoryDialog({ open, onClose, onApply }: { open: boolean; onClose: () => void; onApply: (item: HttpRequestHistory) => void }) {
  const { t } = useI18n()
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
  return <Dialog title={t('http.history')} open={open} width={820} onClose={onClose} footer={<button className="dialog-button dialog-button--danger" type="button" disabled={!items.length} onClick={() => { void clearAll() }}><Trash2 size={14} />{t('history.clearAll')}</button>}><div className="history-search"><Search size={14} /><input value={query} placeholder={t('history.search')} onChange={(event) => setQuery(event.target.value)} /></div><div className="http-history-list">{items.length === 0 ? <div className="history-empty">{t('history.empty')}</div> : items.map((item) => <article key={item.id}><button type="button" onClick={() => { onApply(item); onClose() }}><strong><em>{item.method}</em>{item.title || item.url}</strong><span>{item.status} · {item.costTime} ms · {item.createTime}</span><p>{item.url}</p></button><button className="icon-button" type="button" aria-label={t('history.delete')} onClick={() => { void window.mootool.deleteHttpHistory(item.id).then(load) }}><Trash2 size={13} /></button></article>)}</div></Dialog>
}
