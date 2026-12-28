import type { CommandPaletteOperation, CommandPaletteState } from './commandPalette'

export const SETTINGS_SCHEMA_VERSION = 13 as const
export const MAX_CUSTOM_GROUPS = 32
export const MAX_CUSTOM_GROUP_NAME = 64

export type NavigationStyle = 'classic' | 'card' | 'grouped'

export type AppLanguage = 'zh-CN' | 'en-US' | 'ja-JP'
export type ThemePreference = 'system' | 'light' | 'dark'
export type WindowMaterial = 'auto' | 'solid' | 'vibrancy' | 'liquid-glass'

export function normalizeWindowMaterial(value: unknown): WindowMaterial {
  return value === 'solid' || value === 'vibrancy' || value === 'liquid-glass' ? value : 'auto'
}

export type InterfaceStyle = 'modern' | 'quiet' | 'hero' | 'smartisan' | 'miui-v5' | 'claude'
export const accentColors = ['yellow', 'coral', 'blue', 'green', 'red', 'purple', 'indigo', 'teal', 'orange'] as const
export type AccentColor = typeof accentColors[number]
export type CloseBehavior = 'ask' | 'hide' | 'quit'
export type RuntimeSettingsId = 'java' | 'groovy' | 'python' | 'node'
export type TranslationProvider = 'google' | 'bing' | 'deepl'
export type VaultTreeExpandMode = 'expandAll' | 'collapseAll'

export interface RuntimeRunOption {
  arguments: string
  workingDirectory: string
}

export interface CustomToolGroup {
  id: string
  name: string
  toolIds: string[]
}

const PRODUCT_TOOL_IDS = new Set([
  'quick-note', 'text-diff', 'reformat', 'json', 'config', 'runtime', 'protobuf', 'variables',
  'http', 'host', 'network', 'ua', 'encode', 'crypto', 'regex', 'cron', 'qrcode', 'timestamp',
  'message-board', 'translation', 'calculator', 'color', 'image', 'pdf', 'file-preview', 'batch-rename', 'system'
])

export interface AppSettings {
  schemaVersion: typeof SETTINGS_SCHEMA_VERSION
  revision: number
  commandPalette?: CommandPaletteState
  privacy: { privateMode: boolean }
  general: {
    language: AppLanguage
    launchAtLogin: boolean
    closeBehavior: CloseBehavior
    autoCheckUpdates: boolean
    autoDownloadUpdates: boolean
    startMaximized: boolean
    trayEnabled: boolean
    escapeHidesWindow: boolean
    legacyMigrationHintDismissed: boolean
  }
  appearance: {
    theme: ThemePreference
    windowMaterial: WindowMaterial
    interfaceStyle: InterfaceStyle
    unifiedBackground: boolean
    accentColor: AccentColor
    fontFamily: string
    fontSize: number
  }
  layout: {
    hideNavigationTitles: boolean
    navigationStyle: NavigationStyle
    compactNavigation: boolean
    showSeparators: boolean
    customGroups: CustomToolGroup[]
    paneSizes: Record<string, number[]>
    showRecent: boolean
    favoriteToolIds: string[]
    hiddenNavigationToolIds: string[]
  }
  editor: {
    softWrap: boolean
    jsonFontName: string
    jsonFontSize: number
    quickNoteFontName: string
    quickNoteFontSize: number
    sqlDialect: string
  }
  network: {
    requestTimeoutMs: number
    proxyEnabled: boolean
    proxyHost: string
    proxyPort: string
    proxyUsername: string
    translationTimeoutMs: number
  }
  runtime: {
    javaPath: string
    groovyPath: string
    pythonPath: string
    nodePath: string
    environment: Record<string, string>
    drafts: Record<RuntimeSettingsId, string>
    options: Record<RuntimeSettingsId, RuntimeRunOption>
  }
  data: {
    directory: string
  }
  vault: {
    autoCommit: boolean
    quickNotePath: string
    jsonPath: string
    rootDirectory: string | null
    gitRemote: string
    gitUsername: string
    autoCommitIdleSeconds: number
    autoCommitInactiveSeconds: number
    autoPullMinutes: number
    hideGitignoredFiles: boolean
    quickNoteTreeExpandMode: VaultTreeExpandMode
    jsonTreeExpandMode: VaultTreeExpandMode
  }
  shortcuts: {
    search: string
    settings: string
    globalSearchEnabled: boolean
    globalSearch: string
  }
  tools: {
    recent: string[]
    qrCodeSize: number
    qrErrorCorrection: 'L' | 'M' | 'Q' | 'H'
    randomStringLength: number
    exportDirectory: string
    translationProvider: TranslationProvider
    translationSourceLang: string
    translationTargetLang: string
  }
}

