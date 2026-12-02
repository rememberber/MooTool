import {
  ArrowLeft,
  Check,
  Code2,
  Command,
  Database,
  FileDown,
  FolderArchive,
  FolderGit2,
  FolderInput,
  Info,
  Network,
  PanelLeft,
  RefreshCw,
  RotateCcw,
  Save,
  Settings2,
  SlidersHorizontal,
  SquareTerminal,
  SunMedium
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import brandLogo from '../../assets/brand/mootool-logo.png'
import { FontSelect } from '../../shared/components/FontSelect'
import { useI18n } from '../../app/i18n'
import { productToolCatalog, toolGroups } from '../../app/toolCatalog'
import { backupApi } from '../../platform/api/backupApi'
import { credentialApi, type ProxyCredentialStatus } from '../../platform/api/credentialApi'
import { diagnosticsApi } from '../../platform/api/diagnosticsApi'
import { runtimeApi } from '../../platform/api/runtimeApi'
import type { CodeRuntimeStatus } from '../../platform/contracts/runtime'
import type {
  AccentColor,
  AppLanguage,
  AppSettings,
  CloseBehavior,
  NavigationStyle,
  InterfaceStyle,
  ThemePreference
} from '../../platform/contracts/settings'
import { normalizeNetworkSettings, sqlDialects } from '../../platform/contracts/settings'
import { translationLanguageCodes, translationLanguageLabel } from '../../platform/contracts/translationLanguages'
import { errorMessage } from '../../shared/errors'
import { useDesktopDialog } from '../../shared/DesktopDialogProvider'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { GlobalShortcutSettings } from './GlobalShortcutSettings'
import { useSettings } from './SettingsProvider'
import { UpdateCard } from './UpdateCard'
import { ProductImportCard } from './ProductImportCard'
import { rebaseSettingsDraft } from './settingsDraft'
import './settingsPage.css'

type SettingsCategory =
  | 'general'
  | 'appearance'
  | 'layout'
  | 'editor'
  | 'network'
  | 'data'
  | 'vault'
  | 'runtime'
  | 'tools'
  | 'shortcuts'
  | 'about'

const settingsCategories = [
  { id: 'general', label: 'settings.general', icon: Settings2 },
  { id: 'appearance', label: 'settings.appearance', icon: SunMedium },
  { id: 'layout', label: 'settings.layout', icon: PanelLeft },
  { id: 'editor', label: 'settings.editor', icon: Code2 },
  { id: 'network', label: 'settings.network', icon: Network },
  { id: 'data', label: 'settings.data', icon: Database },
  { id: 'vault', label: 'settings.vault', icon: FolderGit2 },
  { id: 'runtime', label: 'settings.runtimeOnly', icon: SquareTerminal },
  { id: 'tools', label: 'settings.tools', icon: SlidersHorizontal },
  { id: 'shortcuts', label: 'settings.shortcuts', icon: Command },
  { id: 'about', label: 'settings.about', icon: Info }
] as const

const navigationToolIds = productToolCatalog.map(({ id }) => id)
const navigationToggles = [
  ['showRecent', 'settings.showRecent'],
  ['compactNavigation', 'settings.compactNavigation'],
  ['showSeparators', 'settings.showSeparators'],
  ['hideNavigationTitles', 'settings.hideNavigationTitles']
] as const

function normalizeCategory(requested?: string | null): SettingsCategory {
  return settingsCategories.find((category) => category.id === requested)?.id ?? 'general'
}

export function SettingsSurface({ categoryRequest, onBack }: {
  categoryRequest?: { category?: string }
  onBack?: () => void
}) {
  const { settings, ready, save, reset, error: providerError } = useSettings()
  const { t, toolTitle, groupTitle, locale } = useI18n()
  const dialog = useDesktopDialog()
  const [draft, setDraft] = useState(settings)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [activeCategory, setActiveCategory] = useState(() => normalizeCategory(
    categoryRequest?.category ?? new URLSearchParams(window.location.search).get('category')
  ))
  const category = settingsCategories.find((item) => item.id === activeCategory) ?? settingsCategories[0]
  const [proxyPassword, setProxyPassword] = useState('')
  const [proxyCredential, setProxyCredential] = useState<ProxyCredentialStatus>()
  const [proxySaving, setProxySaving] = useState(false)
  const [gitToken, setGitToken] = useState('')
  const [gitTokenDirty, setGitTokenDirty] = useState(false)
  const [gitCredential, setGitCredential] = useState<ProxyCredentialStatus>()
  const [deeplKey, setDeeplKey] = useState('')
  const [deeplKeyDirty, setDeeplKeyDirty] = useState(false)
  const [deeplCredential, setDeeplCredential] = useState<ProxyCredentialStatus>()
  const [runtimeStatuses, setRuntimeStatuses] = useState<CodeRuntimeStatus[]>([])
  const [runtimeDetecting, setRuntimeDetecting] = useState(false)
  const [aboutVersion, setAboutVersion] = useState('')
  const draftBase = useRef(settings)
  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = draftBase.current
    draftBase.current = settings
    setDraft((current) => rebaseSettingsDraft(previous, current, settings))
  }, [settings])
  useEffect(() => {
    if (categoryRequest) setActiveCategory(normalizeCategory(categoryRequest.category))
  }, [categoryRequest])
  useEffect(() => { scrollRef.current?.scrollTo(0, 0) }, [activeCategory])
  useEffect(() => {
    if (activeCategory !== 'network' || proxyCredential) return
    let active = true
    void credentialApi.getProxyStatus().then((next) => {
      if (active) setProxyCredential(next)
    }).catch(() => {
      if (active) setStatus(t('settings.proxyCredentialError'))
    })
    return () => { active = false }
  }, [activeCategory, proxyCredential, t])
  useEffect(() => {
    void credentialApi.getGitStatus().then(setGitCredential).catch((cause) => {
      setStatus(`${t('settings.gitCredentialError')}: ${errorMessage(cause)}`)
    })
    void credentialApi.getDeepLStatus().then(setDeeplCredential).catch((cause) => {
      setStatus(`${t('settings.deeplCredentialError')}: ${errorMessage(cause)}`)
    })
  }, [t])
  useEffect(() => {
    void runtimeApi.getInfo().then((info) => setAboutVersion(info.version)).catch(() => undefined)
  }, [])
  useEffect(() => {
    if (activeCategory !== 'runtime') return
    setRuntimeDetecting(true)
    void runtimeApi.detectRuntimes()
      .then(setRuntimeStatuses)
      .catch((cause) => setStatus(`${t('settings.runtimeDetectFailed')}: ${errorMessage(cause)}`))
      .finally(() => setRuntimeDetecting(false))
  }, [activeCategory, t])
  const dirty = useMemo(
    () => JSON.stringify({ ...draft, revision: 0 }) !== JSON.stringify({ ...settings, revision: 0 }),
    [draft, settings]
  )
  const unsaved = dirty || gitTokenDirty || deeplKeyDirty
  const hiddenToolIds = new Set(settings.layout.hiddenNavigationToolIds)
  const proxyBusy = busy || proxySaving || !proxyCredential
  const proxyDisabled = !settings.network.proxyEnabled

  async function handleClose(): Promise<void> {
    if (proxySaving) return
    if ((unsaved || proxyPassword.length > 0) && !await dialog.confirm(t('settings.discardChanges'), { dangerous: true })) return
    if (onBack) onBack()
    else window.close()
  }

  async function commit(update: (current: AppSettings) => AppSettings): Promise<void> {
    if (!ready) return
    setStatus('')
    try {
      await save(update)
    } catch (cause) {
      setStatus(`${t('settings.saveError')}: ${errorMessage(cause)}`)
    }
  }

  async function saveProxyPassword(password: string): Promise<void> {
    if (proxyBusy || (password !== '' && proxyDisabled)) return
    setProxySaving(true)
    setStatus('')
    try {
      setProxyCredential(await credentialApi.setProxyPassword(password))
      setProxyPassword('')
      setStatus(t(password ? 'settings.proxyPasswordSaved' : 'settings.proxyPasswordCleared'))
    } catch {
      setStatus(t('settings.proxyCredentialError'))
    } finally {
      setProxySaving(false)
    }
  }

  async function handleSave(): Promise<void> {
    setBusy(true)
    setStatus('')
    try {
      const base = draftBase.current
      if (dirty) await save((current) => rebaseSettingsDraft(base, draft, current))
      if (gitTokenDirty) {
        const credential = await credentialApi.setGitToken(gitToken)
        setGitCredential(credential)
        setGitToken('')
        setGitTokenDirty(false)
      }
      if (deeplKeyDirty) {
        const credential = await credentialApi.setDeepLApiKey(deeplKey)
        setDeeplCredential(credential)
        setDeeplKey('')
        setDeeplKeyDirty(false)
      }
      setStatus(t('settings.saved'))
    } catch (cause) {
      setStatus(`${t('settings.saveError')}: ${errorMessage(cause)}`)
    } finally {
      setBusy(false)
    }
  }

  async function handleReset(): Promise<void> {
    if (proxySaving) return
    setBusy(true)
    setStatus('')
    try {
      const credential = await credentialApi.setProxyPassword('')
      const git = await credentialApi.setGitToken('')
      const deepl = await credentialApi.setDeepLApiKey('')
      const restored = await reset()
      setProxyCredential(credential)
      setGitCredential(git)
      setDeeplCredential(deepl)
      setProxyPassword('')
      setGitToken('')
      setDeeplKey('')
      setGitTokenDirty(false)
      setDeeplKeyDirty(false)
      setDraft(restored)
      setStatus(t('settings.saved'))
    } catch (cause) {
      setStatus(`${t('settings.resetError')}: ${errorMessage(cause)}`)
    } finally {
      setBusy(false)
    }
  }

  async function handleBackupExport(): Promise<void> {
    const directory = await backupApi.chooseExportDirectory(draft.tools.exportDirectory)
    if (!directory) return
    setBusy(true)
    setStatus('')
    try {
      const result = await backupApi.exportTo(directory)
      setStatus(t('settings.backupCreated', { path: result.backupPath }))
    } catch (cause) {
      setStatus(`${t('settings.saveError')}: ${errorMessage(cause)}`)
    } finally {
      setBusy(false)
    }
  }

  async function handleBackupImport(): Promise<void> {
    const directory = await backupApi.chooseImportDirectory()
    if (!directory || !await dialog.confirm(t('settings.backupConfirm'))) return
    setBusy(true)
    setStatus('')
    try {
      const result = await backupApi.importFrom(directory)
      setStatus(t('settings.backupRestored', { path: result.rollbackPath }))
    } catch (cause) {
      setStatus(`${t('settings.resetError')}: ${errorMessage(cause)}`)
    } finally {
      setBusy(false)
    }
  }

  async function handleDiagnosticsExport(): Promise<void> {
    const directory = await diagnosticsApi.chooseExportDirectory(draft.tools.exportDirectory)
    if (!directory) return
    setBusy(true)
    setStatus('')
    try {
      const result = await diagnosticsApi.exportBundle(directory)
      setStatus(t('settings.diagnosticsCreated', { path: result.bundlePath }))
    } catch (cause) {
      setStatus(`${t('settings.diagnosticsError')}: ${errorMessage(cause, 'settings.diagnostics.export')}`)
    } finally {
      setBusy(false)
    }
  }

  async function chooseDataDirectory(): Promise<void> {
    const directory = await diagnosticsApi.chooseExportDirectory(draft.data.directory)
    if (directory) setDraft({ ...draft, data: { directory } })
  }

  async function chooseVaultDirectory(kind: 'quickNote' | 'json'): Promise<void> {
    const current = kind === 'quickNote' ? draft.vault.quickNotePath : draft.vault.jsonPath
    const directory = await diagnosticsApi.chooseExportDirectory(current)
    if (directory) setVaultPath(kind, directory)
  }

  function setVaultPath(kind: 'quickNote' | 'json', value: string): void {
    const quickNotePath = kind === 'quickNote' ? value : draft.vault.quickNotePath
    const jsonPath = kind === 'json' ? value : draft.vault.jsonPath
    setDraft({
      ...draft,
      vault: {
        ...draft.vault,
        quickNotePath,
        jsonPath,
        rootDirectory: jsonPath || null
      }
    })
  }

  async function chooseDefaultExportDirectory(): Promise<void> {
    const directory = await diagnosticsApi.chooseExportDirectory(draft.tools.exportDirectory)
    if (directory) setDraft(updateTools(draft, { exportDirectory: directory }))
  }

  return (
    <section className="settings-page" aria-labelledby="settings-title">
      <header className="settings-page__header">
        <button className="icon-ghost" type="button" aria-label={t('settings.back')} disabled={proxySaving} onClick={() => void handleClose()}>
          <ArrowLeft size={17} />
        </button>
        <h1 id="settings-title">{t('settings.title')}</h1>
      </header>

      <ResizableColumns id="settings-page" className="settings-layout" initialPrimary={220} defaultSizes={[220, 780]} minPrimary={180} minSecondary={420} overlayDivider>
        <nav className="settings-nav" aria-label={t('settings.title')}>
          {settingsCategories.map((item) => {
            const Icon = item.icon
            return (
              <button
                className={activeCategory === item.id ? 'settings-nav__item settings-nav__item--active' : 'settings-nav__item'}
                type="button"
                key={item.id}
                aria-current={activeCategory === item.id ? 'page' : undefined}
                onClick={() => setActiveCategory(item.id)}
              >
                <Icon size={16} />
                {t(item.label)}
              </button>
            )
          })}
        </nav>

        <section className="settings-content">
          <header className="settings-content__header">
            <category.icon size={20} />
            <h2>{t(category.label)}</h2>
          </header>
          <div className="settings-scroll" ref={scrollRef}>
            {!ready && <p role="status">{t('settings.loading')}</p>}
            <div hidden={!ready}>
              <SettingsSection active={activeCategory === 'general'} title={t('settings.group.application')}>
                <SettingRow label={t('settings.language')}>
                  <select
                    value={settings.general.language}
                    onChange={(event) => {
                      const language = event.target.value as AppLanguage
                      commit((current) => updateGeneral(current, { language }))
                    }}
                  >
                    <option value="zh-CN">{t('settings.languageZh')}</option>
                    <option value="en-US">{t('settings.languageEn')}</option>
                    <option value="ja-JP">{t('settings.languageJa')}</option>
                  </select>
                </SettingRow>
                {([
                  ['autoCheckUpdates', 'settings.autoCheckUpdates'],
                  ['autoDownloadUpdates', 'settings.autoDownloadUpdates'],
                  ['startMaximized', 'settings.startMaximized'],
                  ['trayEnabled', 'settings.trayEnabled'],
                  ['escapeHidesWindow', 'settings.escapeHidesWindow']
                ] as const).map(([key, label]) => (
                  <SettingRow key={key} label={t(label)} hint={key === 'escapeHidesWindow' ? t('settings.escapeHidesWindowHint') : undefined}>
                    <Toggle
                      label={t(label)}
                      checked={settings.general[key]}
                      onChange={() => commit((current) => updateGeneral(current, { [key]: !current.general[key] }))}
                    />
                  </SettingRow>
                ))}
                <SettingRow label={t('settings.closeBehavior')}>
                  <Segmented
                    value={settings.general.closeBehavior}
                    options={[
                      ['ask', t('settings.closeAsk')],
                      ['hide', t('settings.closeHide')],
                      ['quit', t('settings.closeQuit')]
                    ]}
                    onChange={(closeBehavior) => commit((current) => updateGeneral(current, { closeBehavior: closeBehavior as CloseBehavior }))}
                  />
                </SettingRow>
              </SettingsSection>

              <SettingsSection active={activeCategory === 'general'}>
                <SettingRow label={t('settings.launchAtLogin')}>
                  <Toggle
                    label={t('settings.launchAtLogin')}
                    checked={settings.general.launchAtLogin}
                    onChange={() => commit((current) => updateGeneral(current, { launchAtLogin: !current.general.launchAtLogin }))}
                  />
                </SettingRow>
              </SettingsSection>

              <SettingsSection active={activeCategory === 'appearance'} title={t('settings.group.theme')}>
                <SettingRow label={t('settings.interfaceStyle')}>
                  <select
                    aria-label={t('settings.interfaceStyle')}
                    value={settings.appearance.interfaceStyle}
                    onChange={(event) => {
                      const interfaceStyle = event.target.value as InterfaceStyle
                      commit((current) => updateAppearance(current, { interfaceStyle }))
                    }}
                  >
                    <option value="modern">{t('settings.interfaceStyle.modern')}</option>
                    <option value="claude">{t('settings.interfaceStyle.claude')}</option>
                    <option value="quiet">{t('settings.interfaceStyle.quiet')}</option>
                    <option value="hero">{t('settings.interfaceStyle.hero')}</option>
                    <option value="smartisan">{t('settings.interfaceStyle.smartisan')}</option>
                    <option value="miui-v5">{t('settings.interfaceStyle.miuiV5')}</option>
                  </select>
                </SettingRow>
                <SettingRow label={t('settings.theme')}>
                  <Segmented
                    value={settings.appearance.theme}
                    options={[
                      ['system', t('settings.themeSystem')],
                      ['light', t('settings.themeLight')],
                      ['dark', t('settings.themeDark')]
                    ]}
                    onChange={(theme) => commit((current) => updateAppearance(current, { theme: theme as ThemePreference }))}
                  />
                </SettingRow>
                <SettingRow label={t('settings.accent')}>
                  <div className="accent-options">
                    {(['blue', 'yellow', 'coral', 'green', 'red', 'purple', 'indigo', 'teal', 'orange'] as AccentColor[]).map((accent) => (
                      <button
                        key={accent}
                        className={`accent-swatch accent-swatch--${accent}`}
                        type="button"
                        aria-label={accent}
                        aria-pressed={settings.appearance.accentColor === accent}
                        onClick={() => commit((current) => updateAppearance(current, { accentColor: accent }))}
                      >
                        {settings.appearance.accentColor === accent && <Check />}
                      </button>
                    ))}
                  </div>
                </SettingRow>
                <SettingRow label={t('settings.interfaceFont')}>
                  <FontSelect ariaLabel={t('settings.interfaceFont')} value={settings.appearance.fontFamily} labels={{ 'system-ui': t('settings.interfaceFontSystem'), 'ui-monospace': t('settings.interfaceFontMono') }} onChange={(fontFamily) => commit((current) => updateAppearance(current, { fontFamily }))} />
                </SettingRow>
                <RangeSetting
                  label={t('settings.interfaceFontSize')}
                  value={settings.appearance.fontSize}
                  min={12}
                  max={18}
                  onChange={(fontSize) => commit((current) => updateAppearance(current, { fontSize }))}
                />
                <SettingRow label={t('settings.unifiedBackground')}>
                  <Toggle
                    checked={settings.appearance.unifiedBackground}
                    label={t('settings.unifiedBackground')}
                    onChange={() => commit((current) => updateAppearance(current, { unifiedBackground: !current.appearance.unifiedBackground }))}
                  />
                </SettingRow>
              </SettingsSection>

              <SettingsSection active={activeCategory === 'layout'} title={t('settings.group.navigation')}>
                <SettingRow label={t('settings.navigationStyle')}>
                  <Segmented
                    value={settings.layout.navigationStyle}
                    options={[
                      ['classic', t('settings.navigationClassic')],
                      ['card', t('settings.navigationCard')],
                      ['grouped', t('settings.navigationGrouped')]
                    ]}
                    onChange={(navigationStyle) => commit((current) => updateLayout(current, { navigationStyle: navigationStyle as NavigationStyle }))}
                  />
                </SettingRow>
                {navigationToggles.map(([key, label]) => (
                  <SettingRow key={key} label={t(label)}>
                    <Toggle
                      label={t(label)}
                      checked={settings.layout[key]}
                      onChange={() => commit((current) => updateLayout(current, { [key]: !current.layout[key] }))}
                    />
                  </SettingRow>
                ))}
              </SettingsSection>

              <SettingsSection active={activeCategory === 'layout'} title={t('settings.visibleTools')}>
                <div className="settings-visibility">
                  <div className="settings-visibility__intro">
                    <p>{t('settings.visibleToolsHint')}</p>
                    <div className="settings-visibility__actions">
                      <button
                        className="settings-visibility__action"
                        type="button"
                        disabled={hiddenToolIds.size === 0}
                        onClick={() => commit((current) => updateLayout(current, { hiddenNavigationToolIds: [] }))}
                      >
                        {t('settings.showAllTools')}
                      </button>
                      <button
                        className="settings-visibility__action"
                        type="button"
                        disabled={hiddenToolIds.size === navigationToolIds.length}
                        onClick={() => commit((current) => updateLayout(current, { hiddenNavigationToolIds: navigationToolIds }))}
                      >
                        {t('settings.hideAllTools')}
                      </button>
                    </div>
                  </div>
                  <div className="settings-visibility__groups">
                    {toolGroups.map((group) => (
                      <section key={group}>
                        <h4>{groupTitle(group)}</h4>
                        {productToolCatalog.filter((tool) => tool.group === group).map((tool) => {
                          const Icon = tool.icon
                          return (
                            <label key={tool.id}>
                              <input
                                type="checkbox"
                                checked={!hiddenToolIds.has(tool.id)}
                                onChange={(event) => {
                                  const visible = event.target.checked
                                  void commit((current) => {
                                    const hidden = new Set(current.layout.hiddenNavigationToolIds)
                                    const hiddenNavigationToolIds = navigationToolIds.filter((id) => id === tool.id ? !visible : hidden.has(id))
                                    return updateLayout(current, { hiddenNavigationToolIds })
                                  })
                                }}
                              />
                              <Icon size={15} aria-hidden="true" />
                              <span>{toolTitle(tool)}</span>
                            </label>
                          )
                        })}
                      </section>
                    ))}
                  </div>
                </div>
              </SettingsSection>

              <SettingsSection active={activeCategory === 'editor'} title={t('settings.group.editor')}>
                <SettingRow label={t('settings.sqlDialect')}>
                  <select value={settings.editor.sqlDialect} onChange={(event) => {
                    const sqlDialect = event.target.value
                    void commit((current) => updateEditor(current, { sqlDialect }))
                  }}>
                    {sqlDialects.map((dialect) => <option key={dialect} value={dialect}>{dialect}</option>)}
                  </select>
                </SettingRow>
                <RangeSetting
                  label={t('settings.jsonFontSize')}
                  value={settings.editor.jsonFontSize}
                  min={11}
                  max={24}
                  onChange={(jsonFontSize) => commit((current) => updateEditor(current, { jsonFontSize }))}
                />
                <RangeSetting
                  label={t('settings.quickNoteFontSize')}
                  value={settings.editor.quickNoteFontSize}
                  min={11}
                  max={24}
                  onChange={(quickNoteFontSize) => commit((current) => updateEditor(current, { quickNoteFontSize }))}
                />
                <SettingRow label={t('settings.softWrap')}>
                  <Toggle
                    label={t('settings.softWrap')}
                    checked={settings.editor.softWrap}
                    onChange={() => commit((current) => updateEditor(current, { softWrap: !current.editor.softWrap }))}
                  />
                </SettingRow>
              </SettingsSection>

              <SettingsSection active={activeCategory === 'editor'} title={t('settings.group.editorFonts')}>
                <SettingRow label={t('settings.jsonFontFamily')}>
                  <FontSelect
                    ariaLabel={t('settings.jsonFontFamily')}
                    value={settings.editor.jsonFontName}
                    labels={{ 'ui-monospace': t('settings.interfaceFontMono') }}
                    onChange={(jsonFontName) => commit((current) => updateEditor(current, { jsonFontName }))}
                  />
                </SettingRow>
                <SettingRow label={t('settings.quickNoteFontFamily')}>
                  <FontSelect
                    ariaLabel={t('settings.quickNoteFontFamily')}
                    value={settings.editor.quickNoteFontName}
                    labels={{ 'ui-monospace': t('settings.interfaceFontMono') }}
                    onChange={(quickNoteFontName) => commit((current) => updateEditor(current, { quickNoteFontName }))}
                  />
                </SettingRow>
              </SettingsSection>

              <SettingsSection active={activeCategory === 'network'} title={t('settings.group.proxy')}>
                <SettingRow label={t('settings.proxyEnabled')}>
                  <Toggle
                    label={t('settings.proxyEnabled')}
                    checked={settings.network.proxyEnabled}
                    onChange={() => commit((current) => updateNetwork(current, { proxyEnabled: !current.network.proxyEnabled }))}
                  />
                </SettingRow>
                {([
                  ['proxyHost', 'settings.proxyHost'],
                  ['proxyPort', 'settings.proxyPort'],
                  ['proxyUsername', 'settings.proxyUsername']
                ] as const).map(([key, label]) => (
                  <SettingsTextField
                    key={key}
                    label={t(label)}
                    value={settings.network[key]}
                    disabled={proxyDisabled}
                    inputMode={key === 'proxyPort' ? 'numeric' : undefined}
                    maxLength={key === 'proxyPort' ? 16 : 255}
                    onCommit={(value) => commit((current) => updateNetwork(current, { [key]: value }))}
                  />
                ))}
                <SettingRow label={t('settings.proxyPassword')}>
                  <div className="settings-proxy-secret">
                    <input
                      type="password"
                      value={proxyPassword}
                      aria-label={t('settings.proxyPassword')}
                      autoComplete="new-password"
                      disabled={proxyDisabled || proxyBusy}
                      placeholder={proxyCredential?.stored ? t('settings.proxyPasswordStored') : ''}
                      onChange={(event) => setProxyPassword(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && proxyPassword) void saveProxyPassword(proxyPassword)
                      }}
                    />
                    <button
                      className="secondary-button"
                      type="button"
                      disabled={proxyDisabled || proxyBusy || !proxyPassword}
                      onClick={() => void saveProxyPassword(proxyPassword)}
                    >
                      {t('settings.proxyPasswordSave')}
                    </button>
                    {proxyCredential?.stored && (
                      <button
                        className="secondary-button settings-proxy-secret__clear"
                        type="button"
                        disabled={proxyBusy}
                        onClick={() => void saveProxyPassword('')}
                      >
                        {t('settings.proxyPasswordClear')}
                      </button>
                    )}
                  </div>
                </SettingRow>
              </SettingsSection>

              <SettingsSection active={activeCategory === 'network'} title={t('settings.group.timeouts')}>
                {([
                  ['requestTimeoutMs', 'settings.requestTimeout'],
                  ['translationTimeoutMs', 'settings.translationTimeout']
                ] as const).map(([key, label]) => (
                  <SettingRow key={key} label={t(label)}>
                    <input
                      className="settings-network-timeout"
                      type="number"
                      min={1_000}
                      max={120_000}
                      value={settings.network[key]}
                      aria-label={t(label)}
                      onChange={(event) => {
                        const value = Number(event.target.value)
                        void commit((current) => updateNetwork(current, { [key]: value }))
                      }}
                    />
                  </SettingRow>
                ))}
              </SettingsSection>

        <SettingsSection active={activeCategory === 'runtime'}>
          <div className="settings-runtime-toolbar">
            <button className="secondary-button" type="button" disabled={runtimeDetecting} onClick={() => void runtimeApi.detectRuntimes().then(setRuntimeStatuses).catch((cause) => setStatus(`${t('settings.runtimeDetectFailed')}: ${errorMessage(cause)}`))}>
              <RefreshCw className={runtimeDetecting ? 'spin' : undefined} />{runtimeDetecting ? t('settings.runtimeDetecting') : t('settings.runtimeDetect')}
            </button>
          </div>
          <SettingRow label={t('settings.runtimeAutoDetect')}><input type="checkbox" checked={draft.runtime.autoDetect} onChange={(event) => setDraft(updateRuntime(draft, { autoDetect: event.target.checked }))} /></SettingRow>
          {(['javaPath', 'groovyPath', 'pythonPath', 'nodePath'] as const).map((key) => {
            const runtimeId = key.replace('Path', '') as CodeRuntimeStatus['id']
            const status = runtimeStatuses.find((item) => item.id === runtimeId)
            return (
              <SettingRow key={key} label={t(`settings.${key}`)}>
                <div className="settings-runtime-path">
                  <input value={draft.runtime[key]} placeholder={status?.command || t('settings.runtimePathPlaceholder')} onChange={(event) => setDraft(updateRuntime(draft, { [key]: event.target.value }))} />
                  {status && <small className={status.available ? 'runtime-status runtime-status--ok' : 'runtime-status'}>{status.available ? status.version || status.command : t('settings.runtimeNotFound')}</small>}
                </div>
              </SettingRow>
            )
          })}
        </SettingsSection>

        <SettingsSection active={activeCategory === 'tools'}>
          <SettingRow label={t('settings.qrCodeSize')}><input type="number" min="120" max="2000" value={draft.tools.qrCodeSize} onChange={(event) => setDraft(updateTools(draft, { qrCodeSize: event.target.valueAsNumber }))} /></SettingRow>
          <SettingRow label={t('settings.qrErrorCorrection')}><select value={draft.tools.qrErrorCorrection} onChange={(event) => setDraft(updateTools(draft, { qrErrorCorrection: event.target.value as AppSettings['tools']['qrErrorCorrection'] }))}>{(['L', 'M', 'Q', 'H'] as const).map((level) => <option key={level}>{level}</option>)}</select></SettingRow>
          <SettingRow label={t('settings.randomStringLength')}><input type="number" min="1" max="4096" value={draft.tools.randomStringLength} onChange={(event) => setDraft(updateTools(draft, { randomStringLength: event.target.valueAsNumber }))} /></SettingRow>
          <SettingRow label={t('settings.translationProvider')}><select value={draft.tools.translationProvider} onChange={(event) => setDraft(updateTools(draft, { translationProvider: event.target.value as AppSettings['tools']['translationProvider'] }))}><option value="google">Google</option><option value="bing">Bing</option><option value="deepl">DeepL</option></select></SettingRow>
          <SettingRow label={t('settings.deeplApiKey')}>
            <div className="settings-secret-field">
              <input
                type="password"
                value={deeplKey}
                autoComplete="new-password"
                placeholder={deeplCredential?.stored && !deeplKeyDirty ? t('settings.deeplApiKeyStored') : t('settings.deeplApiKeyEmpty')}
                onChange={(event) => { setDeeplKey(event.target.value); setDeeplKeyDirty(true) }}
              />
              {(deeplCredential?.stored || deeplKeyDirty) && <button className="secondary-button" type="button" onClick={() => { setDeeplKey(''); setDeeplKeyDirty(true) }}>{t('settings.deeplApiKeyClear')}</button>}
            </div>
          </SettingRow>
          <div className="settings-security-note"><strong>{t('settings.proxyPasswordSecurity')}</strong><span>{t('settings.deeplApiKeySecurityBody', { store: deeplCredential?.secureStore ?? t('settings.proxyPasswordStore') })}</span></div>
          <SettingRow label={t('settings.translationSourceLang')}>
            <select value={draft.tools.translationSourceLang} onChange={(event) => setDraft(updateTools(draft, { translationSourceLang: event.target.value }))}>
              {translationLanguageCodes.map((code) => <option key={code} value={code}>{translationLanguageLabel(code, locale)}</option>)}
            </select>
          </SettingRow>
          <SettingRow label={t('settings.translationTargetLang')}>
            <select value={draft.tools.translationTargetLang} onChange={(event) => setDraft(updateTools(draft, { translationTargetLang: event.target.value }))}>
              {translationLanguageCodes.filter((code) => code !== 'auto').map((code) => <option key={code} value={code}>{translationLanguageLabel(code, locale)}</option>)}
            </select>
          </SettingRow>
          <div className="settings-complex-row"><span>{t('settings.exportDirectory')}</span><div className="settings-directory-field"><code>{draft.tools.exportDirectory || t('settings.exportDirectoryDefault')}</code><button className="secondary-button" type="button" onClick={() => void chooseDefaultExportDirectory()}><FolderInput />{t('settings.chooseDirectory')}</button>{draft.tools.exportDirectory && <button className="secondary-button" type="button" onClick={() => setDraft(updateTools(draft, { exportDirectory: '' }))}>{t('settings.clearDirectory')}</button>}</div></div>
        </SettingsSection>

        <SettingsSection active={activeCategory === 'vault'}>
          <div className="settings-complex-row"><span>{t('settings.quickNoteVault')}</span><div className="settings-directory-field"><code>{draft.vault.quickNotePath || t('settings.quickNoteVaultDefault')}</code><button className="secondary-button" type="button" onClick={() => void chooseVaultDirectory('quickNote')}><FolderInput />{t('settings.chooseDirectory')}</button>{draft.vault.quickNotePath && <button className="secondary-button" type="button" onClick={() => setVaultPath('quickNote', '')}>{t('settings.clearDirectory')}</button>}</div></div>
          <div className="settings-complex-row"><span>{t('settings.jsonVault')}</span><div className="settings-directory-field"><code>{draft.vault.jsonPath || (draft.data.directory ? `${draft.data.directory}/json-vault` : t('settings.jsonVaultDisconnected'))}</code><button className="secondary-button" type="button" onClick={() => void chooseVaultDirectory('json')}><FolderInput />{t('settings.chooseDirectory')}</button>{draft.vault.jsonPath && <button className="secondary-button" type="button" onClick={() => setVaultPath('json', '')}>{t('settings.clearDirectory')}</button>}</div></div>
          <SettingRow label={t('settings.gitRemote')}><input value={draft.vault.gitRemote} placeholder="https://example.com/notes.git" onChange={(event) => setDraft({ ...draft, vault: { ...draft.vault, gitRemote: event.target.value } })} /></SettingRow>
          <SettingRow label={t('settings.gitUsername')}><input value={draft.vault.gitUsername} onChange={(event) => setDraft({ ...draft, vault: { ...draft.vault, gitUsername: event.target.value } })} /></SettingRow>
          <SettingRow label={t('settings.vaultAutoCommit')}>
            <input type="checkbox" checked={draft.vault.autoCommit} onChange={(event) => setDraft({ ...draft, vault: { ...draft.vault, autoCommit: event.target.checked } })} />
          </SettingRow>
          <SettingRow label={t('settings.autoCommitIdleSeconds')}><input type="number" min="5" max="3600" value={draft.vault.autoCommitIdleSeconds} onChange={(event) => setDraft({ ...draft, vault: { ...draft.vault, autoCommitIdleSeconds: event.target.valueAsNumber } })} /></SettingRow>
          <SettingRow label={t('settings.autoCommitInactiveSeconds')}><input type="number" min="5" max="3600" value={draft.vault.autoCommitInactiveSeconds} onChange={(event) => setDraft({ ...draft, vault: { ...draft.vault, autoCommitInactiveSeconds: event.target.valueAsNumber } })} /></SettingRow>
          <SettingRow label={t('settings.autoPullMinutes')}><input type="number" min="0" max="1440" value={draft.vault.autoPullMinutes} onChange={(event) => setDraft({ ...draft, vault: { ...draft.vault, autoPullMinutes: event.target.valueAsNumber } })} /></SettingRow>
          <SettingRow label={t('settings.hideGitignoredFiles')}>
            <input type="checkbox" checked={draft.vault.hideGitignoredFiles} onChange={(event) => setDraft({ ...draft, vault: { ...draft.vault, hideGitignoredFiles: event.target.checked } })} />
          </SettingRow>
          <SettingRow label={t('settings.gitToken')}>
            <div className="settings-secret-field">
              <input
                type="password"
                value={gitToken}
                autoComplete="new-password"
                placeholder={gitCredential?.stored && !gitTokenDirty ? t('settings.gitTokenStored') : t('settings.gitTokenEmpty')}
                onChange={(event) => { setGitToken(event.target.value); setGitTokenDirty(true) }}
              />
              {(gitCredential?.stored || gitTokenDirty) && <button className="secondary-button" type="button" onClick={() => { setGitToken(''); setGitTokenDirty(true) }}>{t('settings.gitTokenClear')}</button>}
            </div>
          </SettingRow>
          <div className="settings-security-note"><strong>{t('settings.proxyPasswordSecurity')}</strong><span>{t('settings.gitTokenSecurityBody', { store: gitCredential?.secureStore ?? t('settings.proxyPasswordStore') })}</span></div>
        </SettingsSection>

        <SettingsSection active={activeCategory === 'shortcuts'}>
          <h3 className="settings-subsection">{t('settings.group.shortcuts')}</h3>
          <SettingRow label={t('settings.shortcut.search')}><kbd>{formatShortcut(settings.shortcuts.search)}</kbd></SettingRow>
          <SettingRow label={t('settings.shortcut.settings')}><kbd>{formatShortcut(settings.shortcuts.settings)}</kbd></SettingRow>
          <h3 className="settings-subsection">{t('settings.globalShortcut.title')}</h3>
          <GlobalShortcutSettings />
        </SettingsSection>

        <SettingsSection active={activeCategory === 'data'}>
          <div className="settings-complex-row"><span>{t('settings.dataDirectory')}</span><div className="settings-directory-field"><code>{draft.data.directory || t('settings.dataDirectoryDefault')}</code><button className="secondary-button" type="button" onClick={() => void chooseDataDirectory()}><FolderInput />{t('settings.chooseDirectory')}</button>{draft.data.directory && <button className="secondary-button" type="button" onClick={() => setDraft({ ...draft, data: { directory: '' } })}>{t('settings.clearDirectory')}</button>}</div></div>
          <div className="settings-complex-row"><span>{t('settings.imageLibrary')}</span><div className="settings-directory-field"><code>{draft.data.directory ? `${draft.data.directory}/images` : t('settings.imageLibraryDefault')}</code></div></div>
          <div className="settings-storage-note">
            <strong>{t('settings.storageTitle')}</strong>
            <span>{t('settings.storageBody')}</span>
          </div>
          <div className="settings-backup-card">
            <div><strong>{t('settings.backupTitle')}</strong><span>{t('settings.backupBody')}</span></div>
            <div>
              <button className="secondary-button" type="button" disabled={busy} onClick={() => void handleBackupExport()}><FolderArchive />{t('settings.backupExport')}</button>
              <button className="secondary-button" type="button" disabled={busy} onClick={() => void handleBackupImport()}><FolderInput />{t('settings.backupImport')}</button>
            </div>
          </div>
          <ProductImportCard disabled={busy} />
          <div className="settings-backup-card">
            <div><strong>{t('settings.diagnosticsTitle')}</strong><span>{t('settings.diagnosticsBody')}</span></div>
            <div>
              <button className="secondary-button" type="button" disabled={busy} onClick={() => void handleDiagnosticsExport()}><FileDown />{t('settings.diagnosticsExport')}</button>
            </div>
          </div>
        </SettingsSection>

        <SettingsSection active={activeCategory === 'about'}>
          <div className="settings-about-card">
            <img className="brand-symbol" src={brandLogo} alt="" aria-hidden="true" draggable={false} />
            <div>
              <strong>MooTool Next Tauri</strong>
              <span>{t('settings.aboutVersion', { version: aboutVersion || '…' })}</span>
              <small>MIT License</small>
            </div>
          </div>
          <UpdateCard disabled={busy} />
        </SettingsSection>
            </div>
          </div>
          {Boolean(unsaved || status || providerError || activeCategory === 'data') && (
            <footer className="settings-footer">
              <div className="settings-status" role={providerError ? 'alert' : 'status'}>
                {status || providerError}
              </div>
              {activeCategory === 'data' && (
                <button className="secondary-button" type="button" disabled={busy || proxySaving} onClick={() => void handleReset()}>
                  <RotateCcw /> {t('settings.reset')}
                </button>
              )}
              {unsaved && (
                <button className="primary-button" type="button" disabled={busy} onClick={() => void handleSave()}>
                  <Save /> {t('settings.save')}
                </button>
              )}
            </footer>
          )}
        </section>
      </ResizableColumns>
    </section>
  )
}

