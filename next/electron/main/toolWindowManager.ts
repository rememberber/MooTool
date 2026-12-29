import {
  BaseWindow,
  BrowserWindow,
  WebContentsView,
  type WebContents
} from 'electron'
import type {
  ToolId,
  ToolDestination,
  ToolNavigation,
  ToolWindowSnapshot,
  ToolWindowStatus,
  ToolWorkspaceBounds,
  WindowState
} from '../../src/shared/contracts/app'
import { residentToolIds, selectIdleToolEvictions, toolCacheSweepMs, type ToolCacheProbeResult } from '../../src/shared/contracts/toolViewCache'
import { WindowMaterialController, type MaterialDependencies } from './windowMaterial'
import { windowChromeOptions, trackWindowChrome } from './windowChrome'
import type { WindowMaterial } from '../../src/shared/contracts/settings'
import { installQuickNoteEditMenu, type QuickNoteEditLabels } from './quickNoteEditMenu'

type DetachableToolId = Exclude<ToolId, 'mootool'>
type ToolViewHost = 'none' | 'main' | 'detached'

type ToolViewRecord = {
  toolId: DetachableToolId
  navigation?: ToolNavigation
  view: WebContentsView
  host: ToolViewHost
  window: BaseWindow | null
  ready: boolean
  failed: boolean
  crashes: number[]
  loadRevision: number
  title: string
  material: WindowMaterialController | null
  solidRequested: boolean
  saveTimer?: NodeJS.Timeout
  idleSince: number
  protected: boolean
  checkpointed?: boolean
  cacheProbe?: { token: number; sentAt: number }
  lastCacheProbe?: number
}

type ToolWindowManagerOptions = {
  enabled: boolean
  getMainWindow: () => BrowserWindow | null
  loadTool: (view: WebContentsView, toolId: DetachableToolId) => void | Promise<void>
  onRecoveryFailed?: (toolId: DetachableToolId, owner: BaseWindow | null) => void
  preloadPath: string
  getWindowState: (toolId: DetachableToolId) => WindowState | undefined
  setWindowState: (toolId: DetachableToolId, state: WindowState) => void
  backgroundColor: () => string
  icon: () => string | undefined
  onWindowFocusChanged: () => void
  checkpointsAllowed?: () => boolean
  quickNoteEditLabels: () => QuickNoteEditLabels
  materialMode: () => WindowMaterial
  materialDependencies: MaterialDependencies
}

const defaultDetachedWindow: WindowState = {
  bounds: { width: 1100, height: 760 },
  maximized: false
}

export class ToolWindowManager {
  private readonly records = new Map<DetachableToolId, ToolViewRecord>()
  private activeToolId: ToolId = 'mootool'
  private workspaceBounds: ToolWorkspaceBounds | null = null
  private quitting = false
  private cacheToken = 0
  private readonly cacheSweep?: NodeJS.Timeout
  private cacheRetry?: NodeJS.Timeout

  constructor(private readonly options: ToolWindowManagerOptions) {
    if (options.enabled) {
      this.cacheSweep = setInterval(() => this.collectIdleViews(), toolCacheSweepMs)
      this.cacheSweep.unref()
    }
  }

  activate(toolId: ToolId, destination?: ToolDestination): ToolWindowSnapshot {
    const previous = this.records.get(this.activeToolId as DetachableToolId)
    if (previous && previous.toolId !== toolId) previous.idleSince = Date.now()
    this.activeToolId = toolId
    if (this.options.enabled && toolId !== 'mootool') {
      const record = this.getOrCreate(toolId)
      record.idleSince = Date.now()
      this.cancelCacheProbe(record)
      if (record.failed) this.reload(toolId)
      if (destination) {
        // Explicit navigation changes renderer-only selection state.
        record.protected = true
        record.navigation = { destination, sequence: (record.navigation?.sequence ?? 0) + 1 }
        if (record.window) this.focus(toolId)
      }
    }
    this.syncMainHost()
    this.focusActiveView()
    this.notify()
    this.collectIdleViews()
    return this.snapshot()
  }

