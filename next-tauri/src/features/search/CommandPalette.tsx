import { html } from '@codemirror/lang-html'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { ArrowLeft, Copy, FileInput, History, Save, Search, Star, WandSparkles, X } from 'lucide-react'
import { Fragment, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { homeTool, navigationToolCatalog, type ToolId } from '../../app/toolCatalog'
import { useI18n } from '../../app/i18n'
import { useLocalizedMessages, type LocalizedMessageKey } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { importCommandResult, queuePreviewFileImport, type ImportedFileTool } from '../../platform/api/externalFilesApi'
import { localDataApi } from '../../platform/api/localDataApi'
import { userFilesApi } from '../../platform/api/userFilesApi'
import { vaultApi } from '../../platform/api/vaultApi'
import { CodeEditor } from '../../shared/CodeEditor'
import { useSettings } from '../settings/SettingsProvider'
import { commandActions, runCommandAction, searchCommandActions, type CommandAction, type CommandActionMatch } from './commandActions'
import { commandPaletteMessages } from './commandPaletteMessages'
import {
  commandFileExtensions,
  commandImportTarget,
  commandNoteSyntax,
  commandOutputFormat,
  loadCommandPaletteState,
  orderedCommandActions,
  saveCommandPaletteState,
  syncTrayQuickActions,
  uniqueSnippetPath,
  updateCommandPaletteState,
  type CommandActionId,
  type CommandFileFormat,
  type CommandPaletteOperation,
  type CommandPaletteState,
  type CommandSection
} from './commandPaletteState'

interface CommandPaletteProps {
  open: boolean
  actionRequest?: { actionId: CommandActionId; sequence: number } | null
  onClose(): void
  onOpenTool(toolId: ToolId): void
  onOpenImportedTool(toolId: ImportedFileTool): void
  onOpenHistory(): void
}

type PaletteMessageKey = LocalizedMessageKey<typeof commandPaletteMessages>
type Result =
  | { kind: 'tool'; id: ToolId; label: string; detail: string; section?: 'tools' }
  | { kind: 'action'; match: CommandActionMatch; label: string; detail: string; section?: CommandSection }

const previewLanguages = { text: undefined, json: json(), html: html(), markdown: markdown() }

export function CommandPalette({ open, actionRequest = null, onClose, onOpenTool, onOpenImportedTool, onOpenHistory }: CommandPaletteProps) {
  const { t: shell, toolTitle, groupTitle } = useI18n()
  const { t } = useLocalizedMessages(commandPaletteMessages)
  const { settings } = useSettings()
  const inputRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLElement>(null)
  const copyRef = useRef<HTMLButtonElement>(null)
  const revision = useRef(0)
  const running = useRef(false)
  const requestedSelection = useRef<CommandActionId | undefined>(undefined)
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [preferences, setPreferences] = useState<CommandPaletteState>(loadCommandPaletteState)
  const [preview, setPreview] = useState<{ actionId: CommandActionId; title: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState('')
  const [fileFormat, setFileFormat] = useState<CommandFileFormat>('text')
  const [error, setError] = useState('')
  const [preferenceError, setPreferenceError] = useState('')
  const handledRequest = useRef(0)
  const runRequestedAction = useEffectEvent((action: CommandAction) => { void chooseAction({ action }, true) })

  const results = useMemo(() => {
    const tools = matchingTools(query, toolTitle, groupTitle)
    const actions = searchCommandActions(query, (action) => t(action.titleKey))
    if (!query.trim()) {
      return [
        ...orderedCommandActions(preferences).map((item) => actionResult(commandActions.find((action) => action.id === item.actionId)!, t, item.section)),
        ...tools.map((tool) => ({ ...tool, section: 'tools' as const }))
      ]
    }
    if (actions.some((match) => match.argument !== undefined)) return actions.map((match) => actionResult(match.action, t, undefined, match.argument))
    return [...tools, ...actions.map((match) => actionResult(match.action, t))]
  }, [groupTitle, preferences, query, t, toolTitle])

  useLayoutEffect(() => {
    if (!open) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    requestedSelection.current = undefined
    setBusy(false)
    setQuery('')
    setSelectedIndex(0)
    setPreview(null)
    setError('')
    setCopied(false)
    setSaved('')
    setPreferenceError('')
    setPreferences(loadCommandPaletteState())
    return () => {
      revision.current += 1
      running.current = false
      if (opener?.isConnected) opener.focus({ preventScroll: true })
    }
  }, [open])

  useEffect(() => {
    setSelectedIndex((current) => Math.min(current, Math.max(results.length - 1, 0)))
  }, [results.length])

  useLayoutEffect(() => {
    if (!requestedSelection.current) return
    const index = results.findIndex((item) => item.kind === 'action' && item.match.action.id === requestedSelection.current)
    if (index >= 0) {
      setSelectedIndex(index)
      requestedSelection.current = undefined
    }
  }, [results])

  useLayoutEffect(() => {
    if (open) (preview ? copyRef.current : inputRef.current)?.focus({ preventScroll: true })
  }, [open, preview])

  useEffect(() => {
    if (open && !preview) dialogRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [open, preview, selectedIndex, results])

  useEffect(() => {
    if (!open || !actionRequest || handledRequest.current === actionRequest.sequence) return
    handledRequest.current = actionRequest.sequence
    const action = commandActions.find((item) => item.id === actionRequest.actionId)
    if (!action) return
    runRequestedAction(action)
  }, [actionRequest, open])

  if (!open) return null

  const selected = results[selectedIndex]
  const selectedActionId = preview?.actionId ?? (selected?.kind === 'action' ? selected.match.action.id : null)
  const pinned = selectedActionId !== null && preferences.pinnedActionIds.includes(selectedActionId)

  function applyPreference(operation: CommandPaletteOperation): void {
    requestedSelection.current = operation.type === 'clear-recent'
      ? selectedActionId ?? undefined
      : operation.actionId
    try {
      const next = updateCommandPaletteState(loadCommandPaletteState(), operation)
      saveCommandPaletteState(next)
      setPreferences(next)
      setPreferenceError('')
      void syncTrayQuickActions(next, (id) => {
        const action = commandActions.find((item) => item.id === id)
        return action ? t(action.titleKey) : id
      }).catch(() => setPreferenceError(t('preferencesFailed')))
    } catch {
      setPreferenceError(t('preferencesFailed'))
    }
  }

  function chooseTool(toolId: ToolId): void {
    onOpenTool(toolId)
    closePalette()
  }

  function invalidate(): void {
    revision.current += 1
    running.current = false
    setBusy(false)
  }

  function closePalette(): void {
    invalidate()
    onClose()
  }

  function back(): void {
    invalidate()
    if (preview) {
      const index = results.findIndex((item) => item.kind === 'action' && item.match.action.id === preview.actionId)
      setSelectedIndex(Math.max(0, index))
    }
    setPreview(null)
    setError('')
    setCopied(false)
    setSaved('')
  }

  function beginRequest(replace = false): number | undefined {
    if (running.current && !replace) return
    running.current = true
    setBusy(true)
    setError('')
    setCopied(false)
    setSaved('')
    return ++revision.current
  }

  function finishRequest(request: number): void {
    if (revision.current === request) {
      running.current = false
      setBusy(false)
    }
  }

  async function chooseAction(match: CommandActionMatch, replace = false): Promise<void> {
    const request = beginRequest(replace)
    if (request === undefined) return
    if (replace) {
      requestedSelection.current = match.action.id
      setQuery(match.action.aliases[0])
      setPreview(null)
    }
    try {
      const text = await runCommandAction(match, readClipboardText, readClipboardHtml, Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
      if (revision.current !== request) return
      setFileFormat(commandOutputFormat(match.action.id))
      setPreview({ actionId: match.action.id, title: t(match.action.titleKey), text })
      applyPreference({ type: 'record', actionId: match.action.id })
    } catch (cause) {
      if (revision.current === request) setError(actionError(cause, t))
    } finally {
      finishRequest(request)
    }
  }

  async function importResult(): Promise<void> {
    if (!preview) return
    const request = beginRequest()
    if (request === undefined) return
    try {
      if (preview.text.length > 1_000_000) throw new Error('importFailed')
      const tool = commandImportTarget(preview.actionId)
      const syntax = commandNoteSyntax(preview.actionId)
      if (window.__TAURI_INTERNALS__) {
        await importCommandResult(tool === 'json'
          ? { kind: tool, content: preview.text }
          : { kind: tool, title: preview.title, content: preview.text, syntax })
      } else if (tool === 'json') {
        JSON.parse(preview.text)
        const snapshot = await vaultApi.snapshot()
        if (revision.current !== request) return
        if (!snapshot.rootPath) throw new Error('importFailed')
        const saved = await vaultApi.save({
          relativePath: uniqueSnippetPath(snapshot.files.map((file) => file.relativePath)),
          content: preview.text,
          expectedFingerprint: null
        })
        if (revision.current === request) queuePreviewFileImport(tool, saved.relativePath)
      } else {
        const created = await localDataApi.createNote({
          title: preview.title,
          parentPath: '',
          fontName: settings.editor.quickNoteFontName,
          fontSize: settings.editor.quickNoteFontSize,
          lineWrap: settings.editor.softWrap
        })
        const saved = await localDataApi.saveNote({ ...created, content: preview.text, syntax })
        if (revision.current === request) queuePreviewFileImport(tool, saved.relativePath)
      }
      if (revision.current !== request) return
      onOpenImportedTool(tool)
      closePalette()
    } catch {
      if (revision.current === request) setError(t('importFailed'))
    } finally {
      finishRequest(request)
    }
  }

  async function saveResult(): Promise<void> {
    if (!preview || running.current) return
    if (fileFormat === 'json') {
      try { JSON.parse(preview.text) } catch { setError(t('invalidJsonSave')); return }
    }
    if (preview.text.length > 20 * 1024 * 1024) { setError(t('saveFailed')); return }
    const request = beginRequest()
    if (request === undefined) return
    try {
      const path = await userFilesApi.exportText(`clipboard.${commandFileExtensions[fileFormat]}`, preview.text)
      if (path && revision.current === request) setSaved(path)
    } catch {
      if (revision.current === request) setError(t('saveFailed'))
    } finally {
      finishRequest(request)
    }
  }

  async function copyResult(): Promise<void> {
    if (!preview) return
    const request = beginRequest()
    if (request === undefined) return
    try {
      await clipboardApi.writeText(preview.text)
      if (revision.current === request) setCopied(true)
    } catch {
      if (revision.current === request) setError(t('copyFailed'))
    } finally {
      finishRequest(request)
    }
  }

  function choose(result: Result): void {
    if (result.kind === 'tool') chooseTool(result.id)
    else void chooseAction(result.match)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>): void {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (preview) back()
      else closePalette()
    } else if (event.key === 'Tab') {
      const controls = dialogRef.current?.querySelectorAll<HTMLElement>('input, select:not(:disabled), button:not(:disabled):not([tabindex="-1"]), .cm-content[tabindex="0"]')
      const first = controls?.[0]
      const last = controls?.[controls.length - 1]
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
        event.preventDefault()
        const next = event.shiftKey ? last : first
        next?.focus()
      }
    } else if (event.key === 'Enter' && event.target === copyRef.current) {
      event.preventDefault()
      if (!event.repeat) void copyResult()
    } else if (!preview && event.target === inputRef.current) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const offset = event.key === 'ArrowDown' ? 1 : -1
        setSelectedIndex((index) => Math.max(0, Math.min(index + offset, results.length - 1)))
      } else if (event.key === 'Enter') {
        event.preventDefault()
        if (!event.repeat && results[selectedIndex]) choose(results[selectedIndex])
      }
    }
  }

  return createPortal(
    <div className="command-palette-backdrop" role="presentation" onMouseDown={closePalette}>
      <section ref={dialogRef} className="command-palette" role="dialog" aria-modal="true" aria-label={shell('shell.search')} aria-busy={busy}
        onKeyDown={handleKeyDown} onMouseDown={(event) => event.stopPropagation()}>
        <div className="command-palette__search">
          {preview ? <button className="icon-button" type="button" aria-label={t('back')} onClick={back}><ArrowLeft /></button> : <Search aria-hidden="true" />}
          {preview ? <strong>{preview.title}</strong> : (
            <input
              ref={inputRef}
              value={query}
              placeholder={shell('shell.search')}
              aria-label={shell('shell.search')}
              role="combobox" aria-expanded="true" aria-autocomplete="list"
              aria-controls="command-palette-results"
              aria-activedescendant={results[selectedIndex] ? resultId(results[selectedIndex]) : undefined}
              onChange={(event) => {
                invalidate()
                requestedSelection.current = undefined
                setQuery(event.target.value)
                setSelectedIndex(0)
                setError('')
              }}
            />
          )}
          {!preview && <button className="icon-button" type="button" aria-label={shell('shell.history')} title={shell('shell.history')} onClick={() => { invalidate(); onOpenHistory() }}><History /></button>}
          <button className="icon-button" type="button" aria-label={shell('settings.close')} onClick={closePalette}><X /></button>
        </div>
        {preview ? (
          <div className="command-palette__preview">
            <CodeEditor className="command-palette__code" ariaLabel={t('preview')} readOnly value={preview.text}
              language={previewLanguages[commandOutputFormat(preview.actionId)]} />
            <div className="command-palette__preview-actions">
              <span role="status" title={saved}>{copied ? t('copied') : saved ? t('saved') : ''}</span>
              <button ref={copyRef} className="tool-dialog-command" type="button" aria-disabled={busy} onClick={() => void copyResult()}><Copy />{t('copy')}</button>
              <button className="tool-dialog-command" type="button" disabled={busy} onClick={() => void importResult()}><FileInput />{t(commandImportTarget(preview.actionId) === 'json' ? 'importJson' : 'importNote')}</button>
              <div className="command-palette__export">
                <select aria-label={t('fileFormat')} value={fileFormat} disabled={busy} onChange={(event) => { setFileFormat(event.target.value as CommandFileFormat); setError(''); setSaved('') }}>
                  <option value="text">.txt</option>
                  <option value="markdown">.md</option>
                  <option value="json">.json</option>
                  <option value="html">.html</option>
                </select>
                <button className="tool-dialog-command" type="button" disabled={busy} onClick={() => void saveResult()}><Save />{t('save')}</button>
              </div>
            </div>
          </div>
        ) : (
          <div id="command-palette-results" className="command-palette__results" role="listbox" aria-label={shell('shell.search')}>
            {results.length === 0 ? <p className="command-palette__empty">{shell('shell.searchEmpty')}</p> : results.map((result, index) => {
              const Icon = result.kind === 'tool' ? toolIcon(result.id) : WandSparkles
              return (
                <Fragment key={resultId(result)}>
                  {result.section && result.section !== results[index - 1]?.section && <div className="command-palette__section">{t(`section.${result.section}`)}</div>}
                  <button
                    id={resultId(result)}
                    className={index === selectedIndex ? 'command-result command-result--selected' : 'command-result'}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={index === selectedIndex}
                    onMouseEnter={() => setSelectedIndex(index)}
                    onClick={() => choose(result)}
                  >
                    <Icon aria-hidden="true" />
                    <span>{result.label}<small>{result.detail}</small></span>
                    <small>{result.kind === 'action' && preferences.pinnedActionIds.includes(result.match.action.id) ? <Star aria-label={t('pinned')} /> : t(result.kind === 'action' ? 'action' : 'tool')}</small>
                  </button>
                </Fragment>
              )
            })}
          </div>
        )}
        {(selectedActionId || preferences.recentActionIds.length > 0) && (
          <div className="command-palette__preferences">
            {selectedActionId && <button className="tool-dialog-command" type="button" aria-pressed={pinned} disabled={busy} onClick={() => applyPreference({ type: 'pin', actionId: selectedActionId, pinned: !pinned })}><Star />{t(pinned ? 'unpin' : 'pin')}</button>}
            {preferences.recentActionIds.length > 0 && <button className="tool-dialog-command" type="button" onClick={() => {
              applyPreference({ type: 'clear-recent' })
              const next = preview ? copyRef.current : inputRef.current
              next?.focus({ preventScroll: true })
            }}>{t('clearRecent')}</button>}
          </div>
        )}
        {error && <p className="command-palette__error" role="alert">{error}</p>}
        {preferenceError && <p className="command-palette__error" role="alert">{preferenceError}</p>}
        <footer className="command-palette__hint">{busy ? t('busy') : t(preview ? 'previewHint' : 'hint')}</footer>
      </section>
    </div>,
    document.body
  )
}

