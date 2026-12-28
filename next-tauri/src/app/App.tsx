import { queueToolDestination } from '../platform/api/toolNavigation'
import { externalFilesReady, previewOpenToolEvent } from '../platform/api/externalFilesApi'
import {
  Boxes,
  ChevronDown,
  FolderCog,
  Languages,
  Megaphone,
  PanelLeftClose,
  PanelLeftOpen,
  PanelTopClose,
  PanelTopOpen,
  Search,
  Star,
  Settings,
  ShieldCheck
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import brandLogo from '../assets/brand/mootool-logo.png'
import { CalculatorHost } from '../features/calculator/CalculatorHost'
import { ColorHost } from '../features/color/ColorHost'
import { CryptoHost } from '../features/crypto/CryptoHost'
import { ConfigHost } from '../features/config/ConfigHost'
import { CronHost } from '../features/cron/CronHost'
import { EncodeHost } from '../features/encode/EncodeHost'
import { EditorLabHost } from '../features/editorLab/EditorLabHost'
import { HomePage } from '../features/home/HomePage'
import { HostHost } from '../features/host/HostHost'
import { CustomGroupDialog } from '../features/groups/CustomGroupDialog'
import { HttpHost } from '../features/http/HttpHost'
import { ImageHost } from '../features/image/ImageHost'
import { JsonHost } from '../features/json/JsonHost'
import { MessageBoardHost } from '../features/messageBoard/MessageBoardHost'
import { NetworkHost } from '../features/network/NetworkHost'
import { BatchRenameHost } from '../features/batchRename/BatchRenameHost'
import { FilePreviewHost } from '../features/filePreview/FilePreviewHost'
import { PdfHost } from '../features/pdf/PdfHost'
import { ProtobufHost } from '../features/protobuf/ProtobufHost'
import { QrcodeHost } from '../features/qrcode/QrcodeHost'
import { QuickNoteHost } from '../features/quickNote/QuickNoteHost'
import { ReformatHost } from '../features/reformat/ReformatHost'
import { RegexHost } from '../features/regex/RegexHost'
import { RuntimeHost } from '../features/runtime/RuntimeHost'
import { useUnopenedVaultPulls } from '../features/settings/vaultCheckpoints'
import { useSettings } from '../features/settings/SettingsProvider'
import { TextDiffHost } from '../features/textDiff/TextDiffHost'
import { TimestampHost } from '../features/timestamp/TimestampHost'
import { TranslationHost } from '../features/translation/TranslationHost'
import { UaHost } from '../features/ua/UaHost'
import { VariablesHost } from '../features/variables/VariablesHost'
import { SystemHost } from '../features/system/SystemHost'
import { useDetachedToolWindows, WorkspaceToolActivity } from '../features/toolWebview/useDetachedToolWindows'
import { toolWebviewMessages } from '../features/toolWebview/toolWebviewMessages'
import { CommandPalette } from '../features/search/CommandPalette'
import { commandActions } from '../features/search/commandActions'
import { commandPaletteMessages } from '../features/search/commandPaletteMessages'
import { isCommandActionId, normalizeCommandPaletteState, syncTrayQuickActions, type CommandActionId } from '../features/search/commandPaletteState'
import { HistoryPanel } from '../features/history/HistoryPanel'
import { WebviewLab } from '../features/webviewLab/WebviewLab'
import { runtimeApi } from '../platform/api/runtimeApi'
import { useHistoryApi } from '../features/history/useOperationHistory'
import { shellToolWindows } from '../platform/api/toolWindowApi'
import { toolWebviewApis } from '../platform/api/toolWebviewApi'
import { desktopApi, OPEN_COMMAND_PALETTE_EVENT } from '../platform/api/desktopApi'
import { checkProductUpdate, downloadProductUpdate, requestProductUpdateCheck, useProductUpdateReady } from '../features/settings/productUpdates'
import { LEGACY_PALETTE_KEY, OPEN_SETTINGS_EVENT } from '../platform/api/settingsApi'
import type { DesktopCloseDecision, DesktopCloseRequest } from '../platform/contracts/desktop'
import { OPERATION_HISTORY_LIMIT, type OperationHistory } from '../platform/contracts/history'
import { queueOperationRestore } from '../features/history/operationRestore'
import type { RuntimeInfo } from '../platform/contracts/runtime'
import type { AppLanguage } from '../platform/contracts/settings'
import type { ManagedToolId } from '../platform/contracts/toolWebview'
import { errorMessage, reportProductError, toProductError } from '../shared/errors'
import { TOOL_TOAST_EVENT, useToast, type ToastNotice } from '../shared/ToastProvider'
import { ToolDialog } from '../shared/ToolDialog'
import { useI18n } from './i18n'
import { useLocalizedMessages } from './localizedMessages'
import { displayShortcut, shortcutPlatform } from '../platform/contracts/shortcuts'
import { SidebarTooltip } from './SidebarTooltip'
import { useWorkspaceShortcuts } from './workspaceShortcuts'
import {
  homeTool,
  navigationToolCatalog,
  productToolCatalog,
  toolCatalog,
  toolGroups,
  type ToolId
} from './toolCatalog'

const toolHosts: Array<{ id: Exclude<ToolId, 'home'>; Host: ComponentType<{ active: boolean }> }> = [
  { id: 'calculator', Host: CalculatorHost },
  { id: 'color', Host: ColorHost },
  { id: 'json', Host: JsonHost },
  { id: 'quick-note', Host: QuickNoteHost },
  { id: 'protobuf', Host: ProtobufHost },
  { id: 'runtime', Host: RuntimeHost },
  { id: 'http', Host: HttpHost },
  { id: 'host', Host: HostHost },
  { id: 'text-diff', Host: TextDiffHost },
  { id: 'reformat', Host: ReformatHost },
  { id: 'encode', Host: EncodeHost },
  { id: 'crypto', Host: CryptoHost },
  { id: 'qrcode', Host: QrcodeHost },
  { id: 'regex', Host: RegexHost },
  { id: 'config', Host: ConfigHost },
  { id: 'cron', Host: CronHost },
  { id: 'timestamp', Host: TimestampHost },
  { id: 'message-board', Host: MessageBoardHost },
  { id: 'translation', Host: TranslationHost },
  { id: 'image', Host: ImageHost },
  { id: 'pdf', Host: PdfHost },
  { id: 'file-preview', Host: FilePreviewHost },
  { id: 'batch-rename', Host: BatchRenameHost },
  { id: 'network', Host: NetworkHost },
  { id: 'ua', Host: UaHost },
  { id: 'variables', Host: VariablesHost },
  { id: 'system', Host: SystemHost },
  { id: 'editor-lab', Host: EditorLabHost },
  { id: 'webview-lab', Host: WebviewLab }
]

const SettingsSurface = lazy(() => import('../features/settings/SettingsSurface').then(({ SettingsSurface }) => ({ default: SettingsSurface })))
const SidebarUpdateAction = lazy(() => import('../features/settings/SidebarUpdateAction'))

function SidebarUpdateSlot({ onOverlayChange }: { onOverlayChange(overlay: { notes: boolean; confirming: boolean }): void }) {
  const ready = useProductUpdateReady()
  return ready ? <Suspense fallback={null}><SidebarUpdateAction onOverlayChange={onOverlayChange} /></Suspense> : null
}

export function App() {
  const historyApi = useHistoryApi()
  const { settings, ready: settingsReady, error: settingsError, save, updateCommandPalette } = useSettings()
  useUnopenedVaultPulls(settings, settingsReady)
  const { locale, t, toolTitle, groupTitle } = useI18n()
  const { t: commandLabel } = useLocalizedMessages(commandPaletteMessages)
  const { t: windowLabel } = useLocalizedMessages(toolWebviewMessages)
  const toolWindows = useDetachedToolWindows()
  const sidebarRef = useRef<HTMLDivElement>(null)
  const workspaceRef = useRef<HTMLElement>(null)
  const [activeTool, setActiveTool] = useState<ToolId | null>(null)
  const [settingsView, setSettingsView] = useState<{ category?: string; focusImport?: boolean; visible: boolean }>()
  const settingsOpen = settingsView?.visible === true
  const openSettings = useCallback((category?: string, focusImport = false) => setSettingsView({ category, focusImport, visible: true }), [])
  const [migrationHintHandled, setMigrationHintHandled] = useState(false)
  const migrationHintOpen = settingsReady && !migrationHintHandled && settings.general.legacyMigrationHintDismissed === false
  const [visitedTools, setVisitedTools] = useState<ReadonlySet<ToolId>>(() => new Set(['home']))
  const [runtimeInfo, setRuntimeInfo] = useState<RuntimeInfo>()
  const [customGroupsOpen, setCustomGroupsOpen] = useState(false)
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false)
  const [commandActionRequest, setCommandActionRequest] = useState<{ actionId: CommandActionId; sequence: number } | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [updateOverlay, setUpdateOverlay] = useState({ notes: false, confirming: false })
  const [recentCollapsed, setRecentCollapsed] = useState(false)
  const [closeRequest, setCloseRequest] = useState<DesktopCloseRequest>()
  const [rememberCloseChoice, setRememberCloseChoice] = useState(false)
  const resolvingClose = useRef(false)
  const openToolRef = useRef<(toolId: ToolId) => void>(() => undefined)
  const hasNavigated = useRef(false)
  const showToast = useToast()
  const toastTarget = useRef<ManagedToolId | null>(null)
  const workspaceOverlayOpen = settingsOpen || migrationHintOpen || commandPaletteOpen || historyOpen || customGroupsOpen || closeRequest || updateOverlay.confirming || updateOverlay.notes

  useLayoutEffect(() => {
    toastTarget.current = workspaceOverlayOpen || activeTool === 'home' || activeTool === 'webview-lab' ? null : activeTool
  }, [activeTool, workspaceOverlayOpen])

  const notify = useCallback((notice: ToastNotice) => {
    const target = toastTarget.current
    if (!target || !window.__TAURI_INTERNALS__) {
      showToast(notice)
      return
    }
    // A docked tool is a native child WebView layered above the workbench DOM.
    void Promise.all([toolWebviewApis[target].getSnapshot(), import('@tauri-apps/api/event')])
      .then(async ([snapshot, { emitTo }]) => {
        if (toastTarget.current !== target || !snapshot.visible || snapshot.placement !== 'docked'
          || snapshot.rendererStatus !== 'ready' || !snapshot.sessionId) {
          showToast(notice)
          return
        }
        await emitTo({ kind: 'Webview', label: `tool-${target}` }, TOOL_TOAST_EVENT, notice)
      }).catch(() => showToast(notice))
  }, [showToast])

  const reportShellError = useCallback((cause: unknown, context?: string) => {
    notify({ tone: 'error', message: errorMessage(cause, context) })
  }, [notify])

  const activateTool = useCallback((toolId: ToolId) => {
    setActiveTool(toolId)
    setVisitedTools((current) => current.has(toolId) ? current : new Set([...current, toolId]))
  }, [])

  useEffect(() => {
    let cancelled = false
    void desktopApi.getActiveWorkspaceTool().then((toolId) => {
      if (cancelled || hasNavigated.current) return
      const tool = productToolCatalog.find((item) => item.id === toolId && item.ready)
      activateTool(tool?.id ?? 'home')
    }).catch((cause: unknown) => {
      if (cancelled || hasNavigated.current) return
      activateTool('home')
      reportShellError(cause)
    })
    return () => { cancelled = true }
  }, [activateTool, reportShellError])

  useEffect(() => {
    if (settingsError) notify({ tone: 'error', message: settingsError })
  }, [notify, settingsError])
  useLayoutEffect(() => {
    const sidebar = sidebarRef.current
    if (!sidebar || commandPaletteOpen || settingsOpen || !settingsReady) return
    const bounds = sidebar.getBoundingClientRect()
    const selected = sidebar.querySelectorAll<HTMLElement>('.tool-button[aria-current="page"]')
    // Keep the scroll position if any copy in a custom group or Favorites is visible.
    if ([...selected].some(button => {
      const rect = button.getBoundingClientRect()
      return rect.top >= bounds.top && rect.bottom <= bounds.bottom
    })) return
    selected[0]?.scrollIntoView({ block: 'nearest' })
  }, [activeTool, commandPaletteOpen, settingsOpen, settingsReady, settings.layout.hideNavigationTitles, settings.layout.compactNavigation, locale])

  const hideNavigationTitles = settings.layout.hideNavigationTitles
  const sidebarToggleLabel = hideNavigationTitles ? t('shell.expand') : t('shell.collapse')
  const searchShortcut = displayShortcut(settings.shortcuts.search).replace('Cmd+', '⌘')
  const hiddenNavigationToolIds = new Set(settings.layout.hiddenNavigationToolIds)
  const recent = settings.tools.recent.filter(isToolId)
  const favorites = settings.layout.favoriteToolIds
    .filter(isToolId)
    .map((toolId) => toolCatalog.find((tool) => tool.id === toolId))
    .filter((tool): tool is NonNullable<typeof tool> => Boolean(tool && !tool.engineeringOnly))

  useEffect(() => {
    void runtimeApi.getInfo().then(setRuntimeInfo).catch((error: unknown) => {
      notify({ tone: 'error', message: error instanceof Error ? error.message : t('shell.readRuntimeError') })
    })
  }, [notify, t])

  useEffect(() => {
    if (!settingsReady || !settings.general.autoCheckUpdates || !window.__TAURI_INTERNALS__) return
    let cancelled = false
    const check = async () => {
      try {
        const result = await checkProductUpdate()
        if (cancelled || result?.status !== 'available' || result.downloadReady) return
        const version = result.latestVersion ?? ''
        if (settings.general.autoDownloadUpdates && result.downloadFileName) {
          await downloadProductUpdate()
        } else {
          notify({ tone: 'info', message: t('settings.updateAvailable', { version }) })
        }
      } catch (cause) {
        await reportProductError(toProductError(cause), 'application.update.scheduled-check')
      }
    }
    const startupTimer = window.setTimeout(() => void check(), 2_500)
    const interval = window.setInterval(() => void check(), 60 * 60 * 1_000)
    return () => {
      cancelled = true
      window.clearTimeout(startupTimer)
      window.clearInterval(interval)
    }
  }, [notify, settings.general.autoCheckUpdates, settings.general.autoDownloadUpdates, settingsReady, t])

  useWorkspaceShortcuts((shortcut) => {
    if (shortcut === 'search') setCommandPaletteOpen(true)
    else openSettings()
  })

  // Before the child WebView finishes hiding, neither overlay owns the keyboard.
  useEffect(() => {
    if (toolWindows.overlayReady || (!commandPaletteOpen && !customGroupsOpen)) return
    const cancelPendingOverlay = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat) return
      event.preventDefault()
      if (commandPaletteOpen) setCommandPaletteOpen(false)
      else setCustomGroupsOpen(false)
    }
    window.addEventListener('keydown', cancelPendingOverlay)
    return () => window.removeEventListener('keydown', cancelPendingOverlay)
  }, [commandPaletteOpen, customGroupsOpen, toolWindows.overlayReady])

  const handleSettingsRequest = useEffectEvent((category?: string) => {
    setCommandPaletteOpen(false)
    if (category === 'check-updates') {
      openSettings('about')
      void requestProductUpdateCheck(settings.general.autoDownloadUpdates)
    } else {
      openSettings(category)
    }
  })

  useEffect(() => {
    const handleOpenSettings = (event: Event) => handleSettingsRequest((event as CustomEvent<string | undefined>).detail)
    window.addEventListener(OPEN_SETTINGS_EVENT, handleOpenSettings)
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, handleOpenSettings)
  }, [])

  useEffect(() => {
    if (!window.__TAURI_INTERNALS__) return
    let dispose: (() => void) | undefined
    let cancelled = false
    void import('@tauri-apps/api/event').then(({ listen }) => listen(OPEN_COMMAND_PALETTE_EVENT, () => {
      setCommandPaletteOpen(true)
    })).then((unlisten) => {
      if (cancelled) unlisten()
      else dispose = unlisten
    }).catch(reportShellError)
    return () => { cancelled = true; dispose?.() }
  }, [reportShellError])

  useEffect(() => {
    if (!settingsReady || settings.commandPalette || settingsError) return
    try {
      const stored = localStorage.getItem(LEGACY_PALETTE_KEY)
      if (!stored) return
      const legacy = normalizeCommandPaletteState(JSON.parse(stored))
      void updateCommandPalette({ type: 'initialize' }, legacy)
        .then(() => localStorage.removeItem(LEGACY_PALETTE_KEY))
        .catch(reportShellError)
    } catch (cause) {
      reportShellError(cause)
    }
  }, [settingsReady, settings.commandPalette, settingsError, updateCommandPalette, reportShellError])

  const syncTray = useEffectEvent(() => {
    void syncTrayQuickActions(settings.commandPalette, (id) => {
      const action = commandActions.find((item) => item.id === id)
      return action ? commandLabel(action.titleKey) : id
    }).catch(reportShellError)
  })
  const pinnedActions = settings.commandPalette?.pinnedActionIds.join(',')
  useEffect(() => {
    if (settingsReady) syncTray()
  }, [settings.general.language, settingsReady, pinnedActions])

  useEffect(() => {
    if (!window.__TAURI_INTERNALS__) {
      const open = (event: Event) => openToolRef.current((event as CustomEvent<ToolId>).detail)
      window.addEventListener(previewOpenToolEvent, open)
      return () => window.removeEventListener(previewOpenToolEvent, open)
    }
    let disposed = false
    const stops: Array<() => void> = []
    void import('@tauri-apps/api/event').then(async ({ listen }) => {
      const stopAction = await listen<string>('mootool://run-command-action', (event) => {
        const actionId = event.payload
        if (!isCommandActionId(actionId)) return
        setCommandActionRequest((current) => ({ actionId, sequence: (current?.sequence ?? 0) + 1 }))
        setCommandPaletteOpen(true)
      })
      const stopTool = await listen<string>('mootool://open-tool', (event) => {
        if (isToolId(event.payload)) openToolRef.current(event.payload)
      })
      const stopSettings = await listen<string | null>(OPEN_SETTINGS_EVENT, (event) => {
        if (!disposed) handleSettingsRequest(event.payload ?? undefined)
      })
      const stopNotice = await listen<ToastNotice>('mootool://tray-notice', ({ payload }) => {
        if (!disposed) notify(payload)
      })
      if (disposed) {
        stopAction()
        stopTool()
        stopSettings()
        stopNotice()
      } else {
        stops.push(stopAction, stopTool, stopSettings, stopNotice)
        await externalFilesReady()
      }
    }).catch(reportShellError)
    return () => {
      disposed = true
      stops.forEach((stop) => stop())
    }
  }, [notify, reportShellError])

  useEffect(() => {
    let unlisten: (() => void) | undefined
    let cancelled = false
    void desktopApi.subscribeCloseRequested((request) => {
      if (!cancelled) {
        setRememberCloseChoice(false)
        setCloseRequest(request)
      }
    }).then((dispose) => {
      if (cancelled) dispose()
      else unlisten = dispose
    }).catch(reportShellError)
    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [reportShellError])

  useEffect(() => {
    if (!window.__TAURI_INTERNALS__) return
    let unlisten: (() => void) | undefined
    let cancelled = false
    void import('@tauri-apps/api/window')
      .then(({ getCurrentWindow }) => getCurrentWindow().onCloseRequested((event) => {
        // Rust owns the close policy and resolves it through the custom dialog.
        // Keep Tauri's built-in listener from destroying the WebviewWindow first.
        event.preventDefault()
      }))
      .then((dispose) => {
        if (cancelled) dispose()
        else unlisten = dispose
      })
      .catch(reportShellError)
    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [reportShellError])

  function dismissMigrationHint(goToImport = false): void {
    setMigrationHintHandled(true)
    void save((current) => ({ ...current, general: { ...current.general, legacyMigrationHintDismissed: true } })).catch(reportShellError)
    if (goToImport) openSettings('data', true)
  }

  async function resolveClose(decision: DesktopCloseDecision): Promise<void> {
    if (resolvingClose.current) return
    resolvingClose.current = true
    try {
      if (rememberCloseChoice && decision !== 'cancel') {
        await save((current) => ({
          ...current,
          general: {
            ...current.general,
            closeBehavior: decision === 'quit' ? 'quit' : 'hide'
          }
        }))
      }
      await desktopApi.resolveCloseRequest(decision)
      setCloseRequest(undefined)
    } catch (cause) {
      reportShellError(cause)
    } finally {
      resolvingClose.current = false
    }
  }

  const visibleGroups = useMemo(() => toolGroups.map((group) => ({
    group,
    tools: navigationToolCatalog.filter((tool) => !hiddenNavigationToolIds.has(tool.id) && tool.group === group)
  })).filter(({ tools }) => tools.length > 0), [settings.layout.hiddenNavigationToolIds, toolTitle])
  const visibleCustomGroups = useMemo(() => settings.layout.customGroups.map((group) => ({
    ...group,
    tools: group.toolIds
      .map((toolId) => productToolCatalog.find((tool) => tool.id === toolId))
      .filter((tool): tool is NonNullable<typeof tool> => Boolean(tool))
  })).filter((group) => group.tools.length > 0), [settings.layout.customGroups])

  function navigateToTool(toolId: ToolId): void {
    hasNavigated.current = true
    hideSettings()
    activateTool(toolId)
    if (toolId === 'home' || productToolCatalog.some((tool) => tool.id === toolId)) {
      void desktopApi.setActiveWorkspaceTool(toolId).catch(reportShellError)
    }
  }

  function openTool(toolId: ToolId): void {
    const tool = toolCatalog.find((item) => item.id === toolId)
    if (tool && !tool.ready) {
      notify({ tone: 'info', message: t('shell.queued', { tool: toolTitle(tool) }) })
      return
    }
    navigateToTool(toolId)
    if (toolId !== 'home' && settingsReady) {
      void historyApi.record({
        id: crypto.randomUUID(),
        toolId,
        action: t('history.action.openTool'),
        summary: t('history.summary.openTool', { tool: tool ? toolTitle(tool) : toolId }),
        status: 'info',
        inputText: '',
        outputText: '',
        metadataJson: '{}',
        createdAt: Date.now()
      }, OPERATION_HISTORY_LIMIT).catch(reportShellError)
      void save((current) => ({
        ...current,
        tools: {
          ...current.tools,
          recent: [toolId, ...current.tools.recent.filter((item) => item !== toolId)].slice(0, 5)
        }
      })).catch(reportShellError)
    }
  }
  function openOrFocusTool(toolId: ToolId): void {
    openTool(toolId)
    if (toolId !== 'home' && toolId !== 'webview-lab' && toolWindows.detached.has(toolId)) {
      void shellToolWindows.focus(toolId).catch(reportShellError)
    }
  }
  openToolRef.current = openOrFocusTool

  function hideSettings(): void {
    setSettingsView((current) => current?.visible ? { ...current, visible: false } : current)
  }

  async function restoreOperation(entry: OperationHistory): Promise<void> {
    if (!isToolId(entry.toolId) || entry.toolId === 'home') return
    const toolId = entry.toolId
    try {
      await queueOperationRestore(entry)
    } catch (error) {
      reportShellError(error, 'history.restore.queue')
      return
    }
    navigateToTool(toolId)
    setHistoryOpen(false)
    notify({ tone: 'success', message: t('history.summary.restored', { tool: resolveToolName(toolId) }) })
  }

  function resolveToolName(toolId: ToolId): string {
    const tool = toolCatalog.find((item) => item.id === toolId)
    return tool ? toolTitle(tool) : toolId
  }

  function toggleSidebar(): void {
    if (!settingsReady) return
    void save((current) => ({
      ...current,
      layout: { ...current.layout, hideNavigationTitles: !current.layout.hideNavigationTitles }
    })).catch(reportShellError)
  }

  async function toggleFavorite(toolId: ToolId): Promise<void> {
    if (!settingsReady || !productToolCatalog.some(tool => tool.id === toolId)) return
    await save((current) => {
      const selected = current.layout.favoriteToolIds.includes(toolId)
      return {
        ...current,
        layout: {
          ...current.layout,
          favoriteToolIds: selected
            ? current.layout.favoriteToolIds.filter((item) => item !== toolId)
            : [...current.layout.favoriteToolIds, toolId]
        }
      }
    }).catch(reportShellError)
  }

  function windowAction(toolId: ToolId, title: string): NavWindowAction | undefined {
    if (!toolWindows.available || hideNavigationTitles || toolId === 'home' || toolId === 'editor-lab' || toolId === 'webview-lab') return undefined
    const detached = toolWindows.detached.has(toolId)
    return {
      toolId,
      detached,
      busy: toolWindows.pending.has(toolId),
      label: windowLabel(detached ? 'action.dockTool' : 'action.detachTool', { title }),
      onClick: () => {
        const bounds = workspaceRef.current?.getBoundingClientRect()
        if (!bounds) return
        const visible = activeTool === toolId && !workspaceOverlayOpen
        const { x, y, width, height } = bounds
        void toolWindows.toggle(toolId, { x, y, width, height }, visible)
          .catch(reportShellError)
      }
    }
  }

  function setLanguage(language: AppLanguage): void {
    void save((current) => ({
      ...current,
      general: { ...current.general, language }
    })).catch(reportShellError)
  }

  const shellClassName = [
    'app-shell',
    hideNavigationTitles ? 'app-shell--compact' : '',
    settings.layout.compactNavigation ? 'app-shell--compact-nav' : '',
    settings.layout.showSeparators ? 'app-shell--nav-separators' : '',
    settings.appearance.unifiedBackground ? 'app-shell--unified-background' : '',
    settingsOpen || (activeTool !== null && activeTool !== 'home') ? 'app-shell--immersive-tool' : '',
    settingsOpen ? 'app-shell--settings' : '',
    `app-shell--nav-${settings.layout.navigationStyle}`
  ].filter(Boolean).join(' ')
  const showUpdateNotesPlaceholder = updateOverlay.notes && !settingsOpen && activeTool !== null && activeTool !== 'home'
    && (activeTool === 'webview-lab' || !toolWindows.detached.has(activeTool))

  return (
    <main className={shellClassName}>
      <div className="window-drag-region" data-tauri-drag-region />
      <aside className="sidebar">
        <div className="toolbar-spacer" data-tauri-drag-region />
        <div className="sidebar-actions">
          <SidebarTooltip content={sidebarToggleLabel} side="bottom">
            <button
              className="icon-ghost"
              type="button"
              aria-label={sidebarToggleLabel}
              aria-pressed={hideNavigationTitles}
              onClick={toggleSidebar}
            >
              {hideNavigationTitles ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
          </SidebarTooltip>
          <SidebarTooltip content={`${t('shell.search')} · ${searchShortcut}`} side="bottom">
            <button
              className="icon-ghost"
              type="button"
              aria-label={t('shell.search')}
              onClick={(event) => {
                event.currentTarget.focus({ preventScroll: true })
                setCommandPaletteOpen(true)
              }}
            >
              <Search size={17} />
            </button>
          </SidebarTooltip>
          {!hideNavigationTitles && (
            <SidebarTooltip content={t('shell.groups')} side="bottom">
              <button className="icon-ghost sidebar-group-manage" type="button" aria-label={t('shell.groups')} disabled={!settingsReady}
                onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setCustomGroupsOpen(true) }}>
                <FolderCog size={17} />
              </button>
            </SidebarTooltip>
          )}
        </div>

        <div ref={sidebarRef} className="sidebar-scroll">
        <nav className="tool-nav" aria-label={t('shell.navigation')}>
          <NavButton
            icon={homeTool.icon}
            label="MooTool"
            active={!settingsOpen && activeTool === 'home'}
            compact={hideNavigationTitles}
            onClick={() => openTool('home')}
          />
          {favorites.length > 0 && (
            <section className="nav-group tool-group nav-group--favorites" aria-label={t('shell.favorites')}>
              <h2><Star />{t('shell.favorites')}</h2>
              {favorites.map((tool) => (
                <NavButton
                  key={`favorite-${tool.id}`}
                  icon={tool.icon}
                  label={toolTitle(tool)}
                  active={!settingsOpen && activeTool === tool.id}
                  compact={hideNavigationTitles}
                  favorite
                  windowAction={windowAction(tool.id, toolTitle(tool))}
                  onToggleFavorite={() => toggleFavorite(tool.id)}
                  onClick={() => openTool(tool.id)}
                />
              ))}
            </section>
          )}
          {!hideNavigationTitles && visibleCustomGroups.map((group) => (
            <section className="nav-group tool-group tool-group--custom nav-group--custom" key={group.id}>
              <h2>{group.name}</h2>
              {group.tools.map((tool) => (
                <NavButton
                  key={`${group.id}-${tool.id}`}
                  icon={tool.icon}
                  label={toolTitle(tool)}
                  active={!settingsOpen && activeTool === tool.id}
                  compact={hideNavigationTitles}
                  favorite={settings.layout.favoriteToolIds.includes(tool.id)}
                  windowAction={windowAction(tool.id, toolTitle(tool))}
                  onToggleFavorite={() => toggleFavorite(tool.id)}
                  onClick={() => openTool(tool.id)}
                />
              ))}
            </section>
          ))}
          {!hideNavigationTitles && (favorites.length > 0 || visibleCustomGroups.length > 0) && visibleGroups.length > 0 && <div className="tool-group-divider">{t('shell.allTools')}</div>}
          {visibleGroups.map(({ group, tools }) => (
            <section className="nav-group tool-group" key={group}>
              <h2>{groupTitle(group)}</h2>
              {tools.map((tool) => (
                <NavButton
                  key={tool.id}
                  icon={tool.icon}
                  label={toolTitle(tool)}
                  active={!settingsOpen && activeTool === tool.id}
                  compact={hideNavigationTitles}
                  planned={!tool.ready}
                  favorite={settings.layout.favoriteToolIds.includes(tool.id)}
                  windowAction={tool.ready ? windowAction(tool.id, toolTitle(tool)) : undefined}
                  onToggleFavorite={tool.engineeringOnly ? undefined : () => toggleFavorite(tool.id)}
                  onClick={() => openTool(tool.id)}
                />
              ))}
            </section>
          ))}

        </nav>
          {settings.layout.showRecent && (
            <section className="recent-group recent-section">
              <button className="section-title" type="button" aria-expanded={!recentCollapsed} onClick={() => setRecentCollapsed((current) => !current)}>
                <span>{t('shell.recent')}</span>
                <ChevronDown size={14} />
              </button>
              {!recentCollapsed && <div className="recent-list">
                {recent.length === 0 && <p className="recent-empty">{t('shell.recentEmpty')}</p>}
                {recent.map((toolId, index) => {
                  const tool = toolCatalog.find((item) => item.id === toolId)
                  return tool && (
                    <button className="recent-item" type="button" key={toolId} onClick={() => openTool(toolId)}>
                      <span className={index === 0 ? 'recent-dot recent-dot--blue' : 'recent-dot'} />
                      <span>{toolTitle(tool)}</span>
                    </button>
                  )
                })}
              </div>}
            </section>
          )}
        </div>

        <SidebarUpdateSlot onOverlayChange={setUpdateOverlay} />
        <footer className="sidebar-footer">
          <div className="brand-lockup brand-mark">
            <div className="sidebar-brand-icon">
              <img className="brand-symbol" src={brandLogo} alt="" aria-hidden="true" draggable={false} />
              {settings.privacy.privateMode && settingsReady && (
                <button className="sidebar-private-badge" type="button" aria-label={t('settings.privacy.mode')}
                  title={t('settings.privacy.mode')} onClick={() => openSettings('data')}>
                  <ShieldCheck size={12} aria-hidden="true" />
                </button>
              )}
            </div>
            <span>MooTool</span>
          </div>
          <div className="footer-actions footer-controls">
            <label className="language-menu">
              <Languages size={14} aria-hidden="true" />
              <select
                aria-label={t('settings.language')}
                value={locale}
                onChange={(event) => setLanguage(event.target.value as AppLanguage)}
              >
                <option value="zh-CN">中</option>
                <option value="en-US">EN</option>
                <option value="ja-JP">日</option>
              </select>
            </label>
            <SidebarTooltip content={t('shell.settings')} side="top">
              <button
                className="icon-ghost sidebar-settings-button"
                type="button"
                aria-label={t('shell.settings')}
                aria-current={settingsOpen ? 'page' : undefined}
                onClick={() => openSettings()}
              >
                <Settings size={17} />
              </button>
            </SidebarTooltip>
          </div>
        </footer>
      </aside>

      <section className="workspace" ref={workspaceRef}>
        <div className={!settingsOpen && activeTool === 'home' ? 'view-layer' : 'view-layer view-layer--hidden'}>
          <HomePage runtimeInfo={runtimeInfo} />
        </div>
        <WorkspaceToolActivity.Provider value={toolWindows.reportActivity}>
          {toolHosts.map(({ id, Host }) => visitedTools.has(id) && (
            <div className={!settingsOpen && activeTool === id && !showUpdateNotesPlaceholder ? 'view-layer' : 'view-layer view-layer--hidden'} key={id}>
              <Host active={activeTool === id && !workspaceOverlayOpen} />
            </div>
          ))}
        </WorkspaceToolActivity.Provider>
        {showUpdateNotesPlaceholder && (
          <section className="update-notes-workspace-placeholder" role="status">
            <span><Megaphone size={30} aria-hidden="true" /></span>
            <h1>{t('shell.updateNotesTitle')}</h1>
            <p>{t('shell.updateNotesDetail', { tool: resolveToolName(activeTool) })}</p>
          </section>
        )}
        {settingsView && <div className={settingsOpen ? 'view-layer' : 'view-layer view-layer--hidden'}>
          <Suspense fallback={<div className="workspace-loading">{t('settings.loading')}</div>}>
            <SettingsSurface active={settingsOpen} categoryRequest={settingsView} onBack={() => setSettingsView(undefined)} />
          </Suspense>
        </div>}
        {migrationHintOpen && <ToolDialog title={t('migrationHint.title')} closeLabel={t('settings.close')}
          width={480} onClose={dismissMigrationHint} footer={<>
            <button className="tool-dialog-command" type="button" onClick={() => dismissMigrationHint()}>{t('migrationHint.dismiss')}</button>
            <button className="tool-dialog-command tool-dialog-command--primary" type="button" onClick={() => dismissMigrationHint(true)}>
              <Settings size={14} />{t('migrationHint.openSettings')}
            </button>
          </>}>
          <p className="tool-dialog-message migration-hint-message">{t('migrationHint.body')}</p>
        </ToolDialog>}
        {customGroupsOpen && toolWindows.overlayReady && <CustomGroupDialog onClose={() => setCustomGroupsOpen(false)} />}
        <CommandPalette
          open={commandPaletteOpen}
          focusReady={toolWindows.overlayReady}
          actionRequest={commandActionRequest}
          onClose={() => setCommandPaletteOpen(false)}
          onToggleFavorite={toggleFavorite}
          onOpenTool={(id, destination) => {
            if (destination) void queueToolDestination(id, destination).catch(reportShellError)
            openOrFocusTool(id)
          }}
          onOpenImportedTool={openOrFocusTool}
          onOpenHistory={() => { setCommandPaletteOpen(false); setHistoryOpen(true) }}
        />
        {historyOpen && <HistoryPanel limit={OPERATION_HISTORY_LIMIT} onClose={() => setHistoryOpen(false)} onRestore={restoreOperation} />}
        {closeRequest && (
          <ToolDialog title={t('closeDialog.title')} closeLabel={t('settings.close')} width={460}
            onClose={() => void resolveClose('cancel')}
            footer={<>
              <button className="tool-dialog-command" type="button" data-dialog-initial-focus onClick={() => void resolveClose('hide')}>
                {t(closeRequest.canMinimizeToTray || shortcutPlatform() === 'darwin' ? 'closeDialog.hide' : 'settings.closeMinimize')}
              </button>
              <button className="tool-dialog-command tool-dialog-command--danger" type="button" onClick={() => void resolveClose('quit')}>
                {t('closeDialog.quit')}
              </button>
              <button className="tool-dialog-command" type="button" onClick={() => void resolveClose('cancel')}>
                {t('closeDialog.cancel')}
              </button>
            </>}>
            <p className="tool-dialog-message">{t('closeDialog.body')}</p>
            <label className="desktop-dialog-remember">
              <input type="checkbox" checked={rememberCloseChoice}
                onChange={(event) => setRememberCloseChoice(event.target.checked)} />
              {t('closeDialog.remember')}
            </label>
          </ToolDialog>
        )}
      </section>
    </main>
  )
}

