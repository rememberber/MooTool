import { workspaceLocalData } from '../../platform/api/localDataApi'
import { workspaceHistoryApi } from '../../platform/api/historyApi'
import {
  ArrowLeft,
  Code2,
  Command,
  Database,
  Download,
  FileDown,
  FolderGit2,
  FolderInput,
  FolderOpen,
  Info,
  Network,
  PanelLeft,
  Plug,
  RefreshCw,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  SquareTerminal,
  SunMedium
} from 'lucide-react'
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { hasTransientUi, shouldDismissWindowOnEscape } from '../../app/escapeHidesWindow'
import { FontSelect } from '../../shared/components/FontSelect'
import { AiIntegrationSettings } from './AiIntegrationSettings'
import { useI18n } from '../../app/i18n'
import { productToolCatalog, toolGroups } from '../../app/toolCatalog'
import { backupApi } from '../../platform/api/backupApi'
import { credentialApi, type ProxyCredentialStatus } from '../../platform/api/credentialApi'
import { diagnosticsApi } from '../../platform/api/diagnosticsApi'
import { runtimeApi } from '../../platform/api/runtimeApi'
import type { BackupInfo, BackupKind, BackupLocation } from '../../platform/contracts/backup'
import type { CodeRuntimeStatus } from '../../platform/contracts/runtime'
import type {
  AppLanguage,
  AppSettings,
  CloseBehavior,
  NavigationStyle,
  InterfaceStyle,
  WindowMaterial,
  ThemePreference
} from '../../platform/contracts/settings'
import { displayShortcut, shortcutPlatform } from '../../platform/contracts/shortcuts'
import { accentColors, boundedInteger, normalizeNetworkSettings, sqlDialects } from '../../platform/contracts/settings'
import { supportedTranslationDefaults, supportsTranslationLanguage, translationLanguageCodes, translationLanguageLabel } from '../../platform/contracts/translationLanguages'
import { errorMessage } from '../../shared/errors'
import { DesktopDialogProvider, useDesktopDialog } from '../../shared/DesktopDialogProvider'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { accentPresets } from './appearance'
import { SettingRow, Toggle } from './SettingsControls'
import { GlobalShortcutSettings } from './GlobalShortcutSettings'
import { useSettings } from './SettingsProvider'
import { AboutSettings } from './AboutSettings'
import { ProductImportCard } from './ProductImportCard'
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
  | 'ai'
  | 'tools'
  | 'shortcuts'
  | 'about'

type VaultPathSetting = 'quickNotePath' | 'jsonPath'
type SettingsCredential = 'proxy' | 'git' | 'deepl'

const settingsCategories = [
  { id: 'general', label: 'settings.general', icon: Settings2 },
  { id: 'appearance', label: 'settings.appearance', icon: SunMedium },
  { id: 'layout', label: 'settings.layout', icon: PanelLeft },
  { id: 'editor', label: 'settings.editor', icon: Code2 },
  { id: 'network', label: 'settings.network', icon: Network },
  { id: 'data', label: 'settings.data', icon: Database },
  { id: 'vault', label: 'settings.vault', icon: FolderGit2 },
  { id: 'runtime', label: 'settings.runtimeOnly', icon: SquareTerminal },
  { id: 'ai', label: 'settings.category.ai', icon: Plug },
  { id: 'tools', label: 'settings.tools', icon: SlidersHorizontal },
  { id: 'shortcuts', label: 'settings.shortcuts', icon: Command },
  { id: 'about', label: 'settings.about', icon: Info }
] as const

const navigationToolIds = productToolCatalog.map(({ id }) => id)
const runtimePaths = [
  { id: 'java', key: 'javaPath', label: 'Java' },
  { id: 'groovy', key: 'groovyPath', label: 'Groovy' },
  { id: 'python', key: 'pythonPath', label: 'Python' },
  { id: 'node', key: 'nodePath', label: 'Node.js' }
] as const
const navigationToggles = [
  ['showRecent', 'settings.showRecent'],
  ['compactNavigation', 'settings.compactNavigation'],
  ['showSeparators', 'settings.showSeparators'],
  ['hideNavigationTitles', 'settings.hideNavigationTitles']
] as const

function normalizeCategory(requested?: string | null): SettingsCategory {
  return settingsCategories.find((category) => category.id === requested)?.id ?? 'general'
}