function matchingTools(query: string, toolTitle: (tool: (typeof navigationToolCatalog)[number]) => string, groupTitle: (group: (typeof navigationToolCatalog)[number]['group']) => string): Array<Extract<Result, { kind: 'tool' }>> {
  const normalized = query.trim().toLocaleLowerCase()
  const tools = [
    { id: homeTool.id, label: 'MooTool', detail: '', keywords: ['home', 'mootool'] },
    ...navigationToolCatalog.map((tool) => ({
      id: tool.id,
      label: toolTitle(tool),
      detail: groupTitle(tool.group),
      keywords: tool.keywords
    }))
  ]
  return tools.filter((tool) => !normalized || [tool.id, tool.label, ...tool.keywords].some((value) => value.toLocaleLowerCase().includes(normalized)))
    .map((tool) => ({ kind: 'tool', id: tool.id, label: tool.label, detail: tool.detail }))
}

function actionResult(action: CommandAction, t: (key: PaletteMessageKey) => string, section?: CommandSection, argument?: string): Extract<Result, { kind: 'action' }> {
  return {
    kind: 'action',
    match: { action, argument },
    label: t(action.titleKey),
    detail: t(argument !== undefined ? 'inline' : action.input === 'none' ? 'noInput' : action.input === 'text' ? 'clipboard' : 'richClipboard'),
    section
  }
}

