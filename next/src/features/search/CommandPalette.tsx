import { ArrowLeft, CircleX, Copy, FileInput, Save, Search, Star, WandSparkles } from 'lucide-react'
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useAppStore } from '@/app/appStore'
import { actionRegistry, executeAction, searchActions, type ActionMatch } from '@/app/actionRegistry'
import { commandFileExtensions, commandImportTarget, commandOutputFormat, defaultCommandPaletteState, orderedCommandActions, type CommandActionId, type CommandFileFormat, type CommandPaletteOperation, type CommandPaletteState, type CommandSection } from '@/shared/contracts/commandPalette'
import { searchTools, toolById, toolGroups, toolRegistry, type ToolDefinition, type ToolId } from '@/app/toolRegistry'
import type { ToolDestination } from '@/shared/contracts/app'
import { TextCodeEditor } from '@/shared/components/TextCodeEditor'
import { useI18n } from '@/shared/i18n/I18nProvider'
import { CommandWorkflowPanel, useWorkflowTitle } from './CommandWorkflowPanel'

type Result = ({ kind: 'tool'; tool: ToolDefinition; destination?: ToolDestination } | { kind: 'action'; match: ActionMatch }) & { section?: CommandSection | 'tools' | 'favorites' }

export function CommandPalette({ onOpenTool, focusReady = true, favorites, onToggleFavorite }: {
  onOpenTool: (toolId: ToolId, destination?: ToolDestination) => void
  focusReady?: boolean
  favorites: ToolId[]
  onToggleFavorite: (id: ToolId) => Promise<void>
}) {
  const { t } = useI18n()
  const workflowTitle = useWorkflowTitle()
  const [workflowOpen, setWorkflowOpen] = useState(false)
  const open = useAppStore((state) => state.searchOpen)
  const setOpen = useAppStore((state) => state.setSearchOpen)
  const mod = window.mootool.platform === 'darwin' ? '⌘' : 'Ctrl+'
  const actionRequest = useAppStore((state) => state.commandActionRequest)
  const inputRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLElement>(null)
  const request = useRef(0)
  const running = useRef(false)
  const requestedSelection = useRef<CommandActionId | ToolId | null>(null)
  const listId = useId()
  const [query, setQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [preview, setPreview] = useState<{ actionId: CommandActionId; title: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState('')
  const [fileFormat, setFileFormat] = useState<CommandFileFormat>('text')
  const [preferences, setPreferences] = useState<CommandPaletteState>(defaultCommandPaletteState)
  const [preferenceError, setPreferenceError] = useState('')
  const [preferenceBusy, setPreferenceBusy] = useState(false)

  useEffect(() => {
    let active = true
    let changed = false
    const unsubscribe = window.mootool.onCommandPaletteStateChange((state) => {
      changed = true
      if (active) setPreferences(state)
    })
    void window.mootool.getCommandPaletteState().then((state) => {
      if (active && !changed) { setPreferences(state); setPreferenceError('') }
    }).catch(() => { if (active) setPreferenceError(t('app.command.preferencesFailed')) })
    return () => { active = false; unsubscribe() }
  }, [t])

  const results = useMemo<Result[]>(() => {
    const normalized = query.trim().toLocaleLowerCase()
    if (!normalized) {
      const actions: Result[] = orderedCommandActions(preferences).map(({ actionId, section }) => ({
        kind: 'action', match: { action: actionRegistry.find((action) => action.id === actionId)! }, section
      }))
      const tools = favorites.map((id): Result => ({ kind: 'tool', tool: toolById.get(id)!, section: 'favorites' }))
      const others = toolRegistry.filter(tool => !favorites.includes(tool.id)).map((tool): Result => ({ kind: 'tool', tool, section: 'tools' }))
      return [...actions.filter(item => item.section === 'pinned'), ...tools, ...actions.filter(item => item.section !== 'pinned'), ...others]
    }
    const actions = searchActions(query, t)
    const actionResults: Result[] = actions.map((match) => ({ kind: 'action', match }))
    if (actions.some((match) => match.argument !== undefined)) return actionResults
    const toolResults: Result[] = searchTools(query, t).map(({ tool, destination }) => ({ kind: 'tool', tool, destination }))
    return [...toolResults, ...actionResults]
  }, [query, t, preferences, favorites])

  useLayoutEffect(() => {
    request.current += 1
    requestedSelection.current = null
    running.current = false
    setBusy(false)
    setPreview(null)
    setWorkflowOpen(false)
    setError('')
    setCopied(false)
    setSaved('')
    setQuery('')
    setSelectedIndex(0)
    if (!open) return
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    return () => {
      request.current += 1
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [open])

  useEffect(() => {
    setSelectedIndex((current) => Math.min(current, Math.max(results.length - 1, 0)))
  }, [results.length])

  useLayoutEffect(() => {
    const id = requestedSelection.current
    if (!id) return
    const index = results.findIndex(result => (result.kind === 'action' ? result.match.action.id : result.tool.id) === id)
    if (index >= 0) { setSelectedIndex(index); requestedSelection.current = null }
  }, [results])

  useEffect(() => {
    dialogRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex, results, open, preview])

  useLayoutEffect(() => {
    if (!open || !focusReady) return
    if (workflowOpen) dialogRef.current?.querySelector<HTMLElement>('.command-workflow input')?.focus()
    else if (preview) dialogRef.current?.querySelector<HTMLButtonElement>('[data-command-copy]')?.focus()
    else inputRef.current?.focus()
  }, [open, preview, focusReady, workflowOpen])

  useEffect(() => {
    if (!open || !actionRequest) return
    const action = actionRegistry.find((action) => action.id === actionRequest.actionId)
    if (action) { setWorkflowOpen(false); void choose({ kind: 'action', match: { action } }, true) }
  }, [open, actionRequest])

  if (!open) return null

  const selected = results[selectedIndex]
  const selectedActionId = preview?.actionId ?? (selected?.kind === 'action' ? selected.match.action.id : null)
  const selectedTool = !preview && selected?.kind === 'tool' && selected.tool.id !== 'mootool' ? selected.tool : null
  const favorite = selectedTool && favorites.includes(selectedTool.id)
  const pinned = selectedActionId !== null && preferences.pinnedActionIds.includes(selectedActionId)

  async function savePreference(operation: CommandPaletteOperation): Promise<void> {
    try {
      await window.mootool.updateCommandPalette(operation)
      setPreferenceError('')
    } catch { setPreferenceError(t('app.command.preferencesFailed')) }
  }

  async function pinSelected(): Promise<void> {
    if (preferenceBusy || (!selectedActionId && !selectedTool)) return
    requestedSelection.current = selectedTool?.id ?? selectedActionId
    setPreferenceBusy(true)
    if (selectedTool) await onToggleFavorite(selectedTool.id)
    else if (selectedActionId) await savePreference({ type: 'pin', actionId: selectedActionId, pinned: !pinned })
    setPreferenceBusy(false)
  }

  async function clearRecent(): Promise<void> {
    if (selectedActionId) requestedSelection.current = selectedActionId
    await savePreference({ type: 'clear-recent' })
    if (preview) dialogRef.current?.querySelector<HTMLButtonElement>('[data-command-copy]')?.focus()
    else inputRef.current?.focus()
  }

  function back(): void {
    request.current += 1
    running.current = false
    setBusy(false)
    if (preview) setSelectedIndex(Math.max(0, results.findIndex((result) => result.kind === 'action' && result.match.action.id === preview.actionId)))
    setPreview(null)
    setError('')
    setCopied(false)
    setSaved('')
  }

  async function choose(result: Result, replacePending = false): Promise<void> {
    if (running.current && !replacePending) return
    if (result.kind === 'tool') {
      onOpenTool(result.tool.id, result.destination)
      setOpen(false)
      return
    }
    if (replacePending) {
      requestedSelection.current = result.match.action.id
      setPreview(null)
      setQuery(result.match.action.aliases[0])
    }
    const currentRequest = ++request.current
    running.current = true
    setBusy(true)
    setError('')
    setCopied(false)
    setSaved('')
    try {
      const text = await executeAction(result.match, async () => {
        try { return await navigator.clipboard.readText() }
        catch { throw new Error(t('app.command.clipboardFailed')) }
      }, { t, zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }, async () => {
        try { return await window.mootool.readCommandClipboard() }
        catch (reason) { throw new Error(t(reason instanceof Error && reason.message.includes('app.command.tooLarge') ? 'app.command.tooLarge' : 'app.command.clipboardFailed')) }
      })
      if (request.current === currentRequest) {
        setPreview({ actionId: result.match.action.id, title: t(result.match.action.titleKey), text })
        setFileFormat(commandOutputFormat(result.match.action.id))
        void savePreference({ type: 'record', actionId: result.match.action.id })
      }
    } catch (reason) {
      if (request.current === currentRequest) setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      if (request.current === currentRequest) {
        running.current = false
        setBusy(false)
      }
    }
  }

  async function copyResult(): Promise<void> {
    if (!preview || running.current) return
    const currentRequest = ++request.current
    running.current = true
    setBusy(true)
    setError('')
    setSaved('')
    try {
      await navigator.clipboard.writeText(preview.text)
      if (request.current === currentRequest) setCopied(true)
    } catch {
      if (request.current === currentRequest) setError(t('app.command.copyFailed'))
    } finally {
      if (request.current === currentRequest) {
        running.current = false
        setBusy(false)
      }
    }
  }

  async function importResult(): Promise<void> {
    if (!preview || running.current) return
    const currentRequest = ++request.current
    running.current = true
    setBusy(true)
    setError('')
    try {
      const result = await window.mootool.importCommandResult({ actionId: preview.actionId, content: preview.text })
      if (request.current !== currentRequest) return
      onOpenTool(result.kind)
      setOpen(false)
      await window.mootool.focusToolWindow(result.kind)
    } catch {
      if (request.current === currentRequest) setError(t('app.command.importFailed'))
    } finally {
      if (request.current === currentRequest) { running.current = false; setBusy(false) }
    }
  }

  async function saveResult(): Promise<void> {
    if (!preview || running.current) return
    if (fileFormat === 'json') {
      try { JSON.parse(preview.text) }
      catch { setError(t('app.command.invalidJsonSave')); return }
    }
    const currentRequest = ++request.current
    running.current = true
    setBusy(true)
    setError('')
    setSaved('')
    setCopied(false)
    try {
      const path = await window.mootool.saveTextFile({ kind: fileFormat, defaultName: `clipboard.${commandFileExtensions[fileFormat]}`, content: preview.text })
      if (request.current === currentRequest && path) setSaved(path)
    } catch {
      if (request.current === currentRequest) setError(t('app.command.saveFailed'))
    } finally {
      if (request.current === currentRequest) { running.current = false; setBusy(false) }
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>): void {
    if (event.nativeEvent.isComposing) return
    const shortcut = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey
    if (!workflowOpen && shortcut && event.key.toLowerCase() === 'd' && (selectedTool || selectedActionId)) {
      event.preventDefault()
      if (!event.repeat) void pinSelected()
    } else if (shortcut && preview && (event.key === 'Enter' || event.key.toLowerCase() === 's')) {
      event.preventDefault()
      if (!event.repeat) void (event.key === 'Enter' ? importResult() : saveResult())
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (workflowOpen) setWorkflowOpen(false)
      else if (preview) back()
      else setOpen(false)
    } else if (event.key === 'Tab') {
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('input, button:not([disabled]):not([tabindex="-1"]), textarea, .cm-content[tabindex], select:not([disabled])') ?? [])
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    } else if (preview && event.key === 'Enter' && event.target === dialogRef.current?.querySelector('[data-command-copy]')) {
      event.preventDefault()
      if (!event.repeat) void copyResult()
    } else if (!preview && event.target === inputRef.current) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        setSelectedIndex((index) => Math.max(0, Math.min(index + (event.key === 'ArrowDown' ? 1 : -1), results.length - 1)))
      } else if (event.key === 'Enter') {
        event.preventDefault()
        if (!event.repeat && results[selectedIndex]) void choose(results[selectedIndex])
      }
    }
  }

  return createPortal(
    <div className="command-palette-backdrop" role="presentation" onMouseDown={() => setOpen(false)}>
      <section ref={dialogRef} className="command-palette" role="dialog" aria-modal="true"
        aria-label={t('app.search.title')} aria-busy={busy}
        onKeyDown={handleKeyDown} onMouseDown={(event) => event.stopPropagation()}>
        <div className="command-palette__search">
          {workflowOpen || preview ? <button className="icon-ghost" type="button" aria-label={t('app.command.back')} onClick={() => workflowOpen ? setWorkflowOpen(false) : back()}><ArrowLeft size={17} /></button> : <Search size={17} />}
          {workflowOpen ? <strong>{workflowTitle}</strong> : preview ? <strong>{preview.title}</strong> : <input ref={inputRef} value={query}
            placeholder={t('app.search.placeholder')} aria-label={t('app.search.placeholder')}
            role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls={listId}
            aria-activedescendant={results.length ? `${listId}-${selectedIndex}` : undefined}
            onChange={(event) => {
              requestedSelection.current = null
              request.current += 1
              running.current = false
              setBusy(false)
              setError('')
              setQuery(event.target.value)
              setSelectedIndex(0)
            }} />}
          <button className="icon-ghost command-palette__close" type="button" aria-label={t('app.search.close')} onClick={() => setOpen(false)}><CircleX size={20} /></button>
        </div>
        {workflowOpen ? <CommandWorkflowPanel workflows={preferences.workflows ?? []} /> : preview ? <div className="command-palette__preview">
          <TextCodeEditor className="command-palette__code" readOnly value={preview.text} ariaLabel={t('app.command.preview')} language={commandOutputFormat(preview.actionId)} />
          <div className="command-palette__preview-actions">
            <span role="status" title={saved}>{copied ? t('app.command.copied') : saved ? t('app.command.saved') : ''}</span>
            <button className="dialog-button" type="button" data-command-copy aria-disabled={busy} onClick={() => void copyResult()}><Copy size={14} />{t('app.command.copy')}</button>
            <button className="dialog-button" type="button" disabled={busy} onClick={() => void importResult()}><FileInput size={14} />{t(commandImportTarget(preview.actionId) === 'json' ? 'app.command.importJson' : 'app.command.importNote')}</button>
            <div className="command-palette__export">
              <select aria-label={t('app.command.fileFormat')} value={fileFormat} disabled={busy} onChange={event => { setFileFormat(event.target.value as CommandFileFormat); setError(''); setSaved('') }}>
                <option value="text">.txt</option><option value="markdown">.md</option><option value="json">.json</option><option value="html">.html</option>
              </select>
              <button className="dialog-button" type="button" disabled={busy} onClick={() => void saveResult()}><Save size={14} />{t('app.command.save')}</button>
            </div>
          </div>
        </div> : <div className="command-palette__results" id={listId} role="listbox" aria-label={t('app.search.title')}>
          {results.length === 0 ? <div className="command-palette__empty">{t('app.search.empty')}</div> : results.map((result, index) => {
            const action = result.kind === 'action' ? result.match.action : null
            const tool = result.kind === 'tool' ? result.tool : null
            const Icon = tool?.icon ?? WandSparkles
            const group = tool && tool.groupId !== 'home' ? toolGroups.find((item) => item.id === tool.groupId) : null
            const detail = action ? t(action.input === 'none' ? 'app.command.noInput' : result.kind === 'action' && result.match.argument !== undefined ? 'app.command.inline' : action.input === 'rich-text' || action.input === 'html' ? 'app.command.richClipboard' : 'app.command.clipboard')
              : result.kind === 'tool' && result.destination ? (result.tool.id === 'encode' ? result.destination.toUpperCase() : result.destination) : group ? t(group.titleKey) : ''
            return <Fragment key={action ? `action-${action.id}` : `tool-${tool!.id}`}>
              {result.section && result.section !== results[index - 1]?.section && <div className="command-palette__section" role="presentation">{t(result.section === 'favorites' ? 'app.nav.favorites' : `app.command.section.${result.section}`)}</div>}
              <button className={index === selectedIndex ? 'command-result command-result--selected' : 'command-result'}
              type="button" role="option" aria-selected={index === selectedIndex} tabIndex={-1}
              data-command-kind={result.kind} data-command-id={action?.id ?? tool!.id}
              id={`${listId}-${index}`}
              onMouseEnter={() => setSelectedIndex(index)} onClick={() => void choose(result)}>
              <Icon size={17} />
              <span className="command-result__label"><span>{t(action?.titleKey ?? tool!.titleKey)}</span><small>{detail}</small></span>
              <small>{(action ? preferences.pinnedActionIds.includes(action.id) : favorites.includes(tool!.id)) ? <Star size={13} aria-label={t('app.command.pinned')} /> : t(action ? 'app.command.action' : 'app.command.tool')}</small>
            </button></Fragment>
          })}
        </div>}
        {!workflowOpen && <div className="command-palette__preferences">
          {!preview && <button className="dialog-button" type="button" disabled={busy} onClick={() => setWorkflowOpen(true)}><WandSparkles size={13} />{workflowTitle}</button>}
          {(selectedTool || selectedActionId) && <button className="dialog-button" type="button" aria-pressed={favorite ?? pinned} aria-disabled={preferenceBusy}
            onClick={() => void pinSelected()}><Star size={13} fill={favorite || pinned ? 'currentColor' : 'none'} />
            {selectedTool ? t(favorite ? 'app.nav.unfavorite' : 'app.nav.favorite', { tool: t(selectedTool.titleKey) }) : t(pinned ? 'app.command.unpin' : 'app.command.pin')}
            <kbd aria-hidden="true">{mod}D</kbd></button>}
          {preferences.recentActionIds.length > 0 && <button className="dialog-button" type="button"
            onClick={() => void clearRecent()}>{t('app.command.clearRecent')}</button>}
        </div>}
        {!workflowOpen && error && <p className="command-palette__error" role="alert">{error}</p>}
        {preferenceError && <p className="command-palette__error" role="alert">{preferenceError}</p>}
        <footer className="command-palette__hint" role="status">{workflowOpen ? workflowTitle : busy ? t('common.loading') : t(preview ? 'app.command.previewHint' : 'app.command.hint', { mod })}</footer>
      </section>
    </div>, document.body
  )
}