export function SettingsSurface({ active = true, categoryRequest, onBack }: {
  active?: boolean
  categoryRequest?: { category?: string; focusImport?: boolean }
  onBack?: () => void
}) {
  const { settings, workspace, materialStatus, ready, save, reset, error: providerError } = useSettings()
  const { t, toolTitle, groupTitle, locale } = useI18n()
  const dialog = useDesktopDialog()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [activeCategory, setActiveCategory] = useState(() => normalizeCategory(
    categoryRequest?.category ?? new URLSearchParams(window.location.search).get('category')
  ))
  const category = settingsCategories.find((item) => item.id === activeCategory) ?? settingsCategories[0]
  const [proxyPassword, setProxyPassword] = useState('')
  const [proxyCredential, setProxyCredential] = useState<ProxyCredentialStatus>()
  const [gitToken, setGitToken] = useState('')
  const [gitCredential, setGitCredential] = useState<ProxyCredentialStatus>()
  const [credentialSaving, setCredentialSaving] = useState<SettingsCredential | null>(null)
  const [deeplKey, setDeeplKey] = useState('')
  const [deeplCredential, setDeeplCredential] = useState<ProxyCredentialStatus>()
  const [runtimeStatuses, setRuntimeStatuses] = useState<CodeRuntimeStatus[]>([])
  const [runtimeDetecting, setRuntimeDetecting] = useState(false)
  const runtimeDetection = useRef(0)
  const { javaPath, groovyPath, pythonPath, nodePath } = settings.runtime
  const [backupInfo, setBackupInfo] = useState<BackupInfo>()
  const scrollRef = useRef<HTMLDivElement>(null)
  const javaImportDirectory = useRef<HTMLInputElement>(null)
  const handledImportFocus = useRef<typeof categoryRequest>(undefined)
  const backButton = useRef<HTMLButtonElement>(null)
  const isWorkspace = Boolean(onBack)
  const focusImport = categoryRequest?.focusImport === true
  const closeSettings = useEffectEvent(() => { void handleClose() })
  useEffect(() => {
    if (!active || !isWorkspace) return
    if (!focusImport) backButton.current?.focus({ preventScroll: true })
    const handleEscape = (event: KeyboardEvent) => {
      if (!shouldDismissWindowOnEscape(event, hasTransientUi())) return
      event.preventDefault()
      closeSettings()
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [active, focusImport, isWorkspace])
  useEffect(() => {
    if (categoryRequest) setActiveCategory(normalizeCategory(categoryRequest.category))
  }, [categoryRequest])
  useEffect(() => { scrollRef.current?.scrollTo(0, 0) }, [activeCategory])
  useEffect(() => {
    if (!active || !ready || activeCategory !== 'data' || !focusImport
      || handledImportFocus.current === categoryRequest || !javaImportDirectory.current) return
    handledImportFocus.current = categoryRequest
    javaImportDirectory.current.focus()
  }, [active, activeCategory, categoryRequest, focusImport, ready])
  useEffect(() => {
    const credentials = {
      network: { status: proxyCredential, load: credentialApi.getProxyStatus, set: setProxyCredential, error: 'settings.proxyCredentialError' },
      vault: { status: gitCredential, load: credentialApi.getGitStatus, set: setGitCredential, error: 'settings.gitCredentialError' },
      tools: { status: deeplCredential, load: credentialApi.getDeepLStatus, set: setDeeplCredential, error: 'settings.deeplCredentialError' }
    } as const
    if (activeCategory !== 'network' && activeCategory !== 'vault' && activeCategory !== 'tools') return
    const credential = credentials[activeCategory]
    if (credential.status) return
    let active = true
    void credential.load().then((next) => {
      if (active) credential.set(next)
    }).catch(() => {
      if (active) setStatus(t(credential.error))
    })
    return () => { active = false }
  }, [activeCategory, deeplCredential, gitCredential, proxyCredential, t])
  const detectRuntimes = useCallback(async () => {
    const request = ++runtimeDetection.current
    setRuntimeDetecting(true)
    try {
      const results = await runtimeApi.detectRuntimes()
      if (request === runtimeDetection.current) setRuntimeStatuses(results)
    } catch (cause) {
      if (request === runtimeDetection.current) setStatus(`${t('settings.runtimeDetectFailed')}: ${errorMessage(cause)}`)
    } finally {
      if (request === runtimeDetection.current) setRuntimeDetecting(false)
    }
  }, [t])
  useEffect(() => {
    if (!ready || activeCategory !== 'runtime') return
    void detectRuntimes()
    return () => { runtimeDetection.current += 1 }
  }, [activeCategory, detectRuntimes, ready, javaPath, groovyPath, pythonPath, nodePath])
  useEffect(() => {
    if (!ready || activeCategory !== 'data') return
    let active = true
    void backupApi.getInfo().then((next) => {
      if (active) setBackupInfo(next)
    }).catch((cause) => {
      if (active) setStatus(errorMessage(cause))
    })
    return () => { active = false }
  }, [activeCategory, ready, settings.data.directory])
  const hiddenToolIds = new Set(settings.layout.hiddenNavigationToolIds)
  const proxyDisabled = !settings.network.proxyEnabled
  const { translationProvider } = settings.tools
  const translationDefaults = supportedTranslationDefaults(settings.tools)

  async function handleClose(): Promise<void> {
    if (credentialSaving) return
    if ((proxyPassword || gitToken || deeplKey) && !await dialog.confirm(t('settings.discardChanges'), { dangerous: true })) return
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

  function commitTools(patch: Partial<AppSettings['tools']>): void {
    void commit((current) => {
      const tools = { ...current.tools, ...patch }
      return { ...current, tools: { ...tools, ...supportedTranslationDefaults(tools) } }
    })
  }

  async function saveCredential(kind: SettingsCredential, value: string): Promise<void> {
    const credentials = {
      proxy: {
        status: proxyCredential, save: credentialApi.setProxyPassword, accept: setProxyCredential, clearDraft: setProxyPassword,
        saved: 'settings.proxyPasswordSaved', cleared: 'settings.proxyPasswordCleared', error: 'settings.proxyCredentialError'
      },
      git: {
        status: gitCredential, save: credentialApi.setGitToken, accept: setGitCredential, clearDraft: setGitToken,
        saved: 'settings.gitTokenSaved', cleared: 'settings.gitTokenCleared', error: 'settings.gitCredentialError'
      },
      deepl: {
        status: deeplCredential, save: credentialApi.setDeepLApiKey, accept: setDeeplCredential, clearDraft: setDeeplKey,
        saved: 'settings.deeplApiKeySaved', cleared: 'settings.deeplApiKeyCleared', error: 'settings.deeplCredentialError'
      }
    } as const
    const credential = credentials[kind]
    if (busy || credentialSaving || !credential.status || (kind === 'proxy' && proxyDisabled && value)) return
    setCredentialSaving(kind)
    setStatus('')
    try {
      credential.accept(await credential.save(value))
      credential.clearDraft('')
      setStatus(t(value ? credential.saved : credential.cleared))
    } catch {
      setStatus(t(credential.error))
    } finally {
      setCredentialSaving(null)
    }
  }

  async function handleReset(): Promise<void> {
    if (credentialSaving) return
    setBusy(true)
    setStatus('')
    try {
      const credential = await credentialApi.setProxyPassword('')
      const git = await credentialApi.setGitToken('')
      const deepl = await credentialApi.setDeepLApiKey('')
      await reset()
      setProxyCredential(credential)
      setGitCredential(git)
      setDeeplCredential(deepl)
      setProxyPassword('')
      setGitToken('')
      setDeeplKey('')
      setStatus(t('settings.saved'))
    } catch (cause) {
      setStatus(`${t('settings.resetError')}: ${errorMessage(cause)}`)
    } finally {
      setBusy(false)
    }
  }

  async function handleBackupExport(kind: BackupKind): Promise<void> {
    setBusy(true)
    setStatus('')
    try {
      const directory = await backupApi.chooseExportDirectory(settings.tools.exportDirectory)
      if (!directory) return
      const result = await backupApi.exportTo(directory, kind)
      setStatus(t('settings.backupCreated', { path: result.backupPath }))
    } catch (cause) {
      setStatus(`${t('settings.saveError')}: ${errorMessage(cause)}`)
    } finally {
      setBusy(false)
    }
  }

  async function openBackupLocation(location: BackupLocation): Promise<void> {
    try {
      await backupApi.openLocation(location)
    } catch (cause) {
      setStatus(errorMessage(cause))
    }
  }

  function commitDataDirectory(directory: string): void {
    void commit((current) => ({ ...current, data: { ...current.data, directory } }))
  }

  async function handleBackupImport(): Promise<void> {
    setBusy(true)
    setStatus('')
    try {
      const directory = await backupApi.chooseImportDirectory()
      if (!directory) return
      const { manifest, sourcePath, dataDirectory, confirmation } = await backupApi.preview(directory)
      const message = [
        t('settings.backupSummary', {
          date: new Date(manifest.createdAt).toLocaleString(locale),
          version: manifest.appVersion,
          schema: manifest.databaseSchemaVersion
        }),
        t('settings.backupSource', { path: sourcePath }),
        t('settings.backupTarget', { path: dataDirectory }),
        '',
        t('settings.backupCounts', { images: manifest.imageCount, documents: manifest.vaultFileCount }),
        ...(manifest.vaultIncluded ? [] : [t('settings.backupKeepVault')]),
        manifest.quickNotes ? t('settings.backupNoteCount', { notes: manifest.quickNotes.noteCount }) : t('settings.backupKeepNotes'),
        ...(manifest.activeFiles?.json ? [t('settings.lastJson') + ' · ' + manifest.activeFiles.json] : []),
        ...(manifest.activeFiles?.quickNote ? [t('settings.lastQuickNote') + ' · ' + manifest.activeFiles.quickNote] : []),
        manifest.contentSha256 ? '' : t('settings.backupLegacy'),
        t('settings.backupConfirm')
      ].join('\n')
      if (!await dialog.confirm(message, { dangerous: true, confirmLabel: t('settings.backupImport') })) return
      setStatus(t('settings.backupChecking'))
      const result = await backupApi.importFrom(directory, confirmation)
      setStatus(result.quickNotePath
        ? t('settings.backupNotesRestored', { notes: result.quickNotePath, path: result.rollbackPath })
        : t('settings.backupRestored', { path: result.rollbackPath }))
    } catch (cause) {
      const reason = errorMessage(cause, 'backup.restore')
      if (reason === 'backup content checksum mismatch') setStatus(t('settings.backupInvalid'))
      else if (reason.startsWith('backup or restore destination changed') || reason.startsWith('restore destination changed')) {
        setStatus(t('settings.backupChanged'))
      } else setStatus(`${t('settings.backupFailed')}: ${reason}`)
    } finally {
      setBusy(false)
    }
  }

  async function handleDiagnosticsExport(): Promise<void> {
    setBusy(true)
    setStatus('')
    try {
      const directory = await diagnosticsApi.chooseExportDirectory(settings.tools.exportDirectory)
      if (!directory) return
      const result = await diagnosticsApi.exportBundle(directory)
      setStatus(t('settings.diagnosticsCreated', { path: result.bundlePath }))
    } catch (cause) {
      setStatus(`${t('settings.diagnosticsError')}: ${errorMessage(cause, 'settings.diagnostics.export')}`)
    } finally {
      setBusy(false)
    }
  }

  async function chooseSettingsDirectory(initialPath: string, onChoose: (path: string) => void): Promise<void> {
    if (!window.__TAURI_INTERNALS__) return
    try {
      const { open } = await import('@tauri-apps/plugin-dialog')
      const directory = await open({ directory: true, multiple: false, defaultPath: initialPath || undefined, title: t('settings.chooseDirectory') })
      if (typeof directory === 'string') onChoose(directory)
    } catch (cause) {
      setStatus(`${t('settings.saveError')}: ${errorMessage(cause)}`)
    }
  }

  return (
    <section className="settings-page" aria-labelledby="settings-title">
      <header className="settings-page__header" data-tauri-drag-region>
        <button ref={backButton} className="icon-ghost" type="button" aria-label={t('settings.back')} disabled={credentialSaving !== null} onClick={() => void handleClose()}>
          <ArrowLeft size={17} />
        </button>
        <h1 id="settings-title" data-tauri-drag-region>{t('settings.title')}</h1>
      </header>

      <ResizableColumns id="settings-page" className="settings-layout" defaultSizes={[220, 780]} minPaneWidths={[180, 420]}>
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
                    aria-label={t('settings.language')}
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
                <SettingRow label={t('settings.closeBehavior')} grouped>
                  <Segmented
                    value={settings.general.closeBehavior}
                    options={[
                      ['ask', t('settings.closeAsk')],
                      ['hide', t(settings.general.trayEnabled || shortcutPlatform() === 'darwin' ? 'settings.closeHide' : 'settings.closeMinimize')],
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
                <SettingRow label={t('settings.theme')} grouped>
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
                <SettingRow label={t('settings.windowMaterial')}>
                  <div className="window-material-row">
                    <select
                      aria-label={t('settings.windowMaterial')}
                      value={settings.appearance.windowMaterial}
                      onChange={(event) => {
                        const windowMaterial = event.target.value as WindowMaterial
                        commit((current) => updateAppearance(current, { windowMaterial }))
                      }}
                    >
                      <option value="auto">{t('settings.windowMaterial.auto')}</option>
                      <option value="solid">{t('settings.windowMaterial.solid')}</option>
                      <option value="vibrancy">{t('settings.windowMaterial.vibrancy')}</option>
                      <option value="liquid-glass">Liquid Glass</option>
                    </select>
                    <p className="settings-description">{t('settings.windowMaterial.hint')}</p>
                    {materialStatus && <div className="window-material-status" role="status">
                      <span>{t('settings.windowMaterial.current')}: {materialStatus.effective === 'liquid-glass'
                        ? 'Liquid Glass' : t(`settings.windowMaterial.${materialStatus.effective}`)}</span>
                      {materialStatus.reason !== 'selected' && <span>{t(`settings.windowMaterial.reason.${materialStatus.reason}`)}</span>}
                      {materialStatus.pendingRestart && <strong>{t('settings.windowMaterial.pending')}</strong>}
                    </div>}
                  </div>
                </SettingRow>
                <SettingRow label={t('settings.accent')} grouped>
                  <div className="color-swatches">
                    {accentColors.map((accent) => (
                      <button
                        key={accent}
                        className={settings.appearance.accentColor === accent ? 'color-swatch color-swatch--active' : 'color-swatch'}
                        type="button"
                        style={{ '--swatch-color': accentPresets[accent].value } as React.CSSProperties}
                        aria-label={`${t('settings.accent')} ${accent}`}
                        aria-pressed={settings.appearance.accentColor === accent}
                        onClick={() => commit((current) => updateAppearance(current, { accentColor: accent }))}
                      />
                    ))}
                  </div>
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
                <SettingRow label={t('settings.interfaceFont')}>
                  <FontSelect ariaLabel={t('settings.interfaceFont')} value={settings.appearance.fontFamily} labels={{ 'system-ui': t('settings.interfaceFontSystem'), 'ui-monospace': t('settings.interfaceFontMono') }} onChange={(fontFamily) => commit((current) => updateAppearance(current, { fontFamily }))} />
                </SettingRow>
              </SettingsSection>

              <SettingsSection active={activeCategory === 'layout'} title={t('settings.group.navigation')}>
                <SettingRow label={t('settings.navigationStyle')} grouped>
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
                  <select aria-label={t('settings.sqlDialect')} value={settings.editor.sqlDialect} onChange={(event) => {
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
                <SettingsSecretField
                  label={t('settings.proxyPassword')}
                  value={proxyPassword}
                  stored={proxyCredential?.stored}
                  disabled={proxyDisabled}
                  busy={busy || credentialSaving !== null || !proxyCredential}
                  storedLabel={t('settings.proxyPasswordStored')}
                  saveLabel={t('settings.proxyPasswordSave')}
                  clearLabel={t('settings.proxyPasswordClear')}
                  onChange={setProxyPassword}
                  onSave={(value) => saveCredential('proxy', value)}
                />
              </SettingsSection>

              <SettingsSection active={activeCategory === 'network'} title={t('settings.group.timeouts')}>
                {([
                  ['requestTimeoutMs', 'settings.requestTimeout'],
                  ['translationTimeoutMs', 'settings.translationTimeout']
                ] as const).map(([key, label]) => (
                  <SettingsNumberField
                    key={key}
                    label={t(label)}
                    min={1_000}
                    max={120_000}
                    value={settings.network[key]}
                    onChange={(value) => commit((current) => updateNetwork(current, { [key]: value }))}
                  />
                ))}
              </SettingsSection>

              <SettingsSection
                active={activeCategory === 'runtime'}
                className="settings-group--runtimes"
                title={t('settings.group.runtimes')}
                action={(
                  <button className="secondary-button" type="button" disabled={runtimeDetecting} onClick={() => void detectRuntimes()}>
                    <RefreshCw size={14} className={runtimeDetecting ? 'spin' : undefined} />
                    {t('settings.runtimeDetect')}
                  </button>
                )}
              >
                {runtimePaths.map(({ id, key, label }) => {
                  const status = runtimeStatuses.find((item) => item.id === id)
                  const path = settings.runtime[key]
                  return (
                    <div className="settings-runtime-row" key={id}>
                      <div className="settings-runtime-row__label">
                        <strong>{label}</strong>
                        <span className={status?.available ? 'runtime-status runtime-status--ok' : 'runtime-status'}>
                          {status?.available ? status.version : t('settings.runtimeNotFound')}
                        </span>
                      </div>
                      <SettingsTextInput
                        label={`${label} ${t('settings.runtimePath')}`}
                        value={path}
                        placeholder={status?.command || t('settings.runtimePathPlaceholder')}
                        maxLength={4096}
                        onCommit={(value) => commit((current) => ({ ...current, runtime: { ...current.runtime, [key]: value } }))}
                      />
                    </div>
                  )
                })}
              </SettingsSection>

              {active && ready && activeCategory === 'ai' && <AiIntegrationSettings />}
              <SettingsSection active={activeCategory === 'tools'} className="settings-group--tool-defaults" title={t('settings.group.toolDefaults')}>
                <SettingsNumberField
                  label={t('settings.qrCodeSize')}
                  value={settings.tools.qrCodeSize}
                  min={120}
                  max={2000}
                  onChange={(qrCodeSize) => commitTools({ qrCodeSize })}
                />
                <SettingRow label={t('settings.qrErrorCorrection')}>
                  <select aria-label={t('settings.qrErrorCorrection')} value={settings.tools.qrErrorCorrection} onChange={(event) => commitTools({ qrErrorCorrection: event.target.value as AppSettings['tools']['qrErrorCorrection'] })}>
                    {['L', 'M', 'Q', 'H'].map((level) => <option key={level}>{level}</option>)}
                  </select>
                </SettingRow>
                <SettingsNumberField
                  label={t('settings.randomStringLength')}
                  value={settings.tools.randomStringLength}
                  min={1}
                  max={4096}
                  onChange={(randomStringLength) => commitTools({ randomStringLength })}
                />
                <SettingsTextField
                  label={t('settings.exportDirectory')}
                  value={settings.tools.exportDirectory}
                  maxLength={4096}
                  picker={{
                    label: t('settings.chooseDirectory'),
                    onClick: () => void chooseSettingsDirectory(settings.tools.exportDirectory, (exportDirectory) => commitTools({ exportDirectory }))
                  }}
                  onCommit={(exportDirectory) => commitTools({ exportDirectory })}
                />
                <SettingRow label={t('settings.translationProvider')}>
                  <select aria-label={t('settings.translationProvider')} value={translationProvider} onChange={(event) => commitTools({ translationProvider: event.target.value as AppSettings['tools']['translationProvider'] })}>
                    <option value="google">Google</option>
                    <option value="bing">Bing</option>
                    <option value="deepl">DeepL</option>
                  </select>
                </SettingRow>
                <SettingsSecretField
                  label={t('settings.deeplApiKey')}
                  value={deeplKey}
                  stored={deeplCredential?.stored}
                  busy={busy || credentialSaving !== null || !deeplCredential}
                  storedLabel={t('settings.deeplApiKeyStored')}
                  saveLabel={t('settings.deeplApiKeySave')}
                  clearLabel={t('settings.deeplApiKeyClear')}
                  onChange={setDeeplKey}
                  onSave={(value) => void saveCredential('deepl', value)}
                />
                <p className="settings-description">{t('settings.deeplHint')}</p>
                {([
                  ['translationSourceLang', true],
                  ['translationTargetLang', false]
                ] as const).map(([key, source]) => (
                  <SettingRow key={key} label={t(`settings.${key}`)}>
                    <select aria-label={t(`settings.${key}`)} value={translationDefaults[key]} onChange={(event) => commitTools({ [key]: event.target.value })}>
                      {translationLanguageCodes.map((code) => (source || code !== 'auto') && (
                        <option key={code} value={code} disabled={!supportsTranslationLanguage(translationProvider, code, source)}>
                          {translationLanguageLabel(code, locale)}
                        </option>
                      ))}
                    </select>
                  </SettingRow>
                ))}
              </SettingsSection>

              <SettingsSection active={activeCategory === 'vault'} title={t('settings.group.vaultPaths')}>
                {([
                  ['quickNotePath', 'settings.quickNoteVault', settings.vault.quickNotePath],
                  ['jsonPath', 'settings.jsonVault', settings.vault.jsonPath.trim() || settings.vault.rootDirectory || '']
                ] as const).map(([key, label, value]) => (
                  <SettingsTextField
                    key={key}
                    label={t(label)}
                    value={value}
                    maxLength={4096}
                    picker={{
                      label: `${t('settings.chooseDirectory')} · ${t(label)}`,
                      onClick: () => void chooseSettingsDirectory(value, (directory) => void commit((current) => updateVaultPath(current, key, directory)))
                    }}
                    onCommit={(directory) => commit((current) => updateVaultPath(current, key, directory))}
                  />
                ))}
              </SettingsSection>

              <SettingsSection active={activeCategory === 'vault'} title={t('settings.group.git')}>
                <SettingsTextField
                  label={t('settings.gitRemote')}
                  value={settings.vault.gitRemote}
                  maxLength={2048}
                  onCommit={(gitRemote) => commit((current) => ({ ...current, vault: { ...current.vault, gitRemote } }))}
                />
                <SettingsTextField
                  label={t('settings.gitUsername')}
                  value={settings.vault.gitUsername}
                  maxLength={120}
                  onCommit={(gitUsername) => commit((current) => ({ ...current, vault: { ...current.vault, gitUsername } }))}
                />
                <SettingsSecretField
                  label={t('settings.gitToken')}
                  value={gitToken}
                  stored={gitCredential?.stored}
                  busy={busy || credentialSaving !== null || !gitCredential}
                  storedLabel={t('settings.gitTokenStored')}
                  saveLabel={t('settings.gitTokenSave')}
                  clearLabel={t('settings.gitTokenClear')}
                  onChange={setGitToken}
                  onSave={(value) => saveCredential('git', value)}
                />
                <SettingRow label={t('settings.vaultAutoCommit')}>
                  <Toggle
                    label={t('settings.vaultAutoCommit')}
                    checked={settings.vault.autoCommit}
                    onChange={() => commit((current) => ({ ...current, vault: { ...current.vault, autoCommit: !current.vault.autoCommit } }))}
                  />
                </SettingRow>
                {([
                  ['autoCommitIdleSeconds', 'settings.autoCommitIdleSeconds', 5, 3600],
                  ['autoCommitInactiveSeconds', 'settings.autoCommitInactiveSeconds', 5, 3600],
                  ['autoPullMinutes', 'settings.autoPullMinutes', 0, 1440]
                ] as const).map(([key, label, min, max]) => (
                  <SettingsNumberField
                    key={key}
                    label={t(label)}
                    min={min}
                    max={max}
                    value={settings.vault[key]}
                    onChange={(value) => commit((current) => ({ ...current, vault: { ...current.vault, [key]: value } }))}
                  />
                ))}
                <SettingRow label={t('settings.hideGitignoredFiles')}>
                  <Toggle
                    label={t('settings.hideGitignoredFiles')}
                    checked={settings.vault.hideGitignoredFiles}
                    onChange={() => commit((current) => ({ ...current, vault: { ...current.vault, hideGitignoredFiles: !current.vault.hideGitignoredFiles } }))}
                  />
                </SettingRow>
              </SettingsSection>

              <SettingsSection active={activeCategory === 'shortcuts'} title={t('settings.group.shortcuts')}>
                <SettingRow label={t('settings.shortcut.search')}><kbd>{formatShortcut(settings.shortcuts.search)}</kbd></SettingRow>
                <SettingRow label={t('settings.shortcut.settings')}><kbd>{formatShortcut(settings.shortcuts.settings)}</kbd></SettingRow>
              </SettingsSection>

              <SettingsSection active={activeCategory === 'shortcuts'} title={t('settings.globalShortcut.title')}>
                <GlobalShortcutSettings />
              </SettingsSection>

              <SettingsSection active={activeCategory === 'data'} className="settings-group--data" title={t('settings.privacy.title')}>
                <SettingRow label={t('settings.privacy.mode')} hint={t('settings.privacy.hint')}>
                  <Toggle label={t('settings.privacy.mode')} checked={settings.privacy.privateMode}
                    onChange={() => void commit(current => ({ ...current, privacy: { privateMode: !current.privacy.privateMode } }))} />
                </SettingRow>
                <SettingRow label={t('settings.privacy.purge')} hint={t('settings.privacy.purgeHint')}>
                  <button className="secondary-button" type="button" disabled={busy || !workspace} onClick={async () => {
                    if (!workspace || !await dialog.confirm(t('settings.privacy.purgeConfirm'), { dangerous: true })) return
                    setBusy(true)
                    try {
                      await workspaceLocalData(workspace.key).clearFuncHistory('crypto')
                      await workspaceHistoryApi(workspace.key).clear('crypto')
                      setStatus(t('settings.privacy.purged'))
                    } catch (cause) { setStatus(errorMessage(cause)) }
                    finally { setBusy(false) }
                  }}>{t('settings.privacy.purge')}</button>
                </SettingRow>
              </SettingsSection>

              <SettingsSection active={activeCategory === 'data'} className="settings-group--data" title={t('settings.group.storage')}>
                <SettingsTextField
                  label={t('settings.dataDirectory')}
                  value={settings.data.directory}
                  placeholder={backupInfo?.defaultDataDirectory || t('settings.dataDirectoryDefault')}
                  disabled={busy}
                  maxLength={4096}
                  picker={{
                    label: t('settings.chooseDirectory'),
                    onClick: () => void chooseSettingsDirectory(settings.data.directory || backupInfo?.defaultDataDirectory || '', commitDataDirectory)
                  }}
                  onCommit={commitDataDirectory}
                />
              </SettingsSection>

              <SettingsSection
                active={activeCategory === 'data'}
                className="settings-group--data"
                title={t('settings.group.backup')}
                action={(
                  <button className="secondary-button" type="button" disabled={busy} onClick={() => void handleBackupExport('all')}>
                    <Download size={14} />{t('settings.backup.all')}
                  </button>
                )}
              >
                {([
                  ['database', 'data', backupInfo?.databasePath],
                  ['settings', 'settings', backupInfo?.settingsPath],
                  ['images', 'images', backupInfo?.imagesPath]
                ] as const).map(([kind, location, path]) => {
                  const label = t(`settings.backup.${kind}`)
                  return (
                    <div className="settings-backup-row" key={kind}>
                      <span>{label}</span>
                      <div className="settings-backup-row__controls">
                        <code title={path}>{path}</code>
                        <button
                          className="secondary-button settings-backup-row__folder"
                          type="button"
                          aria-label={`${t('settings.backup.open')} ${label}`}
                          onClick={() => void openBackupLocation(location)}
                        >
                          <FolderOpen size={14} />
                        </button>
                        <button className="secondary-button" type="button" disabled={busy} onClick={() => void handleBackupExport(kind)}>
                          <Download size={14} />{t('settings.backup.export')}
                        </button>
                      </div>
                    </div>
                  )
                })}
              </SettingsSection>

              <SettingsSection active={activeCategory === 'data'}>
                <DesktopDialogProvider key={JSON.stringify([workspace?.key, settings.data.directory, settings.vault.quickNotePath, settings.vault.jsonPath, settings.vault.rootDirectory])}>
                  <ProductImportCard disabled={busy} active={active && ready && activeCategory === 'data'} javaDirectoryRef={javaImportDirectory} />
                </DesktopDialogProvider>
                <div className="settings-backup-card">
                  <div><strong>{t('settings.backupTitle')}</strong><span>{t('settings.backupBody')}</span></div>
                  <div>
                    <button className="secondary-button" type="button" disabled={busy} onClick={() => void handleBackupImport()}>
                      <FolderInput />{t('settings.backupImport')}
                    </button>
                  </div>
                </div>
                <div className="settings-backup-card">
                  <div><strong>{t('settings.diagnosticsTitle')}</strong><span>{t('settings.diagnosticsBody')}</span></div>
                  <div>
                    <button className="secondary-button" type="button" disabled={busy} onClick={() => void handleDiagnosticsExport()}>
                      <FileDown />{t('settings.diagnosticsExport')}
                    </button>
                    <button className="secondary-button" type="button" disabled={busy || credentialSaving !== null} onClick={() => void handleReset()}>
                      <RotateCcw />{t('settings.reset')}
                    </button>
                  </div>
                </div>
              </SettingsSection>

              {activeCategory === 'about' && <AboutSettings disabled={busy} />}
            </div>
          </div>
          {Boolean(status || providerError) && (
            <footer className="settings-footer">
              <div className="settings-status" role={providerError ? 'alert' : 'status'}>
                {status || providerError}
              </div>
            </footer>
          )}
        </section>
      </ResizableColumns>
    </section>
  )
}

function SettingsSection({ active, className, title, action, children }: {
  active: boolean
  className?: string
  title?: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className={className ? `settings-group ${className}` : 'settings-group'} hidden={!active}>
      {title && <header><h3>{title}</h3>{action}</header>}
      <div className="settings-group__rows">{children}</div>
    </section>
  )
}

function formatShortcut(value: string): string {
  return displayShortcut(value).replace('Cmd+', '⌘+')
}

interface SettingsTextInputProps {
  label: string
  value: string
  placeholder?: string
  disabled?: boolean
  inputMode?: 'numeric'
  maxLength: number
  onCommit: (value: string) => void
}

function SettingsTextInput({ label, value, placeholder, disabled, inputMode, maxLength, onCommit }: SettingsTextInputProps) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])

  return (
    <input
      className="settings-text-input"
      type="text"
      value={draft}
      placeholder={placeholder}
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
  )
}

function SettingsTextField({ picker, ...props }: SettingsTextInputProps & { picker?: { label: string; onClick: () => void } }) {
  const input = <SettingsTextInput {...props} />
  return (
    <SettingRow label={props.label}>
      {picker ? (
        <span className="settings-directory-control">
          {input}
          <button type="button" className="secondary-button" aria-label={picker.label} onClick={picker.onClick}>
            <FolderOpen size={16} />
          </button>
        </span>
      ) : input}
    </SettingRow>
  )
}

function SettingsNumberField({ label, value, min, max, onChange }: {
  label: string
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}) {
  return (
    <SettingRow label={label}>
      <input
        className="settings-number-input"
        type="number"
        min={min}
        max={max}
        value={value}
        aria-label={label}
        onChange={(event) => {
          const next = Number(event.target.value)
          if (Number.isFinite(next)) onChange(boundedInteger(next, min, max, value))
        }}
      />
    </SettingRow>
  )
}

function SettingsSecretField({ label, value, stored, busy, disabled, storedLabel, saveLabel, clearLabel, onChange, onSave }: {
  label: string
  value: string
  stored?: boolean
  busy: boolean
  disabled?: boolean
  storedLabel: string
  saveLabel: string
  clearLabel: string
  onChange: (value: string) => void
  onSave: (value: string) => void
}) {
  return (
    <SettingRow label={label}>
      <div className="settings-secret-control">
        <input
          type="password"
          value={value}
          aria-label={label}
          autoComplete="new-password"
          disabled={busy || disabled}
          placeholder={stored ? storedLabel : ''}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && value) onSave(value)
          }}
        />
        <button className="settings-command" type="button" disabled={busy || disabled || !value} onClick={() => onSave(value)}>
          {saveLabel}
        </button>
        {stored && (
          <button className="settings-command settings-command--quiet" type="button" disabled={busy} onClick={() => onSave('')}>
            {clearLabel}
          </button>
        )}
      </div>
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
    <div className="segmented">
      {options.map(([option, label]) => (
        <button
          key={option}
          className={value === option ? 'segmented__item segmented__item--active' : 'segmented__item'}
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

function updateVaultPath(settings: AppSettings, key: VaultPathSetting, directory: string): AppSettings {
  const path = directory.trim()
  const vault = { ...settings.vault, [key]: path }
  if (key === 'jsonPath') vault.rootDirectory = path || null
  return { ...settings, vault }
}
