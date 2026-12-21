import { LocateFixed, MoreHorizontal, PanelsTopLeft, PanelTopClose, Power, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useI18n } from '../../app/i18n'
import { surfaceMessages } from '../../app/surfaceMessages'
import { toolCatalog } from '../../app/toolCatalog'
import { useLocalizedMessages } from '../../app/localizedMessages'
import type { ManagedToolId } from '../../platform/contracts/toolWebview'
import { shellToolWindows } from '../../platform/api/toolWindowApi'
import { useToolWebviewSession } from './useToolWebviewSession'
import { toolWebviewMessages } from './toolWebviewMessages'

interface ManagedToolHostProps {
  active: boolean
  toolId: ManagedToolId
  title: string
  children: ReactNode
}

export function ManagedToolHost({ active, toolId, title, children }: ManagedToolHostProps) {
  const { t } = useLocalizedMessages(toolWebviewMessages)
  const { t: surface } = useLocalizedMessages(surfaceMessages)
  const { toolTitle } = useI18n()
  const {
    api,
    busy,
    error,
    initialized,
    nativeRuntime,
    open,
    readBounds,
    run,
    slotRef,
    snapshot
  } = useToolWebviewSession({
    toolId,
    active,
    autoOpen: shellToolWindows.available,
    containerNotReadyMessage: t('error.containerNotReady')
  })

  if (!nativeRuntime) return children

  const tool = toolCatalog.find(item => item.id === toolId)
  const Icon = tool?.icon ?? PanelsTopLeft
  const detached = snapshot.placement === 'detached' && snapshot.rendererStatus === 'ready'

  return (
    <div ref={slotRef} className="managed-tool-host" aria-label={t('area', { title })}>
      {!initialized && !snapshot.exists && (
        <div className="workspace-loading" role="status">{surface('loading')}</div>
      )}
      {snapshot.rendererStatus === 'recovering' && (
        <div className="workspace-loading" role="status">{t('recovery.loading', { title })}</div>
      )}
      {snapshot.rendererStatus === 'failed' && (
        <section className="detached-tool-placeholder" role="alert" data-tauri-drag-region>
          <h1>{t('recovery.failed')}</h1>
          <p>{t('recovery.detail')}</p>
          <button className="toolbar-button toolbar-button--primary" type="button" disabled={busy !== ''}
            onClick={() => void run(t('busy.reload'), async () => {
              if (snapshot.placement === 'docked') await api.updateBounds(readBounds())
              return api.retryRenderer()
            })}>
            {t('action.reload')}
          </button>
          {error && <p className="managed-tool-host__notice--error">{error}</p>}
        </section>
      )}
      {detached && (
        <section className="detached-tool-placeholder" data-tauri-drag-region>
          <span className="detached-tool-placeholder__icon" aria-hidden="true">
            <Icon size={32} /><PanelTopClose size={16} />
          </span>
          <h1>{t('detached.title', { title: tool ? toolTitle(tool) : title })}</h1>
          <p>{t('detached.detail')}</p>
          <div className="detached-tool-placeholder__actions">
            <button className="toolbar-button toolbar-button--primary" type="button" disabled={busy !== ''} onClick={() => void run(t('busy.focus'), async () => {
              await shellToolWindows.focus(toolId)
              return api.getSnapshot()
            })}><LocateFixed size={15} />{t('action.focus')}</button>
            <button className="toolbar-button" type="button" disabled={busy !== ''} onClick={() => void run(t('busy.dock'), () => api.dock(readBounds()))}>
              <PanelTopClose size={15} />{t('action.dock')}
            </button>
          </div>
          <details className="managed-tool-host__menu">
            <summary aria-label={t('action.manage', { title })} title={t('action.manage', { title })}>
              <MoreHorizontal />
            </summary>
            <div>
              <button
                className="managed-tool-host__danger"
                type="button"
                disabled={busy !== ''}
                onClick={() => void run(t('busy.close'), () => api.close())}
              >
                <X />{t('action.close', { title })}
              </button>
              {import.meta.env.DEV && (
                <dl className="managed-tool-host__diagnostics">
                  <div><dt>{t('debug.placement')}</dt><dd>{t(`placement.${snapshot.placement}`)}</dd></div>
                  <div><dt>{t('debug.loads')}</dt><dd>{snapshot.pageLoads}</dd></div>
                  <div><dt>{t('debug.session')}</dt><dd>{snapshot.sessionId ?? '—'}</dd></div>
                </dl>
              )}
            </div>
          </details>
        </section>
      )}
      {initialized && !snapshot.exists && (
        <div className="tool-webview-placeholder" data-tauri-drag-region>
          <Power />
          <strong>{t('closed.title', { title })}</strong>
          <span>{t('closed.detail')}</span>
          <button
            className="primary-button"
            type="button"
            disabled={busy !== ''}
            onClick={() => void run(t('busy.start'), open)}
          >
            <Power />{t('action.start')}
          </button>
        </div>
      )}
      {(detached || !snapshot.exists) && (error || busy) && (
        <span className="managed-tool-host__notice" role={error ? 'alert' : 'status'}>
          {error || `${busy}…`}
        </span>
      )}
    </div>
  )
}
