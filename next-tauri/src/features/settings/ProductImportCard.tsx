import { DatabaseBackup, FolderInput, FolderOpen, RotateCw, ShieldCheck } from 'lucide-react'
import { useEffect, useId, useMemo, useState, type Ref } from 'react'
import { useI18n } from '../../app/i18n'
import { productImportApi } from '../../platform/api/productImportApi'
import type {
  ProductImportCounts,
  ProductImportLocations,
  ProductImportPreview,
  ProductImportResult,
  ProductImportSource
} from '../../platform/contracts/productImport'
import { errorMessage, toProductError } from '../../shared/errors'
import { useDesktopDialog } from '../../shared/DesktopDialogProvider'

type ImportPhase = 'idle' | 'opening' | 'choosing' | 'scanning' | 'importing'

export function ProductImportCard({ active, disabled = false, javaDirectoryRef }: {
  active: boolean
  disabled?: boolean
  javaDirectoryRef: Ref<HTMLInputElement>
}) {
  const { t } = useI18n()
  const dialog = useDesktopDialog()
  const [phase, setPhase] = useState<ImportPhase>('idle')
  const [preview, setPreview] = useState<ProductImportPreview>()
  const [scope, setScope] = useState<{ directory: string; locations?: ProductImportLocations }>()
  const [approvedLocations, setApprovedLocations] = useState<ProductImportLocations>()
  const [result, setResult] = useState<ProductImportResult>()
  const [status, setStatus] = useState('')
  const [javaDirectory, setJavaDirectory] = useState<string>()
  const javaDirectoryId = useId()
  const busy = disabled || phase !== 'idle'
  const entries = useMemo(() => preview ? countEntries(preview.items) : [], [preview])

  useEffect(() => {
    if (!active || javaDirectory !== undefined) return
    let cancelled = false
    void productImportApi.getDefaultJavaSourceDirectory().catch(() => null).then((directory) => {
      if (!cancelled) setJavaDirectory((current) => current ?? directory ?? '')
    })
    return () => { cancelled = true }
  }, [active, javaDirectory])

  function clearPreview(): void {
    setStatus('')
    setScope(undefined)
    setApprovedLocations(undefined)
    setPreview(undefined)
    setResult(undefined)
  }

  function changeJavaDirectory(directory: string): void {
    setJavaDirectory(directory)
    clearPreview()
  }

  async function chooseJavaDirectory(): Promise<void> {
    setPhase('choosing')
    try {
      const directory = await productImportApi.chooseSourceDirectory(javaDirectory?.trim() || undefined)
      if (directory) changeJavaDirectory(directory)
    } catch (cause) {
      setStatus(`${t('settings.importScanFailed')}: ${errorMessage(cause, 'settings.product-import.choose')}`)
    } finally {
      setPhase('idle')
    }
  }

  async function scanSource(
    sourceProduct: ProductImportSource,
    sourceDirectory?: string,
    approved?: ProductImportLocations
  ): Promise<void> {
    if (busy) return
    setPhase(sourceDirectory === undefined ? 'choosing' : 'scanning')
    try {
      const directory = sourceDirectory ?? await productImportApi.chooseSourceDirectory()
      if (!directory) return
      setPhase('scanning')
      if (sourceProduct === 'nextElectron' && !sourceDirectory) {
        clearPreview()
        try {
          const locations = await productImportApi.getElectronImportLocations(directory)
          if (locations) {
            setScope({ directory, locations })
            return
          }
        } catch {
          setScope({ directory })
          return
        }
      } else if (sourceProduct === 'java') {
        clearPreview()
      }
      setStatus('')
      const next = await productImportApi.preview(sourceProduct, directory, approved)
      setApprovedLocations(approved)
      setPreview(next)
    } catch (cause) {
      setStatus(`${t('settings.importScanFailed')}: ${errorMessage(cause, 'settings.product-import.preview')}`)
    } finally {
      setPhase('idle')
    }
  }

  async function openImportedFile(tool: 'json' | 'quick-note'): Promise<void> {
    const path = tool === 'json' ? result?.importedFiles?.json : result?.importedFiles?.quickNote
    if (busy || !result || !path) return
    setPhase('opening')
    setStatus('')
    try {
      await productImportApi.openFile(tool, path, result.preview.target.confirmation)
    } catch (cause) {
      setStatus(t(toProductError(cause).code === 'product_import_target_changed'
        ? 'settings.importTargetChanged' : 'settings.importOpenError'))
    } finally {
      setPhase('idle')
    }
  }

  async function runImport(): Promise<void> {
    if (busy || !preview || preview.alreadyImported) return
    const product = preview.sourceProduct === 'java'
      ? t('settings.importJavaName')
      : t('settings.importElectronName')
    const destination = preview.target.locations
    const message = [
      t('settings.importConfirm', { product, count: preview.totalItems }),
      '',
      t('settings.importTargetDatabase') + ' · ' + destination.database,
      ...(preview.items.quickNotes || preview.items.quickNoteFolders || preview.items.quickNoteAttachments
        ? [t('settings.importTargetQuickNotes') + ' · ' + destination.quickNotes] : []),
      ...(preview.items.vaultFiles || preview.items.vaultFolders
        ? [t('settings.importTargetJsonVault') + ' · ' + destination.jsonVault] : []),
      ...(preview.items.images ? [t('settings.importTargetImages') + ' · ' + destination.images] : [])
    ].join('\n')
    if (!await dialog.confirm(message)) return
    setPhase('importing')
    setStatus('')
    try {
      const next = await productImportApi.run(
        preview.sourceProduct,
        preview.sourceDirectory,
        preview.fingerprint,
        preview.target.confirmation,
        approvedLocations
      )
      setResult(next)
      setPreview({ ...next.preview, alreadyImported: true })
    } catch (cause) {
      const { code } = toProductError(cause)
      if (code === 'product_import_target_changed' || code === 'product_import_source_changed') {
        clearPreview()
        setStatus(t(code === 'product_import_target_changed' ? 'settings.importTargetChanged' : 'settings.importSourceChanged'))
      } else setStatus(`${t('settings.importFailed')}: ${errorMessage(cause, 'settings.product-import.run')}`)
    } finally {
      setPhase('idle')
    }
  }

  return (
    <div className="settings-import-card">
      <div className="settings-import-heading">
        <div><strong>{t('settings.importTitle')}</strong><span>{t('settings.importBody')}</span></div>
        <ShieldCheck />
      </div>
      <div className="settings-row settings-import-java-directory">
        <label htmlFor={javaDirectoryId}>{t('settings.importJavaDirectory')}</label>
        <div className="settings-directory-control">
          <input id={javaDirectoryId} ref={javaDirectoryRef} className="settings-text-input" type="text" spellCheck={false}
            value={javaDirectory ?? ''} disabled={busy} maxLength={4096} onChange={(event) => changeJavaDirectory(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && javaDirectory?.trim()) {
                event.preventDefault()
                void scanSource('java', javaDirectory.trim())
              }
            }} />
          <button className="secondary-button" type="button" disabled={busy} aria-label={t('settings.importJava')} title={t('settings.importJava')} onClick={() => void chooseJavaDirectory()}>
            <FolderOpen size={14} />
          </button>
        </div>
      </div>
      <div className="settings-import-actions">
        <button className="secondary-button" type="button" disabled={busy || !javaDirectory?.trim()} onClick={() => void scanSource('java', javaDirectory?.trim())}>
          <RotateCw />{t('settings.importScanJava')}
        </button>
        <button className="secondary-button" type="button" disabled={busy} onClick={() => void scanSource('nextElectron')}>
          <FolderInput />{t('settings.importElectron')}
        </button>
        {(phase === 'scanning' || phase === 'importing') && <span><RotateCw className="spin" />{phase === 'scanning' ? t('settings.importScanning') : t('settings.importRunning')}</span>}
      </div>

      {scope && !preview && (
        <div className="settings-import-scope">
          <strong>{t('settings.importScope')}</strong>
          <code>{scope.directory}</code>
          <span>{t(scope.locations ? 'settings.importScopeBody' : 'settings.importScopeUnavailable')}</span>
          {scope.locations && <ImportLocations locations={scope.locations} />}
          <div className="settings-import-actions">
            {scope.locations && (
              <button className="primary-button" type="button" disabled={busy}
                onClick={() => void scanSource('nextElectron', scope.directory, scope.locations)}>
                {t('settings.importScanConfigured')}
              </button>
            )}
            <button className="secondary-button" type="button" disabled={busy}
              onClick={() => void scanSource('nextElectron', scope.directory)}>
              {t('settings.importScanSelected')}
            </button>
          </div>
        </div>
      )}

      {preview && (
        <div className="settings-import-preview">
          <header>
            <div>
              <strong>{preview.sourceProduct === 'java' ? t('settings.importJavaName') : t('settings.importElectronName')}</strong>
              <code title={preview.sourceDirectory}>{preview.sourceDirectory}</code>
            </div>
            <span>{t('settings.importItemCount', { count: preview.totalItems })}</span>
          </header>
          {preview.sourceLocations && <ImportLocations locations={preview.sourceLocations} />}
          <ImportLocations locations={preview.target.locations} destination />
          {preview.activeFiles && <div className="settings-import-selection">
            <span>{t('settings.importSelectionHint')}</span>
            <dl className="settings-import-locations">
              {preview.activeFiles.json && <><dt>{t('settings.lastJson')}</dt><dd><code>{preview.activeFiles.json}</code></dd></>}
              {preview.activeFiles.quickNote && <><dt>{t('settings.lastQuickNote')}</dt><dd><code>{preview.activeFiles.quickNote}</code></dd></>}
            </dl>
          </div>}
          {scope && !result && (
            <button className="secondary-button" type="button" disabled={busy} onClick={() => {
              setPreview(undefined)
              setApprovedLocations(undefined)
              setStatus('')
            }}>{t('settings.importChangeScope')}</button>
          )}
          <div className="settings-import-counts">
            {entries.length
              ? entries.map(([key, count]) => <span key={key}>{t(`settings.importCount.${key}`)} <strong>{count}</strong></span>)
              : <span>{t('settings.importEmpty')}</span>}
          </div>
          <ul>
            {preview.warnings.map((warning) => <li key={warning}>{warningText(warning, t)}</li>)}
          </ul>
          {preview.alreadyImported
            ? <div className="settings-import-duplicate">{t('settings.importAlready')}</div>
            : <button className="primary-button" type="button" disabled={busy || preview.totalItems === 0} onClick={() => void runImport()}>
              <DatabaseBackup />{t('settings.importStart')}
            </button>}
        </div>
      )}

      {result && (
        <div className="settings-import-result">
          <strong>{t('settings.importResultTitle')}</strong>
          <span>{t('settings.importBackupPath')}<code>{result.backupPath}</code></span>
          <span>{t('settings.importReportPath')}<code>{result.reportPath}</code></span>
          {result.importedVaultPath && <span>{t('settings.importVaultPath')}<code>{result.importedVaultPath}</code></span>}
          {result.importedQuickNotePath && <span>{t('settings.importQuickNotePath')}<code>{result.importedQuickNotePath}</code></span>}
          {result.importedFiles && (
            <div className="settings-import-actions">
              {result.importedFiles.json && <button type="button" disabled={busy} className="secondary-button"
                title={result.importedFiles.json} onClick={() => void openImportedFile('json')}>
                <FolderOpen />{t('settings.importOpenJson')}
              </button>}
              {result.importedFiles.quickNote && <button type="button" disabled={busy} className="secondary-button"
                title={result.importedFiles.quickNote} onClick={() => void openImportedFile('quick-note')}>
                <FolderOpen />{t('settings.importOpenQuickNote')}
              </button>}
            </div>
          )}
          {result.preview.items.customGroups > 0 && <span>{t('settings.importGroupsResult', {
            imported: result.imported.customGroups, skipped: result.skipped.customGroups
          })}</span>}
          {countEntries(result.preview.items).filter(([key]) => key !== 'customGroups').map(([key]) => (
            <span key={key}>{t('settings.importCategoryResult', {
              category: t(`settings.importCount.${key}`), imported: result.imported[key] ?? 0, skipped: result.skipped[key] ?? 0
            })}</span>
          ))}
        </div>
      )}
      {status ? <div className="settings-import-status" role="alert">{status}</div>
        : result && <div className="settings-import-status settings-import-status--success" role="status">
          {t('settings.importCompleted', { count: total(result.imported) })}
        </div>}
    </div>
  )
}

