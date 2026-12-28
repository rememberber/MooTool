import { describe, expect, it } from 'vitest'
import { defaultAppSettings, mergeSettings, normalizeCustomGroups } from './settings'

it('uses the MooTool Next visual defaults', () => {
  expect(defaultAppSettings.appearance.accentColor).toBe('blue')
  expect(defaultAppSettings.appearance.interfaceStyle).toBe('modern')
  expect(defaultAppSettings.appearance.fontSize).toBe(13)
  expect(defaultAppSettings.layout.navigationStyle).toBe('classic')
  expect(defaultAppSettings.layout.showRecent).toBe(false)
  expect(defaultAppSettings.editor.quickNoteFontSize).toBe(14)
  expect(defaultAppSettings.editor.jsonFontName).toBe('ui-monospace')
  expect(defaultAppSettings.editor.quickNoteFontName).toBe('ui-monospace')
  expect(defaultAppSettings.general.autoCheckUpdates).toBe(true)
  expect(defaultAppSettings.general.autoDownloadUpdates).toBe(true)
})

describe('mergeSettings', () => {
  it('enables both update preferences by default and retains explicit opt-outs after reload', () => {
    const fresh = mergeSettings(defaultAppSettings, { general: { language: 'en-US' } })
    expect(fresh.general).toMatchObject({ autoCheckUpdates: true, autoDownloadUpdates: true })
    const disabled = mergeSettings(fresh, { general: { autoCheckUpdates: false, autoDownloadUpdates: false } })
    expect(mergeSettings(defaultAppSettings, JSON.parse(JSON.stringify(disabled))).general)
      .toMatchObject({ autoCheckUpdates: false, autoDownloadUpdates: false })
    expect(mergeSettings(defaultAppSettings, { general: { autoDownloadUpdates: false } }).general)
      .toMatchObject({ autoCheckUpdates: true, autoDownloadUpdates: false })
    expect(mergeSettings(defaultAppSettings, { general: {
      autoCheckUpdates: null as unknown as boolean, autoDownloadUpdates: 'invalid' as unknown as boolean
    } }).general).toMatchObject({ autoCheckUpdates: true, autoDownloadUpdates: true })
  })
  it('merges one section without dropping unrelated values', () => {
    const settings = mergeSettings(defaultAppSettings, {
      general: { language: 'en-US' },
      layout: { compactNavigation: true }
    })

    expect(settings.general.language).toBe('en-US')
    expect(settings.general.trayEnabled).toBe(defaultAppSettings.general.trayEnabled)
    expect(settings.layout.compactNavigation).toBe(true)
    expect(settings.layout.showRecent).toBe(false)
    expect(settings.appearance).toEqual(defaultAppSettings.appearance)
  })

  it('preserves an explicit recent-tools preference', () => {
    expect(mergeSettings(defaultAppSettings, { layout: { showRecent: true } }).layout.showRecent).toBe(true)
  })

  it('normalizes numeric settings at their supported boundaries', () => {
    const settings = mergeSettings(defaultAppSettings, {
      appearance: { fontSize: 200 },
      editor: { jsonFontSize: 1 },
      network: { requestTimeoutMs: 50, translationTimeoutMs: 999999 },
      vault: { autoCommitIdleSeconds: 1, autoCommitInactiveSeconds: 999999 },
      tools: { qrCodeSize: 12, randomStringLength: 99999, translationProvider: 'bing' }
    })

    expect(settings.appearance.fontSize).toBe(18)
    expect(settings.editor.jsonFontSize).toBe(11)
    expect(settings.tools.qrCodeSize).toBe(120)
    expect(settings.tools.randomStringLength).toBe(4096)
    expect(settings.network.requestTimeoutMs).toBe(1_000)
    expect(settings.network.translationTimeoutMs).toBe(120_000)
    expect(settings.vault.autoCommitIdleSeconds).toBe(5)
    expect(settings.vault.autoCommitInactiveSeconds).toBe(3_600)
    expect(settings.tools.translationProvider).toBe('bing')
  })

  it('migrates legacy localized translation language names to language codes', () => {
    const settings = mergeSettings(defaultAppSettings, {
      tools: { translationSourceLang: 'English', translationTargetLang: '英语' }
    })

    expect(settings.tools.translationSourceLang).toBe('auto')
    expect(settings.tools.translationTargetLang).toBe('en')
  })

  it('fills current defaults when migrating schema v2 settings', () => {
    const settings = mergeSettings(defaultAppSettings, {
      schemaVersion: 2,
      runtime: {
        javaPath: '/opt/java',
        groovyPath: '',
        pythonPath: '/opt/python',
        nodePath: '/opt/node'
      }
    })

    expect(settings.schemaVersion).toBe(15)
    expect(settings.appearance.interfaceStyle).toBe('modern')
    expect(settings.runtime.javaPath).toBe('/opt/java')
    expect(settings.runtime.drafts).toEqual(defaultAppSettings.runtime.drafts)
    expect(settings.runtime.options).toEqual(defaultAppSettings.runtime.options)
    expect(settings.layout.paneSizes).toEqual({})
    expect(settings.layout.customGroups).toEqual([])
    expect(settings.layout.hiddenNavigationToolIds).toEqual([])
    expect(settings.general.autoDownloadUpdates).toBe(true)
    expect(settings.general.legacyMigrationHintDismissed).toBe(true)
    expect(settings.vault.autoCommitIdleSeconds).toBe(30)
    expect(settings.vault.autoCommitInactiveSeconds).toBe(120)
    expect(settings.vault.quickNoteTreeExpandMode).toBe('expandAll')
    expect(settings.vault.jsonTreeExpandMode).toBe('expandAll')
  })

  it('keeps the Java migration tip for fresh installs', () => {
    const settings = mergeSettings(defaultAppSettings, defaultAppSettings)
    expect(settings.general.legacyMigrationHintDismissed).toBe(false)
  })

  it('dismisses the Java migration tip when upgrading existing Next settings', () => {
    const settings = mergeSettings(defaultAppSettings, {
      schemaVersion: 10,
      general: { language: 'en-US' }
    })
    expect(settings.general.legacyMigrationHintDismissed).toBe(true)
    expect(settings.general.language).toBe('en-US')
  })

  it('preserves an explicit Java migration tip dismissal flag', () => {
    const settings = mergeSettings(defaultAppSettings, {
      schemaVersion: 10,
      general: { legacyMigrationHintDismissed: false }
    })
    expect(settings.general.legacyMigrationHintDismissed).toBe(false)
  })

  it('normalizes custom navigation groups and removes invalid tool ids', () => {
    const groups = normalizeCustomGroups([
      { id: 'daily', name: '  My tools  ', toolIds: ['json', 'json', 'mootool', 'unknown' as 'json'] },
      { id: 'daily', name: 'Second', toolIds: ['cron'] },
      { id: 'empty-name', name: '   ', toolIds: ['regex'] }
    ])

    expect(groups).toEqual([
      { id: 'daily', name: 'My tools', toolIds: ['json'] },
      { id: 'daily-2', name: 'Second', toolIds: ['cron'] }
    ])
  })

  it('normalizes favorite and hidden tools without allowing the home item', () => {
    const settings = mergeSettings(defaultAppSettings, {
      layout: {
        favoriteToolIds: ['crypto', 'mootool', 'json', 'crypto', 'invalid' as 'json'],
        hiddenNavigationToolIds: ['json', 'json', 'mootool', 'unknown' as 'json']
      }
    })

    expect(settings.layout.favoriteToolIds).toEqual(['crypto', 'json'])
    expect(settings.layout.hiddenNavigationToolIds).toEqual(['json'])
  })

  it('persists vault tree expand modes', () => {
    const settings = mergeSettings(defaultAppSettings, {
      vault: { quickNoteTreeExpandMode: 'collapseAll', jsonTreeExpandMode: 'collapseAll' }
    })

    expect(settings.vault.quickNoteTreeExpandMode).toBe('collapseAll')
    expect(settings.vault.jsonTreeExpandMode).toBe('collapseAll')
  })

  it('normalizes unknown vault tree expand modes', () => {
    const settings = mergeSettings(defaultAppSettings, {
      vault: {
        quickNoteTreeExpandMode: 'unknown' as 'expandAll',
        jsonTreeExpandMode: 'unknown' as 'collapseAll'
      }
    })

    expect(settings.vault.quickNoteTreeExpandMode).toBe('expandAll')
    expect(settings.vault.jsonTreeExpandMode).toBe('expandAll')
  })

  it('normalizes persisted workspace pane sizes', () => {
    const settings = mergeSettings(defaultAppSettings, {
      layout: { paneSizes: { json: [200, 600, 200], invalid: [0, 1], '../unsafe': [1, 1] } }
    })

    expect(settings.layout.paneSizes.json).toEqual([0.2, 0.6, 0.2])
    expect(settings.layout.paneSizes.invalid).toBeUndefined()
    expect(settings.layout.paneSizes['../unsafe']).toBeUndefined()
  })

  it('normalizes unknown interface styles', () => {
    const settings = mergeSettings(defaultAppSettings, {
      appearance: { interfaceStyle: 'unknown' as 'modern' }
    })

    expect(settings.appearance.interfaceStyle).toBe('modern')
  })

  it('accepts and persists the Hero interface style', () => {
    const settings = mergeSettings(defaultAppSettings, {
      appearance: { interfaceStyle: 'hero' }
    })

    expect(settings.appearance.interfaceStyle).toBe('hero')
  })

  it('accepts and persists the Smartisan OS interface style', () => {
    const settings = mergeSettings(defaultAppSettings, {
      appearance: { interfaceStyle: 'smartisan' }
    })

    expect(settings.appearance.interfaceStyle).toBe('smartisan')
  })

  it('accepts and persists the MIUI V5 interface style', () => {
    const settings = mergeSettings(defaultAppSettings, {
      appearance: { interfaceStyle: 'miui-v5' }
    })

    expect(settings.appearance.interfaceStyle).toBe('miui-v5')
  })

  it('accepts and persists the Claude interface style', () => {
    const settings = mergeSettings(defaultAppSettings, {
      appearance: { interfaceStyle: 'claude' }
    })

    expect(settings.appearance.interfaceStyle).toBe('claude')
  })

  it('normalizes editor font family names', () => {
    const settings = mergeSettings(defaultAppSettings, {
      editor: { jsonFontName: '  PingFang SC  ', quickNoteFontName: '' }
    })

    expect(settings.editor.jsonFontName).toBe('PingFang SC')
    expect(settings.editor.quickNoteFontName).toBe('ui-monospace')
  })
})

