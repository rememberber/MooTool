import { describe, expect, it } from 'vitest'
import { defaultAppSettings, normalizeAppearanceSettings, normalizeCloseBehavior, normalizeCustomGroups, normalizeEditorFontName, normalizeEditorSettings, normalizeInterfaceFontFamily, normalizeInterfaceFontSize, normalizeRecentTools, normalizeLayoutSettings, normalizeNetworkSettings, normalizePaneSizes, normalizeDataSettings, normalizeRuntimeSettings, normalizeShortcutSettings, normalizeVaultSettings, SETTINGS_SCHEMA_VERSION, storedPaneSizes } from './settings'

describe('settings contract', () => {
  it('restores at most five distinct product tools and clamps saved font sizes', () => {
    expect(normalizeRecentTools(['home', 'json', 'json', null, 'missing', 'config', 'http', 'ua', 'regex', 'image']))
      .toEqual(['json', 'config', 'http', 'ua', 'regex'])
    expect(normalizeRecentTools({})).toEqual([])
    expect([10, 13.6, 21, null].map(normalizeInterfaceFontSize)).toEqual([12, 14, 18, 13])
    expect(normalizeEditorSettings({ jsonFontSize: 10, quickNoteFontSize: 15.5, softWrap: false }))
      .toMatchObject({ jsonFontSize: 11, quickNoteFontSize: 16, softWrap: false })
    expect(normalizeEditorSettings({ jsonFontSize: '16', quickNoteFontSize: 250 }))
      .toMatchObject({ jsonFontSize: 14, quickNoteFontSize: 24 })
  })

  it('owns the current custom-group schema', () => {
    const settings = defaultAppSettings()

    expect(settings.schemaVersion).toBe(SETTINGS_SCHEMA_VERSION)
    expect(settings.layout.customGroups).toEqual([])
    expect(settings.layout.navigationStyle).toBe('classic')
    expect(settings.layout.compactNavigation).toBe(false)
    expect(settings.layout.showSeparators).toBe(true)
    expect(settings.layout.showRecent).toBe(false)
    expect(settings.general.autoCheckUpdates).toBe(true)
    expect(settings.general.autoDownloadUpdates).toBe(true)
    expect(settings.general.escapeHidesWindow).toBe(true)
    expect(settings.data).toEqual({ directory: '' })
    expect(normalizeCloseBehavior('minimizeToTray')).toBe('hide')
    expect(normalizeCloseBehavior('hide')).toBe('hide')
    expect(normalizeCloseBehavior('quit')).toBe('quit')
    expect(normalizeCloseBehavior('tray')).toBe('ask')
    expect(settings.editor.jsonFontSize).toBe(14)
    expect(settings.editor.quickNoteFontName).toBe('ui-monospace')
    expect(normalizeEditorFontName('mono')).toBe('ui-monospace')
    expect(normalizeEditorFontName('system')).toBe('system-ui')
    expect(normalizeEditorFontName(' PingFang SC ')).toBe('PingFang SC')
    expect(normalizePaneSizes({ json: [200, 600, 200], invalid: [0, 1], underflow: [1, 1e10], overflow: [1e308, 1e308], '../unsafe': [1, 1], legacy: 260 })).toEqual({
      json: [0.2, 0.6, 0.2]
    })
    expect(storedPaneSizes({ 'http-workspace': [0.2, 0.8], 'http-collection': [0.4, 0.6] }, 'http-workspace', 'http-collection', 2)).toEqual([0.2, 0.8])
    expect(storedPaneSizes({ 'http-collection': [0.4, 0.6] }, 'http-workspace', 'http-collection', 2)).toEqual([0.4, 0.6])
    expect(normalizeNetworkSettings({ proxyMode: 'manual', proxyPort: 7890 })).toMatchObject({ proxyEnabled: true, proxyPort: '7890' })
    expect(normalizeNetworkSettings({ proxyMode: 'system', proxyPort: 8080 })).toMatchObject({ proxyEnabled: false, proxyPort: '' })
    expect(normalizeRuntimeSettings({
      options: { java: { argumentsText: '--legacy' }, node: { arguments: '--current', workingDirectory: '/tmp' } }
    }).options.java).toEqual({ arguments: '--legacy', workingDirectory: '' })
    expect(normalizeRuntimeSettings({
      options: { java: { argumentsText: '--legacy' }, node: { arguments: '--current', workingDirectory: '/tmp' } }
    }).options.node).toEqual({ arguments: '--current', workingDirectory: '/tmp' })
    expect(normalizeVaultSettings({}).autoCommit).toBe(true)
    expect(normalizeVaultSettings({ autoCommit: false }).autoCommit).toBe(false)
    expect(normalizeVaultSettings({ rootDirectory: '/old/json', quickNoteTreeExpandMode: 'collapseAll' })).toMatchObject({
      quickNotePath: '',
      jsonPath: '/old/json',
      rootDirectory: '/old/json',
      quickNoteTreeExpandMode: 'collapseAll'
    })
    expect(normalizeVaultSettings({ jsonPath: '/new/json', rootDirectory: '/old/json' }).jsonPath).toBe('/new/json')
    expect(normalizeDataSettings({ directory: ' /data ', historyLimit: 500 })).toEqual({ directory: '/data' })
    expect(normalizeDataSettings({ historyLimit: 500 }).directory).toBe('')
    expect(defaultAppSettings().runtime.options.java.arguments).toBe('')
    expect(defaultAppSettings().network.proxyEnabled).toBe(false)
    expect(defaultAppSettings().network.proxyPort).toBe('')
    expect(normalizeInterfaceFontFamily('system')).toBe('system-ui')
    expect(normalizeInterfaceFontFamily('mono')).toBe('ui-monospace')
    expect(normalizeInterfaceFontFamily('PingFang SC')).toBe('PingFang SC')
    expect(defaultAppSettings().appearance.fontFamily).toBe('system-ui')
    expect(defaultAppSettings().appearance).not.toHaveProperty('uiScale')
    expect(normalizeLayoutSettings({ density: 'compact', compactNavigation: false })).not.toHaveProperty('density')
    expect(normalizeLayoutSettings({ sidebarCompact: true, showGroupTitles: false, hiddenTools: ['json', '../unsafe'] })).toMatchObject({
      hideNavigationTitles: true,
      hiddenNavigationToolIds: ['json']
    })
    expect(normalizeLayoutSettings({}, ['json', 'home', 'quick-note', 'json', 'editor-lab']).favoriteToolIds).toEqual(['json', 'quick-note'])
    expect(normalizeLayoutSettings({ favoriteToolIds: [] }, ['json']).favoriteToolIds).toEqual([])
    expect(defaultAppSettings().tools).not.toHaveProperty('favorites')
    expect(defaultAppSettings().layout.hideNavigationTitles).toBe(false)
    expect(defaultAppSettings().editor.softWrap).toBe(true)
    expect(normalizeShortcutSettings({ globalSearch: 'CommandOrControl+K', settings: 'CommandOrControl+,' })).toEqual({
      search: 'CommandOrControl+K',
      settings: 'CommandOrControl+,',
      globalSearchEnabled: false,
      globalSearch: 'CommandOrControl+Shift+Space'
    })
    expect(normalizeEditorSettings({ wordWrap: false, fontSize: 18, tabSize: 8 }).softWrap).toBe(false)
    expect(settings.network.translationTimeoutMs).toBe(15_000)
    expect(normalizeNetworkSettings({ timeoutSeconds: 45, translationTimeoutSeconds: 20 })).toMatchObject({ requestTimeoutMs: 45_000, translationTimeoutMs: 20_000 })
    expect(normalizeNetworkSettings({ requestTimeoutMs: 50, translationTimeoutMs: 999_999 })).toMatchObject({ requestTimeoutMs: 1_000, translationTimeoutMs: 120_000 })
    expect(settings.vault.quickNoteTreeExpandMode).toBe('expandAll')
    expect(settings.vault.jsonTreeExpandMode).toBe('expandAll')
  })

  it('normalizes custom groups to known production tools and safe unique identifiers', () => {
    expect(normalizeCustomGroups([
      { id: 'daily', name: ' Daily ', toolIds: ['calculator', 'calculator', 'unknown'] },
      { id: 'daily', name: 'duplicate', toolIds: ['json'] },
      { id: '../unsafe', name: 'unsafe', toolIds: ['json'] },
      { id: 'empty', name: 'empty', toolIds: [] }
    ])).toEqual([
      { id: 'daily', name: 'Daily', toolIds: ['calculator'] },
      { id: 'daily-2', name: 'duplicate', toolIds: ['json'] },
      { id: 'custom-3', name: 'unsafe', toolIds: ['json'] }
    ])
  })

  it('accepts the Electron group count, name length and identifiers', () => {
    const name = '工具'.repeat(32)
    const groups = Array.from({ length: 33 }, (_, index) => ({
      id: `Workspace_${index}`, name, toolIds: ['quick-note']
    }))
    const normalized = normalizeCustomGroups(groups)
    expect(normalized).toEqual(groups.slice(0, 32))
    expect(normalizeCustomGroups([
      { ...groups[0], name: `${name}A` },
      { ...groups[1], name: 'bad\u0000name' }
    ])).toEqual([groups[0]])
  })

  it('recovers valid custom groups in order without splitting names or overflowing IDs', () => {
    const id = 'x'.repeat(80)
    const name = '组'.repeat(63)
    const groups = normalizeCustomGroups([
      { id, name: ' One ', toolIds: ['http', 'json', 'http', null] },
      { id, name: name + '😀', toolIds: ['ua'] },
      { name: 'Three', toolIds: ['missing', 'config'] },
      { id: 'custom-3', name: 'Four', toolIds: ['pdf'] }
    ])
    expect(groups.map(group => group.id)).toEqual([id, 'x'.repeat(78) + '-2', 'custom-3', 'custom-3-2'])
    expect(groups[1].name).toBe(name)
    expect(normalizeCustomGroups(groups)).toEqual(groups)
  })

  it('repairs individual appearance, editor and schedule preferences', () => {
    const appearance = normalizeAppearanceSettings(JSON.parse('{"theme":"dark","accentColor":"unknown","interfaceStyle":123,"fontFamily":"mono"}'))
    expect(appearance).toMatchObject({ theme: 'dark', accentColor: 'blue', interfaceStyle: 'modern', fontFamily: 'ui-monospace' })
    expect(normalizeEditorSettings({ sqlDialect: 'other', quickNoteFontName: 'bad\nfont', softWrap: false }))
      .toMatchObject({ sqlDialect: 'Standard SQL', quickNoteFontName: 'ui-monospace', softWrap: false })
    expect(normalizeVaultSettings({ autoCommitIdleSeconds: -2, autoCommitInactiveSeconds: 4000, autoPullMinutes: 12.5 }))
      .toMatchObject({ autoCommitIdleSeconds: 5, autoCommitInactiveSeconds: 3600, autoPullMinutes: 13 })
    expect(normalizeVaultSettings({ autoCommitIdleSeconds: NaN, autoCommitInactiveSeconds: '30', autoPullMinutes: Infinity }))
      .toMatchObject({ autoCommitIdleSeconds: 30, autoCommitInactiveSeconds: 120, autoPullMinutes: 0 })
  })
})

it('bounds runtime persistence without splitting surrogate pairs', () => {
  const draft = '中'.repeat(1024 * 1024 - 1)
  const runtime = normalizeRuntimeSettings({
    drafts: { java: draft + '😀' },
    options: { python: { arguments: 'a'.repeat(1999) + '😀', workingDirectory: '中'.repeat(1001) } }
  })
  expect(runtime.drafts.java).toBe(draft)
  expect(runtime.options.python.arguments).toBe('a'.repeat(1999))
  expect(runtime.options.python.workingDirectory).toBe('中'.repeat(1000))
})
