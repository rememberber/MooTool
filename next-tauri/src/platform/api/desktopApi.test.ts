import { describe, expect, it, vi } from 'vitest'
import { CLOSE_REQUESTED_EVENT, createDesktopApi } from './desktopApi'

describe('desktopApi', () => {
  it('reads and writes the active workspace tool through the desktop commands', async () => {
    const invoke = vi.fn().mockResolvedValueOnce('calculator').mockResolvedValueOnce(undefined)
    const api = createDesktopApi(invoke)

    await expect(api.getActiveWorkspaceTool()).resolves.toBe('calculator')
    await api.setActiveWorkspaceTool('home')

    expect(invoke).toHaveBeenNthCalledWith(1, 'get_active_workspace_tool')
    expect(invoke).toHaveBeenNthCalledWith(2, 'set_active_workspace_tool', { toolId: 'home' })
  })

  it('resolves close requests through the owned Tauri command', async () => {
    const invoke = vi.fn().mockResolvedValue(undefined)
    const api = createDesktopApi(invoke)

    await api.resolveCloseRequest('hide')

    expect(invoke).toHaveBeenCalledWith('resolve_close_request', {
      decision: 'hide'
    })
  })

  it('subscribes to the product-scoped close request event', async () => {
    const listen = vi.fn().mockResolvedValue(() => undefined)
    const listener = vi.fn()
    const api = createDesktopApi(vi.fn(), listen)

    await api.subscribeCloseRequested(listener)

    expect(listen).toHaveBeenCalledWith(CLOSE_REQUESTED_EVENT, expect.any(Function))
    const handler = listen.mock.calls[0][1]
    handler({ payload: { canMinimizeToTray: true } })
    expect(listener).toHaveBeenCalledWith({ canMinimizeToTray: true })
  })
})