export type SettingsListener = (settings: AppSettings) => void
export type UnlistenSettings = () => void

export interface SettingsApi {
  get(): Promise<AppSettings>
  update(settings: AppSettings): Promise<AppSettings>
  updateCommandPalette(operation: CommandPaletteOperation | { type: 'initialize' }, legacy?: CommandPaletteState): Promise<AppSettings>
  reset(): Promise<AppSettings>
  openWindow(category?: string): Promise<void>
  subscribe(listener: SettingsListener): Promise<UnlistenSettings>
}

export function normalizeCloseBehavior(value: unknown): CloseBehavior {
  if (value === 'hide' || value === 'minimizeToTray') return 'hide'
  if (value === 'quit') return 'quit'
  return 'ask'
}

export function defaultAppSettings(): AppSettings {
  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    revision: 0,
    privacy: { privateMode: false },
    general: {
      language: 'zh-CN',
      launchAtLogin: false,
      closeBehavior: 'ask',
      autoCheckUpdates: true,
      autoDownloadUpdates: true,
      startMaximized: false,
      trayEnabled: true,
      escapeHidesWindow: true,
      legacyMigrationHintDismissed: true
    },
    appearance: {
      theme: 'system',
      windowMaterial: 'auto',
      interfaceStyle: 'modern',
      unifiedBackground: true,
      accentColor: 'blue',
      fontFamily: 'system-ui',
      fontSize: 13
    },
    layout: {
      hideNavigationTitles: false,
      navigationStyle: 'classic',
      compactNavigation: false,
      showSeparators: true,
      customGroups: [],
      paneSizes: {},
      showRecent: false,
      favoriteToolIds: [],
      hiddenNavigationToolIds: []
    },
    editor: {
      softWrap: true,
      jsonFontName: 'ui-monospace',
      jsonFontSize: 14,
      quickNoteFontName: 'ui-monospace',
      quickNoteFontSize: 14,
      sqlDialect: 'Standard SQL'
    },
    network: {
      requestTimeoutMs: 30_000,
      proxyEnabled: false,
      proxyHost: '',
      proxyPort: '',
      proxyUsername: '',
      translationTimeoutMs: 15_000
    },
    runtime: {
      javaPath: '',
      groovyPath: '',
      pythonPath: '',
      nodePath: '',
      environment: {},
      drafts: { java: '', groovy: '', python: '', node: '' },
      options: {
        java: { arguments: '', workingDirectory: '' },
        groovy: { arguments: '', workingDirectory: '' },
        python: { arguments: '', workingDirectory: '' },
        node: { arguments: '', workingDirectory: '' }
      }
    },
    data: {
      directory: ''
    },
    vault: {
      autoCommit: true,
      quickNotePath: '',
      jsonPath: '',
      rootDirectory: null,
      gitRemote: '',
      gitUsername: '',
      autoCommitIdleSeconds: 30,
      autoCommitInactiveSeconds: 120,
      autoPullMinutes: 0,
      hideGitignoredFiles: true,
      quickNoteTreeExpandMode: 'expandAll',
      jsonTreeExpandMode: 'expandAll'
    },
    shortcuts: {
      search: 'CommandOrControl+K',
      settings: 'CommandOrControl+,',
      globalSearchEnabled: false,
      globalSearch: 'CommandOrControl+Shift+Space'
    },
    tools: {
      recent: [],
      qrCodeSize: 300,
      qrErrorCorrection: 'M',
      randomStringLength: 16,
      exportDirectory: '',
      translationProvider: 'google',
      translationSourceLang: 'auto',
      translationTargetLang: 'zh-CN'
    }
  }
}

