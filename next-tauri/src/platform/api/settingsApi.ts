import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import {
  defaultAppSettings,
  normalizeCloseBehavior,
  normalizeWindowMaterial,
  normalizeCustomGroups,
  normalizeEditorSettings,
  normalizeDataSettings,
  normalizeRuntimeSettings,
  normalizeVaultSettings,
  normalizeInterfaceFontFamily,
  normalizeInterfaceFontSize,
  normalizeRecentTools,
  normalizeLayoutSettings,
  normalizeNetworkSettings,
  normalizeShortcutSettings,
  normalizePaneSizes,
  SETTINGS_SCHEMA_VERSION,
  type AppSettings,
  type SettingsApi,
  type SettingsListener,
  type UnlistenSettings
} from '../contracts/settings'
import { supportedTranslationDefaults } from '../contracts/translationLanguages'
import { normalizeCommandPaletteState, updateCommandPaletteState, type CommandPaletteState } from '../contracts/commandPalette'

export const LEGACY_PALETTE_KEY = 'mootool-next-tauri:command-palette'
export const SETTINGS_CHANGED_EVENT = 'mootool://settings-changed'
export const OPEN_SETTINGS_EVENT = 'mootool://open-settings'
const BROWSER_SETTINGS_KEY = 'mootool-next-tauri:settings'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>
type Listen = (
  event: string,
  handler: (event: { payload: AppSettings }) => void
) => Promise<UnlistenSettings>

export function createSettingsApi(
  invokeCommand: Invoke = invoke,
  listenEvent: Listen = listen
): SettingsApi {
  return {
    get: () => invokeCommand<AppSettings>('get_settings'),
    update: (settings) => invokeCommand<AppSettings>('update_settings', { settings }),
    updateCommandPalette: (operation, legacy) => invokeCommand<AppSettings>('update_command_palette', { operation, legacy }),
    reset: () => invokeCommand<AppSettings>('reset_settings'),
    openWindow: (category) => category
      ? invokeCommand<void>('open_settings_window', { category })
      : invokeCommand<void>('open_settings_window'),
    subscribe: (listener) => listenEvent(
      SETTINGS_CHANGED_EVENT,
      (event) => listener(event.payload)
    )
  }
}

function normalizeTools(tools: AppSettings['tools']): AppSettings['tools'] {
  const provider = tools.translationProvider
  const translationProvider = provider === 'deepl' || provider === 'bing' ? provider : 'google'
  return {
    ...tools,
    recent: normalizeRecentTools(tools.recent),
    translationProvider,
    ...supportedTranslationDefaults({ ...tools, translationProvider })
  }
}

function loadBrowserSettings(): AppSettings {
  try {
    const saved = window.localStorage.getItem(BROWSER_SETTINGS_KEY)
    if (!saved) return defaultAppSettings()
    const parsed = JSON.parse(saved) as Partial<AppSettings>
    const defaults = defaultAppSettings()
    const { favorites, ...tools } = (parsed.tools ?? {}) as Partial<AppSettings['tools']> & { favorites?: unknown }
    return {
      ...defaults,
      ...parsed,
      commandPalette: parsed.commandPalette && normalizeCommandPaletteState(parsed.commandPalette),
      general: {
        ...defaults.general,
        ...parsed.general,
        closeBehavior: normalizeCloseBehavior(parsed.general?.closeBehavior),
        escapeHidesWindow: parsed.general?.escapeHidesWindow !== false,
        legacyMigrationHintDismissed: parsed.general?.legacyMigrationHintDismissed !== false
      },
      appearance: {
        ...defaults.appearance,
        theme: parsed.appearance?.theme ?? defaults.appearance.theme,
        windowMaterial: normalizeWindowMaterial(parsed.appearance?.windowMaterial),
        interfaceStyle: parsed.appearance?.interfaceStyle ?? defaults.appearance.interfaceStyle,
        unifiedBackground: parsed.appearance?.unifiedBackground ?? defaults.appearance.unifiedBackground,
        accentColor: parsed.appearance?.accentColor ?? defaults.appearance.accentColor,
        fontFamily: normalizeInterfaceFontFamily(parsed.appearance?.fontFamily),
        fontSize: normalizeInterfaceFontSize(parsed.appearance?.fontSize)
      },
      layout: normalizeLayoutSettings(parsed.layout, favorites),
      editor: normalizeEditorSettings(parsed.editor),
      network: normalizeNetworkSettings(parsed.network),
      runtime: normalizeRuntimeSettings(parsed.runtime),
      data: normalizeDataSettings(parsed.data),
      vault: normalizeVaultSettings(parsed.vault),
      shortcuts: normalizeShortcutSettings(parsed.shortcuts),
      tools: normalizeTools({ ...defaults.tools, ...tools }),
      schemaVersion: SETTINGS_SCHEMA_VERSION
    }
  } catch {
    return defaultAppSettings()
  }
}

