import { describe, expect, it, vi, afterEach } from 'vitest'
import type { BrowserWindow, WebContents, WebContentsView } from 'electron'
import { ToolWindowManager } from './toolWindowManager'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    BaseWindow: class {}, BrowserWindow: class {},
    WebContentsView: class {
      webContents = Object.assign(new EventEmitter(), { isDestroyed: () => false, focus: vi.fn(), send: vi.fn(), setWindowOpenHandler: vi.fn(), close: vi.fn() })
      setBackgroundColor = vi.fn()
      setBounds = vi.fn()
      setVisible = vi.fn()
    }
  }
})
type MockView = { webContents: { emit: (event: string) => void; focus: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> } }
const managers: ToolWindowManager[] = []
afterEach(() => {
  for (const manager of managers.splice(0)) manager.dispose()
  vi.useRealTimers()
})
function fixture(checkpointsAllowed: () => boolean = () => true) {
  const views: MockView[] = []
  const main = { isDestroyed: vi.fn(() => false), isFocused: vi.fn(() => true), webContents: { focus: vi.fn(), send: vi.fn() }, contentView: { addChildView: vi.fn(), removeChildView: vi.fn() } }
  const manager = new ToolWindowManager({
    enabled: true, getMainWindow: () => main as unknown as BrowserWindow,
    loadTool: (view: WebContentsView) => { views.push(view as unknown as MockView) }, preloadPath: '',
    getWindowState: () => undefined, setWindowState: vi.fn(), backgroundColor: () => '#fff', icon: () => undefined,
    onWindowFocusChanged: vi.fn(), checkpointsAllowed, quickNoteEditLabels: () => ({ cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select All' }), materialMode: () => 'solid',
    materialDependencies: { platform: 'linux', systemVersion: '', dark: () => false, highContrast: () => false, loadGlass: async () => ({ addView: () => 0 }) }
  })
  managers.push(manager)
  manager.setWorkspaceBounds({ x: 100, y: 0, width: 900, height: 600 })
  return { manager, main, views }
}

describe('workspace keyboard focus', () => {
  it('delivers destinations through initial load and only increments on explicit navigation', () => {
    const { manager, views } = fixture()
    manager.activate('crypto', 'Base64')
    views[0].webContents.emit('did-finish-load')
    expect(manager.getStatus('crypto').navigation).toEqual({ destination: 'Base64', sequence: 1 })
    manager.activate('mootool')
    manager.activate('crypto')
    expect(manager.getStatus('crypto').navigation?.sequence).toBe(1)
    manager.activate('crypto', 'Base64')
    expect(manager.getStatus('crypto').navigation?.sequence).toBe(2)
  })

  it('hands keyboard focus to the shell after removing a docked tool', () => {
    const { manager, main, views } = fixture()
    manager.activate('calculator'); views[0].webContents.emit('did-finish-load')
    expect(views[0].webContents.focus).toHaveBeenCalled()
    manager.activate('mootool')
    expect(main.webContents.focus).toHaveBeenCalledOnce()
    expect(main.contentView.removeChildView.mock.invocationCallOrder.at(-1)).toBeLessThan(main.webContents.focus.mock.invocationCallOrder[0])
    expect(manager.snapshot().activeToolId).toBe('mootool')
  })
  it('does not steal native focus from another application', () => {
    const { manager, main, views } = fixture()
    main.isFocused.mockReturnValue(false)
    manager.activate('calculator'); views[0].webContents.emit('did-finish-load')
    manager.activate('mootool')
    expect(main.webContents.focus).not.toHaveBeenCalled()
    expect(views[0].webContents.focus).not.toHaveBeenCalled()
  })
  it('does not let a late tool load take focus back from an overlay', () => {
    const { manager, main, views } = fixture()
    manager.activate('calculator'); manager.activate('mootool')
    views[0].webContents.emit('did-finish-load')
    expect(main.webContents.focus).toHaveBeenCalledOnce()
    expect(main.contentView.addChildView).not.toHaveBeenCalled()
    expect(views[0].webContents.focus).not.toHaveBeenCalled()
  })
})

describe('tool renderer recovery', () => {
  it('reloads the same docked view after a crash and restores native focus', async () => {
    const { manager, main, views } = fixture()
    manager.activate('calculator')
    const original = views[0]
    original.webContents.emit('did-finish-load')
    original.webContents.send.mockClear()
    original.webContents.emit('render-process-gone')
    expect(original.webContents.send).not.toHaveBeenCalled()
    expect(views).toHaveLength(2)
    expect(views[1]).toBe(original)
    expect(manager.snapshot().tools[0]).toMatchObject({ ready: false })
    expect(main.contentView.removeChildView).toHaveBeenCalled()
    original.webContents.emit('did-finish-load')
    expect(manager.snapshot().tools[0]).toMatchObject({ ready: true })
    expect(original.webContents.focus).toHaveBeenCalledTimes(2)
  })

  it('bounds automatic crash retries and permits an explicit retry', () => {
    const { manager, views } = fixture()
    manager.activate('calculator')
    const original = views[0]
    original.webContents.emit('render-process-gone')
    original.webContents.emit('did-finish-load')
    original.webContents.emit('render-process-gone')
    expect(views).toHaveLength(2)
    expect(manager.snapshot().tools[0]).toMatchObject({ ready: false, failed: true })
    manager.activate('calculator')
    expect(views).toHaveLength(3)
    expect(views[2]).toBe(original)
    original.webContents.emit('did-finish-load')
    expect(manager.snapshot().tools[0]).toMatchObject({ ready: true })
    expect(manager.snapshot().tools[0].failed).toBeUndefined()
  })
})


describe('idle renderer cache', () => {
  function open(manager: ToolWindowManager, views: MockView[], toolId: Parameters<ToolWindowManager['activate']>[0]): MockView {
    const before = views.length
    manager.activate(toolId)
    expect(views.length).toBe(before + 1)
    const view = views[views.length - 1]
    view.webContents.emit('did-finish-load')
    return view
  }
  function probe(view: MockView): number {
    const token = view.webContents.send.mock.calls.filter(call => call[0] === 'tool-window:cache-probe').at(-1)?.[1]
    expect(typeof token).toBe('number')
    return token as number
  }
  const sender = (view: MockView) => view.webContents as unknown as WebContents

  it('keeps JSON and quick note resident and evicts only acknowledged LRU views', () => {
    const { manager, views } = fixture()
    const json = open(manager, views, 'json')
    const quickNote = open(manager, views, 'quickNote')
    const oldest = open(manager, views, 'calculator')
    for (const id of ['uaParse', 'encode', 'cron', 'protobuf'] as const) open(manager, views, id)
    const token = probe(oldest)
    expect(oldest.webContents.close).not.toHaveBeenCalled()
    manager.resolveCacheProbe(sender(json), token, 'clean') // forged response from wrong tool
    expect(oldest.webContents.close).not.toHaveBeenCalled()
    manager.resolveCacheProbe(sender(oldest), token, 'clean')
    expect(oldest.webContents.close).toHaveBeenCalledOnce()
    expect(manager.getStatus('calculator').ready).toBe(false)
    expect(manager.snapshot().tools.some(tool => tool.toolId === 'calculator')).toBe(false)
    expect(json.webContents.close).not.toHaveBeenCalled()
    expect(quickNote.webContents.close).not.toHaveBeenCalled()
    open(manager, views, 'calculator') // recreates only on activation
  })

  it('does not evict protected, busy, or reactivated views', () => {
    const { manager, views } = fixture()
    const touched = open(manager, views, 'http')
    manager.protectCacheView(sender(touched))
    const busy = open(manager, views, 'pdf')
    const reactivated = open(manager, views, 'calculator')
    for (const id of ['uaParse', 'encode', 'cron', 'protobuf'] as const) open(manager, views, id)
    expect(touched.webContents.send.mock.calls.some(call => call[0] === 'tool-window:cache-probe')).toBe(false)
    manager.resolveCacheProbe(sender(busy), probe(busy), 'busy')
    const stale = probe(reactivated)
    manager.activate('calculator')
    manager.resolveCacheProbe(sender(reactivated), stale, 'clean')
    expect(reactivated.webContents.send).toHaveBeenCalledWith('tool-window:cache-cancelled', stale)
    expect(reactivated.webContents.close).not.toHaveBeenCalled()
    expect(touched.webContents.close).not.toHaveBeenCalled()
    expect(busy.webContents.close).not.toHaveBeenCalled()
  })

  it('retries a busy idle renderer promptly without destroying until a fresh clean acknowledgement', () => {
    vi.useFakeTimers()
    const { manager, views } = fixture()
    const oldest = open(manager, views, 'calculator')
    for (const id of ['uaParse', 'encode', 'cron', 'protobuf'] as const) open(manager, views, id)
    const first = probe(oldest)
    manager.resolveCacheProbe(sender(oldest), first, 'busy')
    expect(oldest.webContents.close).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1500)
    const second = probe(oldest)
    expect(second).not.toBe(first)
    manager.resolveCacheProbe(sender(oldest), first, 'clean')
    expect(oldest.webContents.close).not.toHaveBeenCalled()
    manager.resolveCacheProbe(sender(oldest), second, 'clean')
    expect(oldest.webContents.close).toHaveBeenCalledOnce()
  })

  it('permits only reviewed durable checkpoints and invalidates them in private mode', () => {
    let publicMode = true
    const { manager, views } = fixture(() => publicMode)
    const calculator = open(manager, views, 'calculator')
    manager.protectCacheView(sender(calculator))
    const http = open(manager, views, 'http')
    manager.protectCacheView(sender(http))
    for (const id of ['uaParse', 'encode', 'cron', 'protobuf'] as const) open(manager, views, id)
    manager.allowDurableCacheView(sender(http))
    expect(http.webContents.send.mock.calls.some(call => call[0] === 'tool-window:cache-probe')).toBe(false)
    manager.allowDurableCacheView(sender(calculator))
    const token = probe(calculator)
    publicMode = false
    manager.resolveCacheProbe(sender(calculator), token, 'clean')
    expect(calculator.webContents.close).not.toHaveBeenCalled()
    expect(calculator.webContents.send).toHaveBeenCalledWith('tool-window:cache-cancelled', token)
    manager.protectCacheView(sender(calculator))
    manager.allowDurableCacheView(sender(calculator))
    expect(calculator.webContents.close).not.toHaveBeenCalled()
  })

  it('expires idle views over the timeout without forcing release of any protected draft', () => {
    vi.useFakeTimers()
    vi.setSystemTime(1000)
    const { manager, views } = fixture()
    const pinned = open(manager, views, 'quickNote')
    const idle = open(manager, views, 'uaParse')
    manager.activate('mootool')
    vi.advanceTimersByTime(120_000)
    manager.resolveCacheProbe(sender(idle), probe(idle), 'clean')
    expect(idle.webContents.close).toHaveBeenCalledOnce()
    expect(pinned.webContents.close).not.toHaveBeenCalled()
  })
})