it('migrates and validates window material preferences', () => {
  expect(mergeSettings(defaultAppSettings, { schemaVersion: 12, appearance: {} }).appearance.windowMaterial).toBe('auto')
  for (const windowMaterial of ['auto', 'solid', 'vibrancy', 'liquid-glass'] as const) {
    expect(mergeSettings(defaultAppSettings, { appearance: { windowMaterial } }).appearance.windowMaterial).toBe(windowMaterial)
  }
  expect(mergeSettings(defaultAppSettings, {
    appearance: { windowMaterial: 'invalid' as 'auto' }
  }).appearance.windowMaterial).toBe('auto')
})

it('defaults Escape window dismissal on for existing installs and preserves an explicit opt-out', () => {
  expect(defaultAppSettings.general.escapeHidesWindow).toBe(true)
  expect(mergeSettings(defaultAppSettings, { schemaVersion: 14, general: { language: 'en-US' } }).general.escapeHidesWindow).toBe(true)
  const disabled = mergeSettings(defaultAppSettings, { general: { escapeHidesWindow: false } })
  expect(mergeSettings(defaultAppSettings, disabled).general.escapeHidesWindow).toBe(false)
  expect(mergeSettings(defaultAppSettings, { general: { escapeHidesWindow: 'invalid' as unknown as boolean } }).general.escapeHidesWindow).toBe(true)
})

it('fills new privacy fields for old profiles without resetting unrelated settings', () => {
  const original = mergeSettings(defaultAppSettings, { data: { directory: '/existing' }, general: { language: 'ja-JP' } })
  const patched = mergeSettings(original, { privacy: { privateMode: true, historyLimit: 100 } })
  expect(patched.privacy).toEqual({ privateMode: true, historyLimit: 100 })
  expect(patched.data).toEqual(original.data)
  expect(patched.general.language).toBe('ja-JP')
  expect(mergeSettings(defaultAppSettings, { privacy: { privateMode: 'wrong' as unknown as boolean, historyLimit: 9999 } }).privacy)
    .toEqual({ privateMode: false, historyLimit: 1000 })
  expect(mergeSettings(defaultAppSettings, {}).privacy).toEqual({ privateMode: false, historyLimit: 200 })
})
