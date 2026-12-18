import { describe, expect, it, vi } from 'vitest'
import { defaultAppSettings } from '../contracts/settings'
import { createSettingsApi, SETTINGS_CHANGED_EVENT } from './settingsApi'

describe('settings API adapter', () => {
  it('maps settings operations to owned Tauri commands', async () => {
    const settings = defaultAppSettings()
    const invoke = vi.fn()
      .mockResolvedValueOnce(settings)
      .mockResolvedValueOnce({ ...settings, revision: 1 })
      .mockResolvedValueOnce(settings)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
    const subscribe = vi.fn().mockResolvedValue(() => undefined)
    const api = createSettingsApi(invoke, subscribe)

    await expect(api.get()).resolves.toEqual(settings)
    await expect(api.update(settings)).resolves.toEqual({ ...settings, revision: 1 })
    await expect(api.reset()).resolves.toEqual(settings)
    await expect(api.openWindow()).resolves.toBeUndefined()
    await expect(api.openWindow('tools')).resolves.toBeUndefined()

    expect(invoke.mock.calls).toEqual([
      ['get_settings'],
      ['update_settings', { settings }],
      ['reset_settings'],
      ['open_settings_window'],
      ['open_settings_window', { category: 'tools' }]
    ])
  })

  it('sends only the requested command operation and any initial legacy IDs', async () => {
    const invoke = vi.fn().mockResolvedValue(defaultAppSettings())
    const api = createSettingsApi(invoke, vi.fn())
    const operation = { type: 'pin', actionId: 'uuid', pinned: true } as const
    await api.updateCommandPalette(operation)
    expect(invoke).toHaveBeenCalledWith('update_command_palette', { operation, legacy: undefined })
  })

  it('forwards the Rust synchronization event payload', async () => {
    const settings = { ...defaultAppSettings(), revision: 4 }
    const subscribe = vi.fn(async (_event, handler) => {
      handler({ payload: settings })
      return () => undefined
    })
    const listener = vi.fn()
    const api = createSettingsApi(vi.fn(), subscribe)

    await api.subscribe(listener)

    expect(subscribe).toHaveBeenCalledWith(SETTINGS_CHANGED_EVENT, expect.any(Function))
    expect(listener).toHaveBeenCalledWith(settings)
  })
})