export const sqlDialects = [
  'Standard SQL',
  'MySQL',
  'MariaDB',
  'PostgreSQL',
  'Oracle PL/SQL',
  'SQL Server Transact-SQL',
  'IBM DB2',
  'Couchbase N1QL',
  'Amazon Redshift',
  'Spark'
] as const

const NAVIGATION_STYLES: NavigationStyle[] = ['classic', 'card', 'grouped']

export function normalizePaneSizeList(sizes: readonly number[]): number[] {
  const total = sizes.reduce((sum, size) => sum + size, 0)
  if (!(total > 0) || sizes.some((size) => !Number.isFinite(size) || size <= 0)) {
    return sizes.map(() => Number((1 / Math.max(sizes.length, 1)).toFixed(6)))
  }
  return sizes.map((size) => Number((size / total).toFixed(6)))
}

export function storedPaneSizes(
  paneSizes: Record<string, number[]>,
  id: string,
  legacyId: string | undefined,
  count: number
): number[] | null {
  const current = paneSizes[id]
  if (current?.length === count) return current
  const legacy = legacyId ? paneSizes[legacyId] : undefined
  return legacy?.length === count ? legacy : null
}

export function normalizePaneSizes(value: unknown): Record<string, number[]> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .slice(0, 64)
    .flatMap(([key, sizes]) => {
      if (!/^[a-z0-9-]{1,64}$/i.test(key) || !Array.isArray(sizes) || sizes.length < 2 || sizes.length > 4) return []
      const validSizes = sizes.map(Number)
      if (validSizes.some((size) => !Number.isFinite(size) || size <= 0)) return []
      const ratios = normalizePaneSizeList(validSizes)
      if (ratios.some(size => size <= 0)) return []
      return [[key, ratios]]
    }))
}

export function normalizeShortcutSettings(value: unknown): AppSettings['shortcuts'] {
  const defaults = defaultAppSettings().shortcuts
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const legacyPalette = typeof record.globalSearchEnabled !== 'boolean'
  const search = typeof record.search === 'string'
    ? record.search
    : legacyPalette && typeof record.globalSearch === 'string'
      ? record.globalSearch
      : defaults.search
  return {
    search,
    settings: typeof record.settings === 'string' ? record.settings : defaults.settings,
    globalSearchEnabled: record.globalSearchEnabled === true,
    globalSearch: legacyPalette ? defaults.globalSearch : typeof record.globalSearch === 'string' ? record.globalSearch : defaults.globalSearch
  }
}

function navigationIds(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((id): id is string => typeof id === 'string' && PRODUCT_TOOL_IDS.has(id)))]
    : []
}

export function normalizeRecentTools(value: unknown): string[] {
  return navigationIds(value).slice(0, 5)
}

export function normalizeLayoutSettings(value: unknown, legacyFavorites?: unknown): AppSettings['layout'] {
  const defaults = defaultAppSettings().layout
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  return {
    ...defaults,
    navigationStyle: normalizeNavigationStyle(record.navigationStyle),
    compactNavigation: record.compactNavigation === true,
    showSeparators: record.showSeparators !== false,
    customGroups: normalizeCustomGroups(record.customGroups),
    paneSizes: normalizePaneSizes(record.paneSizes),
    showRecent: record.showRecent === true,
    hideNavigationTitles: typeof record.hideNavigationTitles === 'boolean'
      ? record.hideNavigationTitles
      : record.sidebarCompact === true,
    favoriteToolIds: navigationIds(record.favoriteToolIds ?? legacyFavorites),
    hiddenNavigationToolIds: navigationIds(record.hiddenNavigationToolIds ?? record.hiddenTools)
  }
}