function SettingsSection({ active, title, children }: {
  active: boolean
  title?: string
  children: React.ReactNode
}) {
  return (
    <section className="settings-group" hidden={!active}>
      {title && <header><h3>{title}</h3></header>}
      <div className="settings-group__rows">{children}</div>
    </section>
  )
}

function Toggle({ checked, label, onChange }: { checked: boolean; label: string; onChange: () => void }) {
  return (
    <button className="settings-toggle" type="button" role="switch" aria-checked={checked} aria-label={label} onClick={onChange}>
      <span />
    </button>
  )
}

function formatShortcut(value: string): string {
  const command = navigator.platform.toLowerCase().includes('mac') ? '⌘' : 'Ctrl'
  return value.replace('CommandOrControl', command)
}

function SettingRow({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="settings-row setting-row">
      <span>{label}{hint && <small className="settings-row__hint">{hint}</small>}</span>
      {children}
    </label>
  )
}

function SettingsTextField({ label, value, disabled, inputMode, maxLength, onCommit }: {
  label: string
  value: string
  disabled: boolean
  inputMode?: 'numeric'
  maxLength: number
  onCommit: (value: string) => void
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])

  return (
    <SettingRow label={label}>
      <input
        className="settings-network-text"
        type="text"
        value={draft}
        aria-label={label}
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        inputMode={inputMode}
        maxLength={maxLength}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          const next = draft.trim()
          setDraft(next)
          if (next !== value) onCommit(next)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
    </SettingRow>
  )
}