function saveBrowserSettings(settings: AppSettings, palette?: CommandPaletteState): AppSettings {
  const current = loadBrowserSettings()
  const saved = {
    ...settings,
    tools: normalizeTools(settings.tools),
    appearance: { ...settings.appearance, fontSize: normalizeInterfaceFontSize(settings.appearance.fontSize) },
    editor: normalizeEditorSettings(settings.editor),
    commandPalette: palette ?? current.commandPalette,
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    revision: current.revision + 1,
    layout: {
      ...settings.layout,
      customGroups: normalizeCustomGroups(settings.layout.customGroups),
      paneSizes: normalizePaneSizes(settings.layout.paneSizes)
    }
  }
  window.localStorage.setItem(BROWSER_SETTINGS_KEY, JSON.stringify(saved))
  window.dispatchEvent(new CustomEvent<AppSettings>(SETTINGS_CHANGED_EVENT, { detail: saved }))
  return saved
}

function subscribeBrowserSettings(listener: SettingsListener): Promise<UnlistenSettings> {
  const handleCustomEvent = (event: Event) => {
    listener((event as CustomEvent<AppSettings>).detail)
  }
  const handleStorage = (event: StorageEvent) => {
    if (event.key === BROWSER_SETTINGS_KEY && event.newValue) {
      listener(loadBrowserSettings())
    }
  }
  window.addEventListener(SETTINGS_CHANGED_EVENT, handleCustomEvent)
  window.addEventListener('storage', handleStorage)
  return Promise.resolve(() => {
    window.removeEventListener(SETTINGS_CHANGED_EVENT, handleCustomEvent)
    window.removeEventListener('storage', handleStorage)
  })
}

function createBrowserSettingsApi(): SettingsApi {
  return {
    get: async () => loadBrowserSettings(),
    update: async (settings) => saveBrowserSettings(settings),
    updateCommandPalette: async (operation, legacy) => {
      const current = loadBrowserSettings()
      const preferences = current.commandPalette ?? legacy
      return saveBrowserSettings(current, operation.type === 'initialize'
        ? normalizeCommandPaletteState(preferences)
        : updateCommandPaletteState(preferences, operation))
    },
    reset: async () => saveBrowserSettings(defaultAppSettings()),
    openWindow: async (category) => {
      const query = new URLSearchParams(window.location.search)
      if (!query.has('surface')) {
        window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT, { detail: category }))
        return
      }
      const settings = new URLSearchParams({ surface: 'settings' })
      if (category) settings.set('category', category)
      window.open(`${window.location.pathname}?${settings}`, 'mootool-settings', 'width=860,height=720')
    },
    subscribe: subscribeBrowserSettings
  }
}

export const settingsApi: SettingsApi = typeof window !== 'undefined' && window.__TAURI_INTERNALS__
  ? createSettingsApi()
  : createBrowserSettingsApi()