export function normalizeNavigationStyle(value: unknown): NavigationStyle {
  return typeof value === 'string' && NAVIGATION_STYLES.includes(value as NavigationStyle)
    ? value as NavigationStyle
    : 'classic'
}

function normalizedFontName(value: string): string {
  const trimmed = Array.from(value.trim()).slice(0, 120).join('')
  return /[\u0000-\u001f\u007f-\u009f]/u.test(trimmed) ? '' : trimmed
}

export function normalizeAppearanceSettings(value: Partial<AppSettings['appearance']> | undefined): AppSettings['appearance'] {
  const defaults = defaultAppSettings().appearance
  const styles: InterfaceStyle[] = ['modern', 'quiet', 'hero', 'smartisan', 'miui-v5', 'claude']
  return {
    theme: value?.theme === 'light' || value?.theme === 'dark' ? value.theme : defaults.theme,
    windowMaterial: normalizeWindowMaterial(value?.windowMaterial),
    interfaceStyle: styles.find(style => style === value?.interfaceStyle) ?? defaults.interfaceStyle,
    accentColor: accentColors.find(color => color === value?.accentColor) ?? defaults.accentColor,
    unifiedBackground: value?.unifiedBackground !== false,
    fontFamily: normalizeInterfaceFontFamily(value?.fontFamily),
    fontSize: normalizeInterfaceFontSize(value?.fontSize)
  }
}

export function normalizeInterfaceFontFamily(value: unknown): string {
  if (typeof value !== 'string') return 'system-ui'
  const trimmed = normalizedFontName(value)
  if (!trimmed || trimmed === 'system') return 'system-ui'
  if (trimmed === 'mono') return 'ui-monospace'
  return trimmed
}

export function boundedInteger(value: unknown, minimum: number, maximum: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(minimum, Math.min(maximum, Math.round(value))) : fallback
}

export function normalizeInterfaceFontSize(value: unknown): number {
  return boundedInteger(value, 12, 18, 13)
}

export function normalizeEditorFontName(value: unknown): string {
  if (typeof value !== 'string') return 'ui-monospace'
  const trimmed = normalizedFontName(value)
  if (!trimmed || trimmed === 'mono') return 'ui-monospace'
  if (trimmed === 'system') return 'system-ui'
  return trimmed
}

export function normalizeEditorSettings(editor: unknown): AppSettings['editor'] {
  const defaults = defaultAppSettings().editor
  const legacy = editor && typeof editor === 'object' ? editor as Partial<AppSettings['editor']> & { jsonFontFamily?: unknown; quickNoteFontFamily?: unknown; wordWrap?: unknown; fontSize?: unknown; tabSize?: unknown } : undefined
  const softWrap = typeof legacy?.softWrap === 'boolean'
    ? legacy.softWrap
    : typeof legacy?.wordWrap === 'boolean'
      ? legacy.wordWrap
      : defaults.softWrap
  const next = {
    ...defaults,
    ...legacy,
    sqlDialect: sqlDialects.find(name => name === legacy?.sqlDialect) ?? defaults.sqlDialect,
    jsonFontName: normalizeEditorFontName(legacy?.jsonFontName ?? legacy?.jsonFontFamily),
    jsonFontSize: boundedInteger(legacy?.jsonFontSize, 11, 24, defaults.jsonFontSize),
    quickNoteFontSize: boundedInteger(legacy?.quickNoteFontSize, 11, 24, defaults.quickNoteFontSize),
    quickNoteFontName: normalizeEditorFontName(legacy?.quickNoteFontName ?? legacy?.quickNoteFontFamily),
    softWrap
  }
  delete (next as { jsonFontFamily?: unknown }).jsonFontFamily
  delete (next as { quickNoteFontFamily?: unknown }).quickNoteFontFamily
  delete (next as { wordWrap?: unknown }).wordWrap
  delete (next as { fontSize?: unknown }).fontSize
  delete (next as { tabSize?: unknown }).tabSize
  return next
}

