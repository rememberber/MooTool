import { json } from '@codemirror/lang-json'
import { EditorView } from '@codemirror/view'
import { useEffect, useRef, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { getHttpResponseSnapshot } from '../../platform/api/httpResponseWindowApi'
import type { HttpResponseData } from '../../platform/contracts/http'
import { CodeEditor } from '../../shared/CodeEditor'
import { errorMessage } from '../../shared/errors'
import { defaultFindReplaceOptions, findNextMatchWithWrap } from '../../shared/findReplace'
import { httpMessages } from './httpMessages'
import { httpResponsePaneText, type HttpResponsePane } from './httpTools'

const jsonLanguage = json()

export function HttpResponseWindow() {
  const { t } = useLocalizedMessages(httpMessages)
  const [snapshot, setSnapshot] = useState<HttpResponseData | null | undefined>()
  const [pane, setPane] = useState<HttpResponsePane>('body')
  const [find, setFind] = useState('')
  const [error, setError] = useState('')
  const editor = useRef<EditorView | undefined>(undefined)
  const text = httpResponsePaneText(snapshot ?? undefined, pane, t('response.binary'))
  const paneLabel = { body: t('tab.responseBody'), headers: t('tab.responseHeaders'), cookies: t('tab.responseCookies') }
  const language = pane === 'body' && text.length <= 1_000_000 && /^\s*[[{]/.test(text) ? jsonLanguage : undefined

  useEffect(() => {
    document.title = 'HTTP Response'
    let cancelled = false
    void getHttpResponseSnapshot().then((response) => {
      if (!cancelled) setSnapshot(response)
    }).catch((cause: unknown) => {
      if (!cancelled) {
        setSnapshot(null)
        setError(errorMessage(cause, 'http.response-window.read'))
      }
    })
    return () => { cancelled = true }
  }, [])

  function findNext(): void {
    const view = editor.current
    if (!find || !view) return
    const result = findNextMatchWithWrap(text, find, defaultFindReplaceOptions, view.state.selection.main.to, true)
    if (!result?.match) return
    view.dispatch({
      selection: { anchor: result.match.start, head: result.match.end },
      effects: EditorView.scrollIntoView(result.match.start, { y: 'center' })
    })
  }

  async function copy(): Promise<void> {
    try {
      await clipboardApi.writeText(text)
      setError('')
    } catch (cause) {
      setError(errorMessage(cause, 'http.response-window.copy'))
    }
  }

  return (
    <section className="http-response-window">
      <header>
        <strong>{snapshot?.finalUrl || t(snapshot === undefined ? 'response.windowLoading' : 'response.empty')}</strong>
        {snapshot && (snapshot.status || snapshot.statusText) ? <span>{[snapshot.status || undefined, snapshot.statusText].filter(Boolean).join(' ')} · {snapshot.durationMs} ms</span> : null}
        {error && <span role="alert">{error}</span>}
      </header>
      <div className="http-response-window__tabs" role="tablist">
        {(['body', 'headers', 'cookies'] as const).map((id) => (
          <button key={id} type="button" role="tab" aria-selected={pane === id} onClick={() => setPane(id)}>{paneLabel[id]}</button>
        ))}
      </div>
      <div className="http-response-window__actions">
        <input aria-label={t('find.placeholder')} placeholder={t('find.placeholder')} value={find} onChange={(event) => setFind(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') findNext() }} />
        <button className="toolbar-button" type="button" disabled={!find || !text} onClick={findNext}>{t('action.find')}</button>
        <button className="toolbar-button" type="button" disabled={!text} onClick={() => void copy()}>{t('action.copyResponse')}</button>
      </div>
      <CodeEditor ariaLabel={paneLabel[pane]} value={text} readOnly language={language} className="utility-code-editor" searchQuery={find} onReady={(view) => { editor.current = view }} />
    </section>
  )
}