function resultId(result: Result): string {
  return result.kind === 'tool' ? `command-result-${result.id}` : `command-result-action-${result.match.action.id}`
}

function toolIcon(id: ToolId) {
  return id === homeTool.id ? homeTool.icon : navigationToolCatalog.find((tool) => tool.id === id)?.icon ?? WandSparkles
}

async function readClipboardText(): Promise<string> {
  try {
    return await navigator.clipboard.readText()
  } catch {
    throw new Error('clipboardFailed')
  }
}

async function readClipboardHtml(): Promise<string> {
  try {
    if (!navigator.clipboard.read) return ''
    for (const item of await navigator.clipboard.read()) {
      if (item.types.includes('text/html')) return await (await item.getType('text/html')).text()
    }
    return ''
  } catch {
    throw new Error('clipboardFailed')
  }
}

function actionError(cause: unknown, t: (key: PaletteMessageKey) => string): string {
  if (!(cause instanceof Error)) return String(cause)
  const known = cause.message.startsWith('app.command.') ? cause.message.slice('app.command.'.length) : cause.message
  const keys: PaletteMessageKey[] = ['tooLarge', 'noHtml', 'emptyInput', 'clipboardFailed', 'copyFailed', 'invalidBase64', 'invalidUrl', 'invalidJson', 'invalidTimestamp', 'invalidTable', 'tableHeaders', 'tableLimit', 'unsupportedTable', 'complexHtml']
  if (keys.includes(known as PaletteMessageKey)) return t(known as PaletteMessageKey)
  if (cause.name === 'JsonToolError') return t('invalidJson')
  if (cause.name === 'TimeToolError') return t('invalidTimestamp')
  if (cause.name === 'EncodeToolError') return t('invalidBase64')
  return cause.message
}
