import { beforeEach, describe, expect, it, vi } from 'vitest'
import { shellToolWindows, subscribeToolPlacement } from './toolWindowApi'

const { listen, report } = vi.hoisted(() => ({ listen: vi.fn(), report: vi.fn() }))
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: () => ({ listen }) }))
vi.mock('../../shared/errors', () => ({ errorMessage: report }))

describe('tool placement subscriptions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shares a pending registration across the shell, tool sessions and StrictMode remounts', async () => {
    const unlisten = vi.fn()
    listen.mockResolvedValue(unlisten)
    const old = vi.fn()
    const sidebar = vi.fn()
    const session = vi.fn()
    const [stopOld, stopSidebar, stopSession] = await Promise.all([
      subscribeToolPlacement(old), shellToolWindows.subscribe(sidebar), subscribeToolPlacement(session)
    ])
    stopOld()
    stopOld()
    expect(listen).toHaveBeenCalledTimes(1)
    expect(listen).toHaveBeenCalledWith('mootool://tool-webview-placement', expect.any(Function))
    const emit = listen.mock.calls[0][1]
    const payload = { toolId: 'image', placement: 'detached' }
    emit({ payload })
    expect(old).not.toHaveBeenCalled()
    expect(sidebar).toHaveBeenCalledWith(payload)
    expect(session).toHaveBeenCalledWith(payload)
    stopSession()
    expect(unlisten).not.toHaveBeenCalled()
    stopSidebar()
    stopSidebar()
    await Promise.resolve()
    expect(unlisten).toHaveBeenCalledTimes(1)
  })

  it('reports asynchronous cleanup errors and isolates the next registration from old events', async () => {
    const cause = new TypeError('listeners[eventId].handlerId')
    listen.mockResolvedValueOnce(async () => { throw cause }).mockResolvedValueOnce(vi.fn())
    const stop = await subscribeToolPlacement(vi.fn())
    stop()
    const current = vi.fn()
    const stopCurrent = await subscribeToolPlacement(current)
    await vi.waitFor(() => expect(report).toHaveBeenCalledWith(cause, 'tool.placement.unlisten'))
    const payload = { toolId: 'calculator', placement: 'docked' }
    listen.mock.calls[0][1]({ payload })
    expect(current).not.toHaveBeenCalled()
    listen.mock.calls[1][1]({ payload })
    expect(current).toHaveBeenCalledOnce()
    stopCurrent()
  })

  it('retries a failed registration without keeping failed subscribers', async () => {
    listen.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce(vi.fn())
    const failed = vi.fn()
    await expect(subscribeToolPlacement(failed)).rejects.toThrow('unavailable')
    const current = vi.fn()
    const stop = await subscribeToolPlacement(current)
    listen.mock.calls[1][1]({ payload: { toolId: 'image', placement: 'closed' } })
    expect(current).toHaveBeenCalledOnce()
    expect(failed).not.toHaveBeenCalled()
    stop()
  })
})