function ImportLocations({ locations, destination = false }: { locations: ProductImportLocations; destination?: boolean }) {
  const { t } = useI18n()
  return (
    <dl className="settings-import-locations" data-destination={destination || undefined}>
      <dt>{t(destination ? 'settings.importTargetDatabase' : 'settings.importSourceDatabase')}</dt><dd><code>{locations.database}</code></dd>
      <dt>{t(destination ? 'settings.importTargetQuickNotes' : 'settings.importSourceQuickNotes')}</dt><dd><code>{locations.quickNotes}</code></dd>
      <dt>{t(destination ? 'settings.importTargetJsonVault' : 'settings.importSourceJsonVault')}</dt><dd><code>{locations.jsonVault}</code></dd>
      {locations.images && <><dt>{t(destination ? 'settings.importTargetImages' : 'settings.importSourceImages')}</dt><dd><code>{locations.images}</code></dd></>}
    </dl>
  )
}

type CountKey = keyof ProductImportCounts

function countEntries(counts: ProductImportCounts): Array<[CountKey, number]> {
  return (Object.entries(counts) as Array<[CountKey, number]>).filter(([, count]) => count > 0)
}

function total(counts: ProductImportCounts): number {
  return Object.values(counts).reduce((sum, count) => sum + count, 0)
}

