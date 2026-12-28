import '@/shared/styles/privacy.css'
import { ChevronDown, FolderCog, Languages, LocateFixed, Megaphone, PanelLeftClose, PanelLeftOpen, PanelTopClose, Search, Settings, Shield, ShieldOff, Star } from 'lucide-react'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useAppStore } from '@/app/appStore'
import { toolById, toolGroups, type ToolId } from '@/app/toolRegistry'
import { CommandPalette } from '@/features/search/CommandPalette'
import { BrandIcon } from '@/shared/components/BrandIcon'
import { ToolButton } from '@/shared/components/ToolButton'
import { Tooltip } from '@/shared/components/Tooltip'
import { ToolActivityProvider } from '@/shared/components/ToolActivity'
import { fallbackCleanTools, selectIdleToolEvictions, toolCacheSweepMs } from '@/shared/contracts/toolViewCache'
import type { ToolDestination, ToolNavigation, ToolWindowSnapshot } from '@/shared/contracts/app'
import { useI18n } from '@/shared/i18n/I18nProvider'
import { LegacyMigrationHintDialog } from '@/features/settings/LegacyMigrationHintDialog'
import { useToast } from '@/shared/feedback/ToastProvider'
import { useSettings } from '@/features/settings/SettingsProvider'
import { CustomGroupManager } from './CustomGroupManager'
import { UpdateReadyAction } from './UpdateReadyAction'
import { isImmersiveToolId } from './immersiveTools'

const SettingsPage = lazy(() => import('@/features/settings/SettingsWindow').then(module => ({ default: module.SettingsPage })))