function isToolId(value: string): value is ToolId {
  return value === 'home' || toolCatalog.some((tool) => tool.id === value)
}

interface NavWindowAction {
  toolId: ToolId
  detached: boolean
  busy: boolean
  label: string
  onClick(): void
}

function NavButton({
  icon: Icon,
  label,
  active,
  compact,
  planned = false,
  favorite = false,
  windowAction,
  onToggleFavorite,
  onClick
}: {
  icon: typeof Boxes
  label: string
  active: boolean
  compact: boolean
  planned?: boolean
  favorite?: boolean
  windowAction?: NavWindowAction
  onToggleFavorite?(): void
  onClick(): void
}) {
  const { t } = useI18n()
  const favoriteLabel = t(favorite ? 'shell.unfavoriteTool' : 'shell.favoriteTool', { tool: label })
  const WindowIcon = windowAction?.detached ? PanelTopClose : PanelTopOpen
  const button = (
    <button
      className={`nav-button tool-button ${active ? 'nav-button--active tool-button--active' : ''}`}
      type="button"
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
    >
      <Icon />
      <span>{label}</span>
      {planned && <i aria-label={t('shell.planned')} />}
    </button>
  )
  return (
    <div className={[
      'nav-button-row tool-button-row',
      onToggleFavorite && !compact ? 'nav-button-row--favoritable' : '',
      windowAction ? 'nav-button-row--window-action' : ''
    ].filter(Boolean).join(' ')}>
      {compact ? <SidebarTooltip content={label} side="inside">{button}</SidebarTooltip> : button}
      {onToggleFavorite && !compact && (
        <button
          className={favorite ? 'nav-favorite nav-favorite--active' : 'nav-favorite'}
          type="button"
          aria-label={favoriteLabel}
          title={favoriteLabel}
          aria-pressed={favorite}
          onClick={onToggleFavorite}
        >
          <Star />
        </button>
      )}
      {windowAction && <button
        className={windowAction.detached ? 'nav-window-action nav-window-action--detached' : 'nav-window-action'}
        type="button"
        aria-label={windowAction.label}
        title={windowAction.label}
        data-tool-window-action={windowAction.toolId}
        disabled={windowAction.busy}
        onClick={windowAction.onClick}
      ><WindowIcon /></button>}
    </div>
  )
}