function clampTimeoutMs(value: unknown, fallback: number): number {
  return boundedInteger(value, 1_000, 120_000, fallback)
}

const RUNTIME_OPTION_IDS = ['java', 'groovy', 'python', 'node'] as const

export const runtimeDraftLimit = 1024 * 1024
export const runtimeArgumentsLimit = 2000
export const runtimeDirectoryLimit = 1000

// IPC and settings JSON must not end with half of a surrogate pair.
export function runtimePrefix(value: string, limit: number): string {
  return utf16Prefix(value, limit)
}

function utf16Prefix(value: string, limit: number): string {
  if (value.length <= limit) return value
  return value.slice(0, /[\uD800-\uDBFF]/.test(value[limit - 1]) ? limit - 1 : limit)
}

export function normalizeRuntimeOption(value: unknown): RuntimeRunOption {
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const args = typeof record.arguments === 'string'
    ? record.arguments
    : typeof record.argumentsText === 'string' ? record.argumentsText : ''
  return {
    arguments: runtimePrefix(args, runtimeArgumentsLimit),
    workingDirectory: typeof record.workingDirectory === 'string' ? runtimePrefix(record.workingDirectory, runtimeDirectoryLimit) : ''
  }
}

export function normalizeRuntimeSettings(value: unknown): AppSettings['runtime'] {
  const defaults = defaultAppSettings().runtime
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const optionsRecord = record.options && typeof record.options === 'object' ? record.options as Record<string, unknown> : {}
  const draftsRecord = record.drafts && typeof record.drafts === 'object' ? record.drafts as Record<string, unknown> : {}
  const options = { ...defaults.options }
  const drafts = { ...defaults.drafts }
  for (const id of RUNTIME_OPTION_IDS) {
    options[id] = normalizeRuntimeOption(optionsRecord[id])
    drafts[id] = typeof draftsRecord[id] === 'string' ? runtimePrefix(draftsRecord[id], runtimeDraftLimit) : defaults.drafts[id]
  }
  return {
    ...defaults,
    javaPath: typeof record.javaPath === 'string' ? record.javaPath : defaults.javaPath,
    groovyPath: typeof record.groovyPath === 'string' ? record.groovyPath : defaults.groovyPath,
    pythonPath: typeof record.pythonPath === 'string' ? record.pythonPath : defaults.pythonPath,
    nodePath: typeof record.nodePath === 'string' ? record.nodePath : defaults.nodePath,
    environment: record.environment && typeof record.environment === 'object' && !Array.isArray(record.environment)
      ? record.environment as AppSettings['runtime']['environment']
      : defaults.environment,
    drafts,
    options
  }
}

export function normalizeDataSettings(value: unknown): AppSettings['data'] {
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  return { directory: typeof record.directory === 'string' ? record.directory.trim() : '' }
}

