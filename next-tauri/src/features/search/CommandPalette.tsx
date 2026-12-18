import { ArrowLeft, Copy, FileInput, History, Save, Search, Star, WandSparkles, CircleX } from 'lucide-react'
import { Fragment, lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { homeTool, navigationToolCatalog, productToolCatalog, searchTools, type ToolDestination, type ToolId } from '../../app/toolCatalog'
import { useI18n } from '../../app/i18n'
import { useLocalizedMessages, type LocalizedMessageKey } from '../../app/localizedMessages'
import { clipboardApi, readCommandClipboard } from '../../platform/api/clipboardApi'
import { importWorkspaceText, type ImportedFileTool } from '../../platform/api/externalFilesApi'
import { userFilesApi } from '../../platform/api/userFilesApi'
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
  updateCommandPaletteState,
  type CommandActionId,
  type CommandFileFormat,
  type CommandPaletteOperation,
  type CommandPaletteState,
  type CommandSection
} from './commandPaletteState'

interface CommandPaletteProps {
  open: boolean
  focusReady: boolean
  actionRequest?: { actionId: CommandActionId; sequence: number } | null
  onClose(): void
  onToggleFavorite(toolId: ToolId): void
  onOpenTool(toolId: ToolId, destination?: ToolDestination): void
  onOpenImportedTool(toolId: ImportedFileTool): void
  onOpenHistory(): void
}

type PaletteMessageKey = LocalizedMessageKey<typeof commandPaletteMessages>
type Result =
  | { kind: 'tool'; id: ToolId; label: string; detail: string; destination?: ToolDestination; section?: 'tools' | 'favorites' }
  | { kind: 'action'; match: CommandActionMatch; label: string; detail: string; section?: CommandSection }

const CommandPreview = lazy(() => import('./CommandPreview'))