function RangeSetting({ label, value, min, max, onChange }: {
  label: string
  value: number
  min: number
  max: number
  onChange: (value: number) => Promise<void>
}) {
  const [pendingValue, setPendingValue] = useState<number | null>(null)
  const write = useRef(0)
  const displayValue = pendingValue ?? value

  return (
    <SettingRow label={label}>
      <span className="settings-range">
        <input
          type="range"
          min={Math.min(min, value)}
          max={max}
          value={displayValue}
          aria-label={label}
          onChange={(event) => {
            const next = event.target.valueAsNumber
            const request = ++write.current
            setPendingValue(next)
            void onChange(next).finally(() => {
              if (write.current === request) setPendingValue(null)
            })
          }}
        />
        <output>{displayValue}</output>
      </span>
    </SettingRow>
  )
}

function Segmented({ value, options, onChange }: {
  value: string
  options: [string, string][]
  onChange(value: string): void
}) {
  return (
    <div className="settings-segmented">
      {options.map(([option, label]) => (
        <button
          key={option}
          className={value === option ? 'settings-segmented--active' : ''}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

function updateGeneral(settings: AppSettings, patch: Partial<AppSettings['general']>): AppSettings {
  return { ...settings, general: { ...settings.general, ...patch } }
}

function updateAppearance(settings: AppSettings, patch: Partial<AppSettings['appearance']>): AppSettings {
  return { ...settings, appearance: { ...settings.appearance, ...patch } }
}

function updateLayout(settings: AppSettings, patch: Partial<AppSettings['layout']>): AppSettings {
  return { ...settings, layout: { ...settings.layout, ...patch } }
}

function updateEditor(settings: AppSettings, patch: Partial<AppSettings['editor']>): AppSettings {
  return { ...settings, editor: { ...settings.editor, ...patch } }
}

function updateNetwork(settings: AppSettings, patch: Partial<AppSettings['network']>): AppSettings {
  return { ...settings, network: normalizeNetworkSettings({ ...settings.network, ...patch }) }
}

function updateRuntime(settings: AppSettings, patch: Partial<AppSettings['runtime']>): AppSettings {
  return { ...settings, runtime: { ...settings.runtime, ...patch } }
}

function updateTools(settings: AppSettings, patch: Partial<AppSettings['tools']>): AppSettings {
  return { ...settings, tools: { ...settings.tools, ...patch } }
}