  /** Give native keyboard focus to the renderer that owns the active workspace. */
  focusActiveView(): void {
    const mainWindow = this.options.getMainWindow()
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isFocused()) return
    if (this.activeToolId === 'mootool') {
      // Removing a focused tool view does not restore the shell's native keyboard focus.
      mainWindow.webContents.focus()
      return
    }
    const record = this.records.get(this.activeToolId as DetachableToolId)
    if (record?.host === 'main' && record.ready && !record.view.webContents.isDestroyed()) {
      record.view.webContents.focus()
    }
  }

  setWorkspaceBounds(bounds: ToolWorkspaceBounds): ToolWindowSnapshot {
    this.workspaceBounds = normalizeBounds(bounds)
    this.syncMainHost()
    return this.snapshot()
  }

  detach(toolId: DetachableToolId): ToolWindowStatus {
    if (!this.options.enabled) throw new Error('Tool windows are disabled')
    const record = this.getOrCreate(toolId)
    this.cancelCacheProbe(record)
    if (record.window && !record.window.isDestroyed()) {
      record.window.show()
      record.window.focus()
      return this.status(record)
    }

    this.removeFromHost(record)
    const saved = this.options.getWindowState(toolId) ?? defaultDetachedWindow
    const window = new BaseWindow({
      ...saved.bounds,
      minWidth: 760,
      minHeight: 560,
      show: false,
      title: record.title,
      ...windowChromeOptions(),
      backgroundColor: this.options.backgroundColor(),
      icon: this.options.icon()
    })
    if (process.platform === 'darwin') window.setWindowButtonVisibility(true)
    trackWindowChrome(window, record.view.webContents)
    record.window = window
    record.host = 'detached'
    window.contentView.addChildView(record.view)
    this.resizeDetached(record)
    record.material = new WindowMaterialController(window, this.options.materialMode(), this.options.materialDependencies, (material) => {
      if (record.window !== window || record.view.webContents.isDestroyed()) return
      record.view.setBackgroundColor(material === 'solid' ? this.options.backgroundColor() : '#00000000')
      record.view.webContents.send('window:material-changed', material)
    })
    const materialReady = record.material.initialize(record.solidRequested)

    const saveState = () => this.scheduleWindowStateSave(record)
    window.on('resize', () => {
      this.resizeDetached(record)
      saveState()
    })
    window.on('move', saveState)
    window.on('maximize', saveState)
    window.on('unmaximize', saveState)
    window.on('focus', this.options.onWindowFocusChanged)
    window.on('blur', this.options.onWindowFocusChanged)
    window.on('close', (event) => {
      if (this.quitting) return
      event.preventDefault()
      this.dock(toolId)
    })
    window.on('closed', () => {
      clearTimeout(record.saveTimer)
      if (record.window === window) {
        record.window = null
        record.host = 'none'
        this.resetMaterial(record)
        if (!this.quitting) {
          this.syncMainHost()
          this.notify()
        }
      }
      this.options.onWindowFocusChanged()
    })

    if (saved.maximized) window.maximize()
    void materialReady.then(() => {
      if (window.isDestroyed() || record.window !== window) return
      window.show()
      window.focus()
    })
    this.sendActivity(record)
    this.notify()
    return this.status(record)
  }

  dock(toolId: DetachableToolId): ToolWindowStatus {
    if (!this.options.enabled) throw new Error('Tool windows are disabled')
    const record = this.getOrCreate(toolId)
    const window = record.window
    this.resetMaterial(record)
    if (window && !window.isDestroyed()) {
      this.saveWindowState(record)
      window.contentView.removeChildView(record.view)
    }
    record.window = null
    record.host = 'none'
    record.idleSince = Date.now()
    if (window && !window.isDestroyed()) window.destroy()
    this.syncMainHost()
    this.sendActivity(record)
    this.notify()
    this.collectIdleViews()
    return this.status(record)
  }

  focus(toolId: DetachableToolId): boolean {
    const record = this.records.get(toolId)
    if (!record?.window || record.window.isDestroyed()) return false
    if (record.failed) this.reload(toolId)
    record.window.show()
    record.window.focus()
    return true
  }

  setTitle(toolId: DetachableToolId, title: string): void {
    const record = this.records.get(toolId)
    if (!record) return
    record.title = sanitizeTitle(title)
    record.window?.setTitle(record.title)
  }

  getStatus(toolId: DetachableToolId): ToolWindowStatus {
    const record = this.records.get(toolId)
    // Reading state must not revive an evicted renderer; activation and
    // detaching are the sole ways to create it.
    return this.options.enabled && record ? this.status(record) : { toolId, detached: false, ready: false }
  }

  snapshot(): ToolWindowSnapshot {
    return {
      enabled: this.options.enabled,
      activeToolId: this.activeToolId,
      tools: [...this.records.values()].map((record) => this.status(record))
    }
  }

  owns(toolId: DetachableToolId, sender: WebContents): boolean {
    return this.records.get(toolId)?.view.webContents.id === sender.id
  }

  resolveOwner(sender: WebContents): BaseWindow | null {
    const record = [...this.records.values()].find((item) => item.view.webContents.id === sender.id)
    return record?.window ?? (record ? this.options.getMainWindow() : null)
  }

  materialFor(sender: WebContents): WindowMaterialController | null {
    return [...this.records.values()].find(record => record.view.webContents.id === sender.id)?.material ?? null
  }

  async setMaterialAccessibility(sender: WebContents, solid: boolean): Promise<void> {
    const record = [...this.records.values()].find(record => record.view.webContents.id === sender.id)
    if (!record) return
    record.solidRequested = solid
    await record.material?.setAccessibility(solid)
  }

  dismissOwner(sender: WebContents): boolean {
    const record = [...this.records.values()].find((item) => item.view.webContents.id === sender.id)
    if (!record?.window || record.window.isDestroyed()) return false
    this.dock(record.toolId)
    return true
  }

  sendToAll(channel: string, payload: unknown): void {
    for (const record of this.records.values()) {
      // Data delivered from global shortcuts may update the renderer after an
      // eviction probe was sent. Protect the owning view before delivery.
      if ((channel === 'images:capture-saved' && record.toolId === 'image')
        || (channel === 'screen-color:picked' && record.toolId === 'colorBoard')) {
        record.protected = true
        this.cancelCacheProbe(record)
      }
      if (!record.view.webContents.isDestroyed()) record.view.webContents.send(channel, payload)
    }
  }

  updateBackground(color: string): void {
    for (const record of this.records.values()) {
      if (record.material) void record.material.refresh()
      else record.view.setBackgroundColor(color)
    }
  }

  dispose(): void {
    this.quitting = true
    clearInterval(this.cacheSweep)
    clearTimeout(this.cacheRetry)
    for (const record of this.records.values()) {
      clearTimeout(record.saveTimer)
      this.saveWindowState(record)
      this.removeFromHost(record)
      if (record.window && !record.window.isDestroyed()) record.window.destroy()
      record.window = null
      if (!record.view.webContents.isDestroyed()) record.view.webContents.close()
    }
    this.records.clear()
  }

  /** Renderer trust boundary: the sender must own the view. A dirty guard is
   * sticky for the session; the manager never tries to save unknown draft data. */
  protectCacheView(sender: WebContents): void {
    const record = [...this.records.values()].find(item => item.view.webContents === sender)
    if (!record) return
    record.protected = true
    record.checkpointed = false
    this.cancelCacheProbe(record)
    this.collectIdleViews()
  }

  allowDurableCacheView(sender: WebContents): void {
    const record = [...this.records.values()].find(item => item.view.webContents === sender)
    if (!record || (record.toolId !== 'calculator' && record.toolId !== 'regex')
        || record.host !== 'none' || record.window || this.activeToolId === record.toolId
        || this.options.checkpointsAllowed?.() === false) return
    record.protected = false
    record.checkpointed = true
    this.collectIdleViews()
  }

  resolveCacheProbe(sender: WebContents, token: number, result: ToolCacheProbeResult): void {
    const record = [...this.records.values()].find(item => item.view.webContents === sender)
    if (!record || record.cacheProbe?.token !== token) return
    const valid = Date.now() - record.cacheProbe.sentAt <= 10_000
    if (result === 'protected') record.protected = true
    if (result !== 'clean' || !valid || !this.canEvict(record)) {
      this.cancelCacheProbe(record)
      this.scheduleCacheRetry()
      return
    }
    // Clean reply means the preload has frozen all subsequent IPC invokes;
    // don't unfreeze before destroying the invisible renderer.
    record.cacheProbe = undefined
    // Nothing can start new work from the invisible, unmodified renderer
    // without reactivation or a guarded IPC call. Still preserve the record
    // until a fresh, sender-bound acknowledgement permits destruction.
    this.records.delete(record.toolId)
    record.view.webContents.close()
    this.notify()
    this.collectIdleViews()
  }

  private cancelCacheProbe(record: ToolViewRecord): void {
    const probe = record.cacheProbe
    record.cacheProbe = undefined
    if (probe && record.ready && !record.view.webContents.isDestroyed()) {
      record.view.webContents.send('tool-window:cache-cancelled', probe.token)
    }
  }

  private canEvict(record: ToolViewRecord): boolean {
    return !this.quitting && (!record.checkpointed || this.options.checkpointsAllowed?.() !== false) && record.ready && !record.failed && !record.protected
      && !residentToolIds.has(record.toolId) && record.toolId !== this.activeToolId
      && record.host === 'none' && !record.window && !record.view.webContents.isDestroyed()
  }

  private scheduleCacheRetry(): void {
    if (this.quitting || this.cacheRetry) return
    this.cacheRetry = setTimeout(() => {
      this.cacheRetry = undefined
      this.collectIdleViews()
    }, 1500)
    this.cacheRetry.unref()
  }

  private collectIdleViews(): void {
    if (this.quitting || !this.options.enabled) return
    const now = Date.now()
    const eligible = [...this.records.values()].filter(record => this.canEvict(record))
    // Recheck busy or unresponsive renderers later. A timed-out probe can never
    // authorize destruction; the next request uses a new token.
    for (const record of eligible) {
      if (record.cacheProbe && now - record.cacheProbe.sentAt > 10_000) this.cancelCacheProbe(record)
    }
    const candidates = selectIdleToolEvictions(eligible, now)
    for (const toolId of candidates) {
      const record = this.records.get(toolId as DetachableToolId)
      if (!record || record.cacheProbe || (record.lastCacheProbe !== undefined && now - record.lastCacheProbe < 1_500)) continue
      const token = ++this.cacheToken
      record.cacheProbe = { token, sentAt: now }
      record.lastCacheProbe = now
      record.view.webContents.send('tool-window:cache-probe', token)
    }
    // A temporarily busy or background-throttled renderer must not wait the
    // entire 15-second global sweep before being re-evaluated. Never force
    // eviction: the same sender-bound clean acknowledgement is still required.
    if (candidates.length) this.scheduleCacheRetry()
  }

  private getOrCreate(toolId: DetachableToolId): ToolViewRecord {
    const existing = this.records.get(toolId)
    if (existing) return existing

    const view = new WebContentsView({
      webPreferences: {
        preload: this.options.preloadPath,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    const record: ToolViewRecord = {
      toolId,
      view,
      host: 'none',
      window: null,
      ready: false,
      failed: false,
      crashes: [],
      loadRevision: 0,
      title: `MooTool — ${toolId}`,
      material: null,
      solidRequested: false,
      idleSince: Date.now(),
      protected: false
    }
    this.records.set(toolId, record)
    view.setBackgroundColor(this.options.backgroundColor())
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    if (toolId === 'quickNote') {
      installQuickNoteEditMenu(view.webContents,
        () => record.host === 'detached' ? record.window
          : record.host === 'main' ? this.options.getMainWindow() : null,
        this.options.quickNoteEditLabels)
    }
    view.webContents.on('did-finish-load', () => {
      record.ready = true
      record.failed = false
      this.syncMainHost()
      this.sendActivity(record)
      this.notify()
      if (record.toolId === this.activeToolId) this.focusActiveView()
      this.collectIdleViews()
    })
    view.webContents.on('render-process-gone', () => {
      if (this.quitting || this.records.get(toolId) !== record || record.view.webContents.isDestroyed()) return
      record.ready = false
      this.cancelCacheProbe(record)
      record.failed = true
      record.crashes = record.crashes.filter(time => Date.now() - time < 30_000)
      record.crashes.push(Date.now())
      this.syncMainHost()
      this.notify()
      if (record.crashes.length === 1) this.load(record)
      else this.options.onRecoveryFailed?.(toolId, record.window ?? this.options.getMainWindow())
    })
    this.load(record)
    return record
  }

  /** Reload the existing view, retaining its docked/detached host and window geometry. */
  reload(toolId: DetachableToolId): void {
    const record = this.records.get(toolId)
    if (!record || this.quitting) return
    record.crashes = []
    this.load(record)
  }

  private load(record: ToolViewRecord): void {
    if (this.quitting || record.view.webContents.isDestroyed()) return
    const revision = ++record.loadRevision
    this.cancelCacheProbe(record)
    record.ready = false
    record.failed = false
    this.notify()
    void Promise.resolve(this.options.loadTool(record.view, record.toolId)).catch(() => {
      if (this.quitting || record.view.webContents.isDestroyed() || revision !== record.loadRevision) return
      record.failed = true
      this.notify()
      this.options.onRecoveryFailed?.(record.toolId, record.window ?? this.options.getMainWindow())
    })
  }

  private syncMainHost(): void {
    const mainWindow = this.options.getMainWindow()
    if (!mainWindow || mainWindow.isDestroyed()) return

    for (const record of this.records.values()) {
      const shouldAttach = record.ready && !record.window && record.toolId === this.activeToolId && this.workspaceBounds !== null
      if (shouldAttach) {
        if (record.host !== 'main') {
          this.removeFromHost(record)
          mainWindow.contentView.addChildView(record.view)
          record.host = 'main'
        }
        record.view.setBounds(this.workspaceBounds!)
        record.view.setVisible(true)
      } else if (record.host === 'main') {
        mainWindow.contentView.removeChildView(record.view)
        record.host = 'none'
      }
      this.sendActivity(record)
    }
  }

  private removeFromHost(record: ToolViewRecord): void {
    if (record.host === 'main') {
      const mainWindow = this.options.getMainWindow()
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.contentView.removeChildView(record.view)
    } else if (record.host === 'detached' && record.window && !record.window.isDestroyed()) {
      record.window.contentView.removeChildView(record.view)
    }
    record.host = 'none'
  }

  private resizeDetached(record: ToolViewRecord): void {
    if (!record.window || record.window.isDestroyed()) return
    const bounds = record.window.getContentBounds()
    record.view.setBounds({ x: 0, y: 0, width: bounds.width, height: bounds.height })
  }

  private scheduleWindowStateSave(record: ToolViewRecord): void {
    clearTimeout(record.saveTimer)
    record.saveTimer = setTimeout(() => this.saveWindowState(record), 250)
  }

  private saveWindowState(record: ToolViewRecord): void {
    const window = record.window
    if (!window || window.isDestroyed()) return
    this.options.setWindowState(record.toolId, {
      bounds: window.isMaximized() ? window.getNormalBounds() : window.getBounds(),
      maximized: window.isMaximized()
    })
  }

  private resetMaterial(record: ToolViewRecord): void {
    record.material = null
    if (record.view.webContents.isDestroyed()) return
    record.view.setBackgroundColor(this.options.backgroundColor())
    if (record.ready) {
      record.view.webContents.send('window:material-changed', 'solid')
      record.view.webContents.send('window:fullscreen-changed', false)
    }
  }

  private status(record: ToolViewRecord): ToolWindowStatus {
    return {
      toolId: record.toolId,
      navigation: record.navigation,
      detached: Boolean(record.window && !record.window.isDestroyed()),
      ready: record.ready,
      ...(record.failed ? { failed: true } : {})
    }
  }

  private notify(): void {
    const mainWindow = this.options.getMainWindow()
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('tool-window:snapshot-changed', this.snapshot())
    }
    for (const record of this.records.values()) {
      if (record.ready && !record.view.webContents.isDestroyed()) {
        record.view.webContents.send('tool-window:state-changed', this.status(record))
      }
    }
  }

  private sendActivity(record: ToolViewRecord): void {
    if (!record.ready || record.view.webContents.isDestroyed()) return
    const active = Boolean(record.window) || (record.host === 'main' && record.toolId === this.activeToolId)
    record.view.webContents.send('tool-window:activity-changed', active)
  }
}

function normalizeBounds(bounds: ToolWorkspaceBounds): ToolWorkspaceBounds {
  const safe = (value: number, minimum: number, maximum: number) => Math.min(maximum, Math.max(minimum, Math.round(value)))
  return {
    x: safe(bounds.x, 0, 20_000),
    y: safe(bounds.y, 0, 20_000),
    width: safe(bounds.width, 1, 20_000),
    height: safe(bounds.height, 1, 20_000)
  }
}

function sanitizeTitle(title: string): string {
  const normalized = title.replace(/[\r\n\t]/g, ' ').trim().slice(0, 160)
  return normalized ? `MooTool — ${normalized}` : 'MooTool'
}