export function normalizeVaultSettings(value: unknown): AppSettings['vault'] {
  const defaults = defaultAppSettings().vault
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const legacyRoot = typeof record.rootDirectory === 'string' ? record.rootDirectory.trim() : ''
  const jsonPath = typeof record.jsonPath === 'string' && record.jsonPath.trim() ? record.jsonPath.trim() : legacyRoot
  const quickNotePath = typeof record.quickNotePath === 'string' ? record.quickNotePath.trim() : ''
  return {
    ...defaults,
    autoCommit: typeof record.autoCommit === 'boolean' ? record.autoCommit : defaults.autoCommit,
    quickNotePath,
    jsonPath,
    rootDirectory: jsonPath || null,
    gitRemote: typeof record.gitRemote === 'string' ? record.gitRemote : defaults.gitRemote,
    gitUsername: typeof record.gitUsername === 'string' ? record.gitUsername : defaults.gitUsername,
    autoCommitIdleSeconds: boundedInteger(record.autoCommitIdleSeconds, 5, 3_600, defaults.autoCommitIdleSeconds),
    autoCommitInactiveSeconds: boundedInteger(record.autoCommitInactiveSeconds, 5, 3_600, defaults.autoCommitInactiveSeconds),
    autoPullMinutes: boundedInteger(record.autoPullMinutes, 0, 1_440, defaults.autoPullMinutes),
    hideGitignoredFiles: typeof record.hideGitignoredFiles === 'boolean' ? record.hideGitignoredFiles : defaults.hideGitignoredFiles,
    quickNoteTreeExpandMode: record.quickNoteTreeExpandMode === 'collapseAll' ? 'collapseAll' : 'expandAll',
    jsonTreeExpandMode: record.jsonTreeExpandMode === 'collapseAll' ? 'collapseAll' : 'expandAll'
  }
}

export function normalizeNetworkSettings(value: unknown): AppSettings['network'] {
  const defaults = defaultAppSettings().network
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const enabled = typeof record.proxyEnabled === 'boolean' ? record.proxyEnabled : record.proxyMode === 'manual'
  let proxyPort = ''
  if (typeof record.proxyPort === 'string') proxyPort = record.proxyPort.trim().slice(0, 16)
  else if (typeof record.proxyPort === 'number' && Number.isFinite(record.proxyPort)) {
    proxyPort = !enabled && record.proxyPort === 8080 ? '' : String(record.proxyPort)
  }
  const requestTimeoutMs = typeof record.requestTimeoutMs === 'number'
    ? record.requestTimeoutMs
    : typeof record.timeoutSeconds === 'number' ? record.timeoutSeconds * 1_000 : undefined
  const translationTimeoutMs = typeof record.translationTimeoutMs === 'number'
    ? record.translationTimeoutMs
    : typeof record.translationTimeoutSeconds === 'number' ? record.translationTimeoutSeconds * 1_000 : undefined
  return {
    ...defaults,
    requestTimeoutMs: clampTimeoutMs(requestTimeoutMs, defaults.requestTimeoutMs),
    translationTimeoutMs: clampTimeoutMs(translationTimeoutMs, defaults.translationTimeoutMs),
    proxyEnabled: enabled,
    proxyHost: typeof record.proxyHost === 'string' ? record.proxyHost : defaults.proxyHost,
    proxyPort,
    proxyUsername: typeof record.proxyUsername === 'string' ? record.proxyUsername : defaults.proxyUsername
  }
}

export function normalizeCustomGroups(value: unknown): CustomToolGroup[] {
  if (!Array.isArray(value)) return []
  const groupIds = new Set<string>()
  const groups: CustomToolGroup[] = []
  for (const [index, candidate] of value.slice(0, MAX_CUSTOM_GROUPS).entries()) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue
    const record = candidate as Record<string, unknown>
    const name = typeof record.name === 'string' ? utf16Prefix(record.name.trim(), MAX_CUSTOM_GROUP_NAME).trimEnd() : ''
    const toolIds = navigationIds(record.toolIds)
    if (!isValidCustomGroupName(name) || !toolIds.length) continue
    const requested = typeof record.id === 'string' && /^[a-z0-9_-]{1,80}$/i.test(record.id)
      ? record.id : 'custom-' + (index + 1)
    let id = requested
    let suffix = 2
    while (groupIds.has(id)) {
      const ending = '-' + suffix++
      id = requested.slice(0, 80 - ending.length) + ending
    }
    groupIds.add(id)
    groups.push({ id, name, toolIds })
  }
  return groups
}

export function isValidCustomGroupName(value: string): boolean {
  const name = value.trim()
  return name.length > 0 && name.length <= MAX_CUSTOM_GROUP_NAME && !/[\u0000-\u001f\u007f-\u009f]/u.test(name)
}