export function Workbench() {
  const { language, languageLabels, languages, setLanguage, t } = useI18n()
  const { settings, updateSettings } = useSettings()
  const activeToolId = useAppStore((state) => state.activeToolId)
  const recentToolIds = useAppStore((state) => state.recentToolIds)
  const hydrate = useAppStore((state) => state.hydrate)
  const hydrated = useAppStore((state) => state.hydrated)
  const openTool = useAppStore((state) => state.openTool)
  const searchOpen = useAppStore((state) => state.searchOpen)
  const setSearchOpen = useAppStore((state) => state.setSearchOpen)
  const requestCommandAction = useAppStore((state) => state.requestCommandAction)
  const [recentCollapsed, setRecentCollapsed] = useState(false)
  const [groupManagerOpen, setGroupManagerOpen] = useState(false)
  const [updateNotesOpen, setUpdateNotesOpen] = useState(false)
  const [settingsCategory, setSettingsCategory] = useState<string | null>(null)
  const [toolWindows, setToolWindows] = useState<ToolWindowSnapshot>({ enabled: window.mootool.toolWindowsEnabled, activeToolId: 'mootool', tools: [] })
  const [mountedToolIds, setMountedToolIds] = useState<ToolId[]>([])
  const fallbackIdleTimes = useRef(new Map<ToolId, number>())
  const fallbackProtected = useRef(new Set<ToolId>())
  const fallbackActive = useRef<ToolId>('mootool')
  const workspaceRef = useRef<HTMLElement>(null)
  const sidebarRef = useRef<HTMLDivElement>(null)
  const pendingDestination = useRef<ToolDestination | undefined>(undefined)
  const [inlineNavigation, setInlineNavigation] = useState<(ToolNavigation & { toolId: ToolId }) | null>(null)
  const activeTool = toolById.get(activeToolId) ?? toolById.get('mootool')!
  const activeToolWindow = activeTool.id === 'mootool' ? undefined : toolWindows.tools.find((item) => item.toolId === activeTool.id)
  const renderedToolIds = mountedToolIds.includes(activeTool.id) ? mountedToolIds : [...mountedToolIds, activeTool.id]
  const hiddenNavigationToolIds = new Set(settings.layout.hiddenNavigationToolIds)
  const visibleBuiltinToolCount = toolGroups.reduce((count, group) => count + group.toolIds.filter((toolId) => !hiddenNavigationToolIds.has(toolId)).length, 0)
  const settingsPageOpen = settingsCategory !== null
  const workspaceOverlayOpen = searchOpen || groupManagerOpen || updateNotesOpen || settingsPageOpen
  const workspaceOverlayReady = !toolWindows.enabled || toolWindows.activeToolId === 'mootool'
  const dockedToolViewActive = toolWindows.enabled
    && !workspaceOverlayOpen
    && activeTool.id !== 'mootool'
    && toolWindows.activeToolId === activeTool.id
    && activeToolWindow?.ready === true
    && !activeToolWindow.detached

  const toast = useToast()
  const favorites = settings.layout.favoriteToolIds

  async function toggleFavorite(toolId: ToolId) {
    const favoriteToolIds = favorites.includes(toolId) ? favorites.filter(id => id !== toolId) : [...favorites, toolId]
    try {
      await updateSettings({ layout: { favoriteToolIds } })
    } catch {
      toast.error(t('app.nav.favoriteFailed'))
    }
  }

  function renderToolButton(toolId: ToolId) {
    const tool = toolById.get(toolId)
    if (!tool || toolId === 'mootool') return null
    const label = t(tool.titleKey)
    const detached = toolWindows.tools.some(item => item.toolId === toolId && item.detached)
    const compact = settings.layout.hideNavigationTitles
    const favorite = favorites.includes(toolId)
    return (
      <ToolButton
        key={toolId}
        icon={tool.icon}
        label={label}
        tooltip={compact ? label : undefined}
        active={!settingsPageOpen && activeToolId === toolId}
        favorite={favorite}
        favoriteLabel={t(favorite ? 'app.nav.unfavorite' : 'app.nav.favorite', { tool: label })}
        onFavorite={compact ? undefined : () => void toggleFavorite(toolId)}
        detached={detached}
        windowActionLabel={!compact && toolWindows.enabled ? t(detached ? 'toolWindow.dockTool' : 'toolWindow.detachTool', { tool: label }) : undefined}
        onWindowAction={() => {
          if (detached) void window.mootool.dockToolWindow(toolId)
          else void window.mootool.detachToolWindow(toolId)
        }}
        onClick={() => {
          setSettingsCategory(null)
          openTool(toolId)
        }}
      />
    )
  }

  useEffect(() => {
    let cancelled = false
    void hydrate().then(() => { if (!cancelled) void window.mootool.readyForFileOpen() })
    const unsubscribeNavigation = window.mootool.onNavigate((event) => {
      if (event === 'focus-search') {
        setSearchOpen(true)
      } else if (event.type === 'run-command-action') {
        requestCommandAction(event.actionId)
      } else if (event.type === 'open-tool') {
        setSettingsCategory(null)
        openTool(event.toolId)
      } else if (event.type === 'open-settings') {
        setSettingsCategory(event.category ?? 'general')
      }
    })
    const unsubscribeToolWindows = window.mootool.onToolWindowSnapshotChange(setToolWindows)
    void window.mootool.getToolWindowSnapshot().then(setToolWindows)
    return () => {
      cancelled = true
      unsubscribeNavigation()
      unsubscribeToolWindows()
    }
  }, [hydrate, openTool, setSearchOpen, requestCommandAction])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (settingsPageOpen && event.key === 'Escape' && !event.repeat && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
        event.preventDefault()
        setSettingsCategory(null)
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLocaleLowerCase() === 'k') {
        event.preventDefault()
        setSearchOpen(true)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [setSearchOpen, settingsPageOpen])

  useEffect(() => {
    if (!hydrated || !toolWindows.enabled) return
    const destination = workspaceOverlayOpen ? undefined : pendingDestination.current
    if (!workspaceOverlayOpen) pendingDestination.current = undefined
    void window.mootool.activateToolView(workspaceOverlayOpen ? 'mootool' : activeTool.id, destination).then(setToolWindows)
  }, [activeTool.id, hydrated, toolWindows.enabled, workspaceOverlayOpen])

  useLayoutEffect(() => {
    const sidebar = sidebarRef.current
    if (!sidebar || searchOpen || settingsPageOpen) return
    const selected = sidebar.querySelectorAll<HTMLElement>('.tool-button[aria-current="page"]')
    const bounds = sidebar.getBoundingClientRect()
    // A tool can also appear in a custom group. Leave an already visible copy in place.
    if ([...selected].some(button => {
      const rect = button.getBoundingClientRect()
      return rect.top >= bounds.top && rect.bottom <= bounds.bottom
    })) return
    selected[0]?.scrollIntoView({ block: 'nearest' })
  }, [activeTool.id, searchOpen, settingsPageOpen, hydrated, settings.layout.hideNavigationTitles, settings.layout.compactNavigation, language])

  function trimFallbackSessions(current: ToolId[]): ToolId[] {
    const now = Date.now()
    const removable = selectIdleToolEvictions(current
      .filter(id => id !== fallbackActive.current && fallbackCleanTools.has(id) && !fallbackProtected.current.has(id))
      .map(toolId => ({ toolId, idleSince: fallbackIdleTimes.current.get(toolId) ?? now })), now)
    if (!removable.length) return current
    return current.filter(id => !removable.includes(id))
  }

  useLayoutEffect(() => {
    if (toolWindows.enabled) return
    if (fallbackActive.current !== activeTool.id) fallbackIdleTimes.current.set(fallbackActive.current, Date.now())
    fallbackActive.current = activeTool.id
    setMountedToolIds(current => trimFallbackSessions(current.includes(activeTool.id) ? current : [...current, activeTool.id]))
  }, [activeTool.id, toolWindows.enabled])

  useEffect(() => {
    if (toolWindows.enabled) return
    const timer = window.setInterval(() => setMountedToolIds(trimFallbackSessions), toolCacheSweepMs)
    return () => window.clearInterval(timer)
  }, [toolWindows.enabled])

  useLayoutEffect(() => {
    const workspace = workspaceRef.current
    if (!workspace) return
    const updateBounds = () => {
      const bounds = workspace.getBoundingClientRect()
      if (bounds.width <= 0 || bounds.height <= 0) return
      void window.mootool.setToolWorkspaceBounds({
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height
      }).then(setToolWindows)
    }
    updateBounds()
    const observer = new ResizeObserver(updateBounds)
    observer.observe(workspace)
    window.addEventListener('resize', updateBounds)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', updateBounds)
    }
  }, [])

  const shellClassName = [
    'app-shell',
    settings.layout.compactNavigation ? 'app-shell--compact-nav' : '',
    settings.layout.showSeparators ? 'app-shell--nav-separators' : '',
    settings.layout.hideNavigationTitles ? 'app-shell--hide-nav-titles' : '',
    settings.appearance.unifiedBackground ? 'app-shell--unified-background' : '',
    dockedToolViewActive ? 'app-shell--tool-view-docked' : '',
    settingsPageOpen ? 'app-shell--settings-page' : '',
    !settingsPageOpen && isImmersiveToolId(activeTool.id) ? 'app-shell--immersive-tool' : '',
    `app-shell--nav-${settings.layout.navigationStyle}`
  ].filter(Boolean).join(' ')

  return (
    <main className={shellClassName}>
      <div className="window-drag window-drag-region" aria-hidden="true" />

      <aside className="sidebar">
        <div className="window-drag toolbar-spacer" />

        <div className="sidebar-actions">
          <Tooltip content={settings.layout.hideNavigationTitles ? t('app.nav.expand') : t('app.nav.collapse')} side="bottom">
            <button
              className="icon-ghost"
              type="button"
              aria-label={settings.layout.hideNavigationTitles ? t('app.nav.expand') : t('app.nav.collapse')}
              aria-pressed={settings.layout.hideNavigationTitles}
              onClick={() => { void updateSettings({ layout: { hideNavigationTitles: !settings.layout.hideNavigationTitles } }).catch(() => undefined) }}
            >
              {settings.layout.hideNavigationTitles ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
          </Tooltip>
          <Tooltip content={`${t('app.nav.search')} · ${window.mootool.platform === 'darwin' ? '⌘K' : 'Ctrl+K'}`} side="bottom">
            <button className="icon-ghost" type="button" aria-label={t('app.nav.search')} onClick={() => setSearchOpen(true)}>
              <Search size={17} />
            </button>
          </Tooltip>
          <Tooltip content={t('app.nav.manageGroups')} side="bottom">
            <button className="icon-ghost sidebar-group-manage" type="button" aria-label={t('app.nav.manageGroups')} onClick={() => setGroupManagerOpen(true)}>
              <FolderCog size={17} />
            </button>
          </Tooltip>
        </div>

        <div className="sidebar-scroll" ref={sidebarRef}>
          <nav className="tool-nav" aria-label={t('app.nav.tools')}>
            <ToolButton
              icon={toolById.get('mootool')!.icon}
              label={t('app.nav.home')}
              tooltip={settings.layout.hideNavigationTitles ? t('app.nav.home') : undefined}
              active={!settingsPageOpen && activeToolId === 'mootool'}
              onClick={() => {
                setSettingsCategory(null)
                openTool('mootool')
              }}
            />

            {favorites.length > 0 && (
              <section className="tool-group tool-group--favorites" aria-label={t('app.nav.favorites')}>
                <h2><Star size={12} />{t('app.nav.favorites')}</h2>
                {favorites.map(renderToolButton)}
              </section>
            )}

            {settings.layout.customGroups.map(group => group.toolIds.length > 0 && (
              <section className="tool-group tool-group--custom" key={group.id}>
                <h2>{group.name}</h2>
                {group.toolIds.map(renderToolButton)}
              </section>
            ))}

            {(favorites.length > 0 || settings.layout.customGroups.length > 0) && visibleBuiltinToolCount > 0 && <div className="tool-group-divider">{t('app.group.all')}</div>}

            {toolGroups.map((group) => {
              const visibleToolIds = group.toolIds.filter((toolId) => !hiddenNavigationToolIds.has(toolId))
              if (visibleToolIds.length === 0) return null
              return (
                <section className="tool-group" key={group.id}>
                  <h2>{t(group.titleKey)}</h2>
                  {visibleToolIds.map(renderToolButton)}
                </section>
              )
            })}
          </nav>

          {settings.layout.showRecent && <section className="recent-section">
            <button className="section-title" type="button" aria-expanded={!recentCollapsed} onClick={() => setRecentCollapsed((collapsed) => !collapsed)}>
              <span>{t('app.nav.recent')}</span>
              <ChevronDown size={14} />
            </button>
            {!recentCollapsed && <div className="recent-list">
              {recentToolIds.length === 0 ? (
                <p className="recent-empty">{t('app.recent.empty')}</p>
              ) : recentToolIds.map((toolId, index) => {
                const tool = toolById.get(toolId)
                if (!tool) {
                  return null
                }
                return (
                  <button className="recent-item" type="button" key={tool.id} onClick={() => {
                    setSettingsCategory(null)
                    openTool(tool.id)
                  }}>
                    <span className={index === 0 ? 'recent-dot recent-dot--blue' : 'recent-dot'} />
                    <span>{t(tool.titleKey)}</span>
                  </button>
                )
              })}
            </div>}
          </section>}
        </div>

        <UpdateReadyAction onNotesVisibilityChange={setUpdateNotesOpen} />
        <Tooltip content={t(settings.privacy.privateMode ? 'privacy.enabled' : 'privacy.disabled')} side="right">
          <button className="sidebar-private-toggle" type="button" aria-label={t('privacy.privateMode')} aria-pressed={settings.privacy.privateMode}
            onClick={() => { void updateSettings({ privacy: { privateMode: !settings.privacy.privateMode } }).catch(() => toast.error(t('privacy.toggleFailed'))) }}>
            {settings.privacy.privateMode ? <Shield size={15} /> : <ShieldOff size={15} />}
            {!settings.layout.hideNavigationTitles && <span>{t(settings.privacy.privateMode ? 'privacy.enabled' : 'privacy.disabled')}</span>}
          </button>
        </Tooltip>

        <div className="sidebar-footer">
          <div className="brand-mark">
            <BrandIcon size={24} />
            <span>MooTool</span>
          </div>
          <div className="footer-controls">
            <label className="language-menu">
              <Languages size={14} aria-hidden="true" />
              <select aria-label={t('settings.language')} value={language} onChange={(event) => setLanguage(event.target.value as typeof language)}>
                {languages.map((item) => <option value={item} key={item}>{languageLabels[item]}</option>)}
              </select>
            </label>
            <Tooltip content={t('app.nav.settings')} side="top">
              <button
                className="icon-ghost sidebar-settings-button"
                type="button"
                aria-label={t('app.nav.settings')}
                aria-current={settingsPageOpen ? 'page' : undefined}
                onClick={() => window.mootool.openSettings()}
              >
                <Settings size={17} />
              </button>
            </Tooltip>
          </div>
        </div>
      </aside>

      <section className="workspace" ref={workspaceRef}>
        {!toolWindows.enabled && renderedToolIds.map((toolId) => {
          const definition = toolById.get(toolId)
          const ToolComponent = definition?.component
          const active = toolId === activeTool.id
          if (!definition) return null
          return (
            <ToolActivityProvider active={active} key={toolId} navigation={inlineNavigation?.toolId === toolId ? inlineNavigation : undefined}>
              <div className="workspace-tool-session" hidden={!active || settingsPageOpen}
                onPointerDownCapture={() => fallbackProtected.current.add(toolId)}
                onClickCapture={() => fallbackProtected.current.add(toolId)}
                onKeyDownCapture={() => fallbackProtected.current.add(toolId)}
                onInputCapture={() => fallbackProtected.current.add(toolId)}
                onChangeCapture={() => fallbackProtected.current.add(toolId)}
                onDropCapture={() => fallbackProtected.current.add(toolId)}
                onPasteCapture={() => fallbackProtected.current.add(toolId)}>
                <Suspense fallback={active ? <div className="workspace-loading">{t('common.loading')}</div> : null}>
                  {ToolComponent ? <ToolComponent /> : null}
                </Suspense>
              </div>
            </ToolActivityProvider>
          )
        })}
        {settingsPageOpen ? (
          <Suspense fallback={<div className="workspace-loading">{t('common.loading')}</div>}><SettingsPage initialCategory={settingsCategory} onBack={() => setSettingsCategory(null)} /></Suspense>
        ) : !toolWindows.enabled ? null : activeTool.id === 'mootool' ? (
          <Suspense fallback={<div className="workspace-loading">{t('common.loading')}</div>}>
            {activeTool.component ? <activeTool.component /> : null}
          </Suspense>
        ) : activeToolWindow?.failed ? (
          <section className="detached-tool-placeholder" role="alert">
            <h1>{t('toolWindow.crashed')}</h1>
            <p>{t('toolWindow.recoveryDetail')}</p>
            <button type="button" className="toolbar-button toolbar-button--primary"
              onClick={() => { void window.mootool.activateToolView(activeTool.id) }}>{t('toolWindow.reload')}</button>
          </section>
        ) : activeToolWindow?.detached ? (
          <section className="detached-tool-placeholder">
            <span className="detached-tool-placeholder__icon"><activeTool.icon size={32} /><PanelTopClose size={16} /></span>
            <h1>{t('toolWindow.detachedTitle', { tool: t(activeTool.titleKey) })}</h1>
            <p>{t('toolWindow.detachedDescription')}</p>
            <div className="detached-tool-placeholder__actions">
              <button className="toolbar-button toolbar-button--primary" type="button" onClick={() => { void window.mootool.focusToolWindow(activeTool.id as Exclude<typeof activeTool.id, 'mootool'>) }}>
                <LocateFixed size={15} />{t('toolWindow.focus')}
              </button>
              <button className="toolbar-button" type="button" onClick={() => { void window.mootool.dockToolWindow(activeTool.id as Exclude<typeof activeTool.id, 'mootool'>) }}>
                <PanelTopClose size={15} />{t('toolWindow.dock')}
              </button>
            </div>
          </section>
        ) : updateNotesOpen ? (
          <section className="update-notes-workspace-placeholder" role="status">
            <span className="update-notes-workspace-placeholder__icon"><Megaphone size={30} /></span>
            <h1>{t('toolWindow.updateNotesTitle')}</h1>
            <p>{t('toolWindow.updateNotesDescription', { tool: t(activeTool.titleKey) })}</p>
          </section>
        ) : (
          <div className="workspace-loading">{t('common.loading')}</div>
        )}
      </section>

      <CommandPalette favorites={favorites} onToggleFavorite={toggleFavorite} focusReady={workspaceOverlayReady} onOpenTool={(toolId, destination) => {
        if (toolWindows.enabled) pendingDestination.current = destination
        else if (destination) {
          fallbackProtected.current.add(toolId)
          setInlineNavigation(previous => ({ toolId, destination, sequence: (previous?.sequence ?? 0) + 1 }))
        }
        setSettingsCategory(null)
        openTool(toolId)
      }} />
      <CustomGroupManager open={groupManagerOpen && workspaceOverlayReady} onClose={() => setGroupManagerOpen(false)} />
      <LegacyMigrationHintDialog />
    </main>
  )
}