export function CommandPalette({ open, focusReady, actionRequest = null, onClose, onToggleFavorite, onOpenTool, onOpenImportedTool, onOpenHistory }: CommandPaletteProps) {
  const { t: shell, toolTitle, groupTitle } = useI18n()
  const { t } = useLocalizedMessages(commandPaletteMessages)
  const { settings } = useSettings()
  const favorites = settings.layout.favoriteToolIds
  const mod = navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl+'
  const inputRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLElement>(null)
  const copyRef = useRef<HTMLButtonElement>(null)
  const revision = useRef(0)
  const running = useRef(false)
  const requestedSelection = useRef<string | undefined>(undefined)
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
    if (!open) return []
    const tools = searchTools(query, toolTitle).map(({ id, label, destination, group }): Extract<Result, { kind: 'tool' }> => ({
      kind: 'tool', id, label, destination,
      detail: destination ? (id === 'encode' ? destination.toUpperCase() : destination) : group ? groupTitle(group) : ''
    }))
    const actions = searchCommandActions(query, (action) => t(action.titleKey))
    if (!query.trim()) {
      const ordered = orderedCommandActions(preferences).map(item => actionResult(commandActions.find(action => action.id === item.actionId)!, t, item.section))
      const favoriteTools = favorites.flatMap(id => {
        const tool = tools.find(item => item.id === id)
        return tool ? [{ ...tool, section: 'favorites' as const }] : []
      })
      return [
        ...ordered.filter(item => item.section === 'pinned'),
        ...favoriteTools,
        ...ordered.filter(item => item.section !== 'pinned'),
        ...tools.filter(tool => !favorites.includes(tool.id)).map(tool => ({ ...tool, section: 'tools' as const }))
      ]
    }
    if (actions.some((match) => match.argument !== undefined)) return actions.map((match) => actionResult(match.action, t, undefined, match.argument))
    return [...tools, ...actions.map((match) => actionResult(match.action, t))]
  }, [favorites, groupTitle, open, preferences, query, t, toolTitle])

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
    const index = results.findIndex((item) => resultId(item) === requestedSelection.current)
    if (index >= 0) {
      setSelectedIndex(index)
      requestedSelection.current = undefined
    }
  }, [results])

  useLayoutEffect(() => {
    if (open && focusReady) (preview ? copyRef.current : inputRef.current)?.focus({ preventScroll: true })
  }, [open, preview, focusReady])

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
  const selectedTool = !preview && selected?.kind === 'tool' && productToolCatalog.some(tool => tool.id === selected.id) ? selected : null
  const favorite = !!selectedTool && favorites.includes(selectedTool.id)
  const pinned = selectedActionId !== null && preferences.pinnedActionIds.includes(selectedActionId)

  function applyPreference(operation: CommandPaletteOperation): void {
    requestedSelection.current = operation.type === 'clear-recent'
      ? selected && resultId(selected)
      : actionResultId(operation.actionId)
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

  function pinSelected(): void {
    if (busy) return
    if (selectedTool) {
      requestedSelection.current = resultId(selectedTool)
      onToggleFavorite(selectedTool.id)
    } else if (selectedActionId) {
      applyPreference({ type: 'pin', actionId: selectedActionId, pinned: !pinned })
    }
    const control = preview ? copyRef.current : inputRef.current
    control?.focus({ preventScroll: true })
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
      requestedSelection.current = actionResultId(match.action.id)
      setQuery(match.action.aliases[0])
      setPreview(null)
    }
    try {
      const text = await runCommandAction(match, readCommandClipboard, Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')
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
      const tool = commandImportTarget(preview.actionId)
      await importWorkspaceText(tool === 'json'
        ? { kind: tool, content: preview.text }
        : { kind: tool, title: preview.title, content: preview.text, syntax: commandNoteSyntax(preview.actionId) },
      settings.editor, 'command', () => revision.current === request)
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
    if (result.kind === 'tool') {
      onOpenTool(result.id, result.destination)
      closePalette()
    } else void chooseAction(result.match)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>): void {
    if (event.nativeEvent.isComposing) return
    const shortcut = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey
    if (shortcut && event.key.toLowerCase() === 'd' && (selectedTool || selectedActionId)) {
      event.preventDefault()
      if (!event.repeat) pinSelected()
    } else if (shortcut && preview && (event.key === 'Enter' || event.key.toLowerCase() === 's')) {
      event.preventDefault()
      if (!event.repeat) void (event.key === 'Enter' ? importResult() : saveResult())
    } else if (event.key === 'Escape') {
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
      <section ref={dialogRef} className="command-palette" role="dialog" aria-modal="true" aria-label={t('title')} aria-busy={busy}
        onKeyDown={handleKeyDown} onMouseDown={(event) => event.stopPropagation()}>
        <div className="command-palette__search">
          {preview ? <button className="icon-ghost" type="button" aria-label={t('back')} onClick={back}><ArrowLeft /></button> : <Search aria-hidden="true" />}
          {preview ? <strong>{preview.title}</strong> : (
            <input
              ref={inputRef}
              value={query}
              placeholder={t('placeholder')}
              aria-label={t('placeholder')}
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
          {!preview && <button className="icon-ghost" type="button" aria-label={shell('shell.history')} title={shell('shell.history')} onClick={() => { invalidate(); onOpenHistory() }}><History /></button>}
          <button className="icon-ghost" type="button" aria-label={t('close')} onClick={closePalette}><CircleX /></button>
        </div>
        {preview ? (
          <div className="command-palette__preview">
            <Suspense fallback={<div className="command-palette__code" aria-busy="true" />}>
              <CommandPreview ariaLabel={t('preview')} value={preview.text} format={commandOutputFormat(preview.actionId)} />
            </Suspense>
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
          <div id="command-palette-results" className="command-palette__results" role="listbox" aria-label={t('title')}>
            {results.length === 0 ? <p className="command-palette__empty">{t('empty')}</p> : results.map((result, index) => {
              const Icon = result.kind === 'tool' ? toolIcon(result.id) : WandSparkles
              return (
                <Fragment key={resultId(result)}>
                  {result.section && result.section !== results[index - 1]?.section && <div className="command-palette__section" role="presentation">{result.section === 'favorites' ? shell('shell.favorites') : t(`section.${result.section}`)}</div>}
                  <button
                    id={resultId(result)}
                    className={index === selectedIndex ? 'command-result command-result--selected' : 'command-result'}
                    type="button"
                    role="option"
                    data-command-kind={result.kind}
                    data-command-id={result.kind === 'tool' ? result.id : result.match.action.id}
                    tabIndex={-1}
                    aria-selected={index === selectedIndex}
                    onMouseEnter={() => setSelectedIndex(index)}
                    onClick={() => choose(result)}
                  >
                    <Icon aria-hidden="true" />
                    <span className="command-result__label"><span>{result.label}</span><small>{result.detail}</small></span>
                    <small>{(result.kind === 'action' ? preferences.pinnedActionIds.includes(result.match.action.id) : favorites.includes(result.id)) ? <Star aria-label={t('pinned')} /> : t(result.kind === 'action' ? 'action' : 'tool')}</small>
                  </button>
                </Fragment>
              )
            })}
          </div>
        )}
        {(selectedTool || selectedActionId || preferences.recentActionIds.length > 0) && (
          <div className="command-palette__preferences">
            {(selectedTool || selectedActionId) && <button className="tool-dialog-command" type="button" aria-pressed={favorite || pinned} disabled={busy} onClick={pinSelected}>
              <Star fill={favorite || pinned ? 'currentColor' : 'none'} />
              {selectedTool ? shell(favorite ? 'shell.unfavoriteTool' : 'shell.favoriteTool', { tool: selectedTool.label }) : t(pinned ? 'unpin' : 'pin')}
              <kbd>{mod}D</kbd>
            </button>}
            {preferences.recentActionIds.length > 0 && <button className="tool-dialog-command" type="button" onClick={() => {
              applyPreference({ type: 'clear-recent' })
              const next = preview ? copyRef.current : inputRef.current
              next?.focus({ preventScroll: true })
            }}>{t('clearRecent')}</button>}
          </div>
        )}
        {error && <p className="command-palette__error" role="alert">{error}</p>}
        {preferenceError && <p className="command-palette__error" role="alert">{preferenceError}</p>}
        <footer className="command-palette__hint" role="status">{busy ? t('busy') : t(preview ? 'previewHint' : 'hint', { mod })}</footer>
      </section>
    </div>,
    document.body
  )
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

function actionResultId(id: CommandActionId): string {
  return `command-result-action-${id}`
}

function resultId(result: Result): string {
  return result.kind === 'tool' ? `command-result-${result.id}` : actionResultId(result.match.action.id)
}

function toolIcon(id: ToolId) {
  return id === homeTool.id ? homeTool.icon : navigationToolCatalog.find((tool) => tool.id === id)?.icon ?? WandSparkles
}

function actionError(cause: unknown, t: (key: PaletteMessageKey, values?: Record<string, string>) => string): string {
  if (!(cause instanceof Error)) return String(cause)
  const known = cause.message.startsWith('app.command.') ? cause.message.slice('app.command.'.length) : cause.message
  const keys: PaletteMessageKey[] = ['tooLarge', 'noHtml', 'emptyInput', 'clipboardFailed', 'copyFailed', 'invalidBase64', 'invalidUrl', 'invalidJson', 'invalidTimestamp', 'invalidTable', 'tableHeaders', 'tableLimit', 'unsupportedTable', 'complexHtml']
  if (keys.includes(known as PaletteMessageKey)) return t(known as PaletteMessageKey)
  if (cause.name === 'JsonToolError') {
    if ('code' in cause && cause.code === 'duplicateKeys' && 'values' in cause) {
      return t('duplicateKeys', cause.values as { paths: string })
    }
    return t('invalidJson')
  }
  if (cause.name === 'TimeToolError') return t('invalidTimestamp')
  if (cause.name === 'EncodeToolError') return t('invalidBase64')
  return cause.message
}
