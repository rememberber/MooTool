import DOMPurify from 'dompurify'
import { Download, ExternalLink, RefreshCw, X } from 'lucide-react'
import { marked } from 'marked'
import { useEffect, useMemo, useState } from 'react'
import { useI18n } from '../../app/i18n'
import brandLogo from '../../assets/brand/mootool-logo.png'
import { runtimeApi } from '../../platform/api/runtimeApi'
import type { RuntimeInfo } from '../../platform/contracts/runtime'
import { useDesktopDialog } from '../../shared/DesktopDialogProvider'
import { useSettings } from './SettingsProvider'
import {
  cancelProductUpdate,
  checkProductUpdate,
  downloadProductUpdate,
  installProductUpdate,
  openProductUpdatePage,
  useProductUpdate
} from './productUpdates'
import './aboutSettings.css'

export function AboutSettings({ disabled }: { disabled: boolean }) {
  const { t } = useI18n()
  const { settings } = useSettings()
  const dialog = useDesktopDialog()
  const [runtime, setRuntime] = useState<RuntimeInfo>()
  const { result, phase, downloaded, total, message } = useProductUpdate()
  const downloading = phase === 'downloading' || phase === 'cancelling'
  const checking = phase === 'checking'
  const busy = disabled || checking || downloading || phase === 'installing'
  const percent = total && total > 0 ? Math.min(100, Math.round(downloaded * 100 / total)) : null
  const notes = useMemo(() => result?.releaseNotes
    ? DOMPurify.sanitize(marked.parse(result.releaseNotes, { async: false }), {
      ALLOWED_TAGS: ['h1', 'h2', 'h3', 'h4', 'p', 'br', 'strong', 'em', 'del', 'code', 'pre', 'ul', 'ol', 'li', 'blockquote', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
      ALLOWED_ATTR: []
    })
    : '', [result?.releaseNotes])

  useEffect(() => {
    let active = true
    void runtimeApi.getInfo().then((info) => { if (active) setRuntime(info) }).catch(() => undefined)
    return () => { active = false }
  }, [])

  async function check(): Promise<void> {
    try {
      const next = await checkProductUpdate()
      if (next?.status === 'available' && !next.downloadReady && settings.general.autoDownloadUpdates) {
        await downloadProductUpdate()
      }
    } catch { /* The shared update state displays the error. */ }
  }

  async function install(): Promise<void> {
    if (phase === 'installed' || await dialog.confirm(t('settings.updateConfirm', { version: result?.latestVersion ?? '' }))) {
      await installProductUpdate()
    }
  }

  const title = result && (result.status === 'available'
    ? t('settings.updateAvailable', { version: result.latestVersion ?? '' })
    : t(result.status === 'upToDate' ? 'settings.updateLatest' : 'settings.updateInactive'))

  return (
    <div className="settings-about-page">
      <div className="settings-about">
        <img src={brandLogo} width={52} height={52} alt="" draggable={false} />
        <div>
          <h2>MooTool</h2>
          <p>{t('settings.aboutVersion', { version: runtime?.version ?? result?.currentVersion ?? '…' })}</p>
          <p>MIT License</p>
        </div>
      </div>
      <div className="settings-about-actions">
        <button className="secondary-button" type="button" disabled={busy || phase === 'installed'} onClick={() => void check()}>
          <RefreshCw size={14} className={checking ? 'spin' : undefined} />
          {t(checking ? 'settings.updateChecking' : 'settings.updateCheck')}
        </button>
        <button className="secondary-button settings-about-quiet" type="button" onClick={() => void openProductUpdatePage('project')}>
          <ExternalLink size={14} />{t('settings.updateProject')}
        </button>
      </div>
      {result && (
        <section className="settings-update-result" aria-live="polite">
          <strong>{title}</strong>
          {runtime && (
            <span className="settings-update-result__target">
              {runtime.architecture === 'browser' ? t('settings.updatePreviewTarget') : t('settings.updateTarget', {
                product: runtime.productName,
                platform: runtime.platform === 'macos' ? 'darwin' : runtime.platform === 'windows' ? 'win32' : runtime.platform,
                architecture: runtime.architecture === 'aarch64' ? 'arm64' : runtime.architecture === 'x86_64' ? 'x64' : runtime.architecture
              })}
            </span>
          )}
          {result.status === 'available' && (
            <>
              <div className="settings-update-result__actions">
                {result.downloadFileName && (phase === 'ready' || phase === 'installing' || phase === 'installed' ? (
                  <button className="secondary-button" type="button" disabled={disabled || phase === 'installing'} onClick={() => void install()}>
                    <RefreshCw size={14} className={phase === 'installing' ? 'spin' : undefined} />
                    {t(phase === 'installing' ? 'settings.updateInstalling' : phase === 'installed' ? 'settings.updateRestart' : 'settings.updateInstallRestart')}
                  </button>
                ) : (
                  <button className="secondary-button" type="button" disabled={busy} onClick={() => void downloadProductUpdate().catch(() => undefined)}>
                    <Download size={14} />
                    {downloading
                      ? percent === null ? t('settings.updateDownloadingBytes', { downloaded: formatBytes(downloaded) }) : t('settings.updateDownloading', { percent })
                      : t('settings.updateDownload')}
                  </button>
                ))}
                {downloading && (
                  <button className="secondary-button" type="button" disabled={phase === 'cancelling'} onClick={() => void cancelProductUpdate()}>
                    <X size={14} />{t(phase === 'cancelling' ? 'settings.updateCancelling' : 'settings.updateCancel')}
                  </button>
                )}
                <button className="secondary-button settings-about-quiet" type="button" onClick={() => void openProductUpdatePage('release')}>
                  <ExternalLink size={14} />{t('settings.updateOpenRelease')}
                </button>
              </div>
              {result.downloadFileName
                ? <code className="settings-update-result__file" title={result.publishedAt || undefined}>{result.downloadFileName}</code>
                : <span className="settings-update-result__missing">{t('settings.updateNoDownload')}</span>}
              {notes && <article className="settings-update-result__notes" dangerouslySetInnerHTML={{ __html: notes }} />}
            </>
          )}
        </section>
      )}
      {message && (
        <p className="settings-update-message" role={message.detail ? 'alert' : 'status'}>
          {t(message.key)}{message.detail && <span>{message.detail}</span>}
        </p>
      )}
    </div>
  )
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`
  return `${(value / 1024 / 1024).toFixed(1)} MiB`
}