function warningText(warning: string, t: ReturnType<typeof useI18n>['t']): string {
  const known: Record<string, Parameters<typeof t>[0]> = {
    secretsSkipped: 'settings.importWarningSecrets',
    workspacePreferences: 'settings.importWarningWorkspace',
    interactionPreferences: 'settings.importWarningInteraction',
    shortcutConflict: 'settings.importWarningShortcutConflict',
    desktopPreferences: 'settings.importWarningDesktop',
    automationPreferences: 'settings.importWarningAutomation',
    runtimeDrafts: 'settings.importWarningRuntime',
    invalidRuntimeDraft: 'settings.importWarningInvalidRuntimeDraft',
    translationPreferences: 'settings.importWarningTranslation',
    httpContents: 'settings.importWarningHttpContents',
    invalidToolDraft: 'settings.importWarningInvalidToolDraft',
    missingDataOnly: 'settings.importWarningMissingDataOnly',
    sourceRemainsReadOnly: 'settings.importWarningReadOnly',
    quickNotesNotFound: 'settings.importWarningMissingNotes',
    jsonVaultNotFound: 'settings.importWarningMissingVault',
    imagesNotFound: 'settings.importWarningMissingImages',
    databaseNotFound: 'settings.importWarningDatabase',
    settingsNotFound: 'settings.importWarningSettings'
  }
  return known[warning] ? t(known[warning]) : warning
}
