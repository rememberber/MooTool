import { LocateFixed, MoreHorizontal, PanelTopClose, Power, RotateCcw, X } from 'lucide-react'
import type { ReactNode } from 'react'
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
  const nativeRuntime = typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__)
  const {
    api,
    busy,
    error,
    readBounds,
    run,
    slotRef,
    snapshot
  } = useToolWebviewSession({
    toolId,
    active,
    autoOpen: nativeRuntime,
    containerNotReadyMessage: t('error.containerNotReady')
  })

  if (!nativeRuntime) return children

  return (
    <section className="calculator-host managed-tool-host">
      {(!snapshot.exists || snapshot.placement === 'detached') && <header className="managed-tool-host__toolbar" data-tauri-drag-region>
        <strong>{title}</strong>
        <span className={error ? 'managed-tool-host__notice managed-tool-host__notice--error' : 'managed-tool-host__notice'} role="status" aria-live="polite">
          {error || (busy ? `${busy}…` : '')}
        </span>
        {!snapshot.exists && (
          <button
            className="primary-button"
            type="button"
            disabled={busy !== ''}
            onClick={() => void run(t('busy.start'), () => api.open(readBounds()))}
          >
            <Power />{t('action.start')}
          </button>
        )}
        <details className="managed-tool-host__menu">
          <summary aria-label={t('action.manage', { title })} title={t('action.manage', { title })}>
            <MoreHorizontal />
          </summary>
          <div>
            <button
              className="managed-tool-host__danger"
              type="button"
              disabled={busy !== '' || !snapshot.exists}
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
      </header>}

      <div ref={slotRef} className="calculator-webview-slot" aria-label={t('area', { title })}>
        {snapshot.rendererStatus === 'recovering' && (
          <section className="tool-webview-placeholder" role="status">
            <RotateCcw aria-hidden="true" />
            <strong>{t('recovery.loading', { title })}</strong>
          </section>
        )}
        {snapshot.rendererStatus === 'failed' && (
          <section className="tool-webview-placeholder">
            <RotateCcw aria-hidden="true" />
            <strong>{t('recovery.failed', { title })}</strong>
            <span>{t('recovery.detail')}</span>
            {error && <span className="managed-tool-host__notice--error" role="alert">{error}</span>}
            <button className="primary-button" type="button" disabled={busy !== ''}
              onClick={() => void run(t('busy.reload'), () => api.retryRenderer())}>
              <RotateCcw />{t('action.reload')}
            </button>
          </section>
        )}
        {snapshot.placement === 'detached' && snapshot.rendererStatus === 'ready' && (
          <section className="tool-webview-placeholder managed-tool-host__detached">
            <PanelTopClose aria-hidden="true" />
            <h1>{t('detached.title', { title })}</h1>
            <span>{t('detached.detail')}</span>
            <div>
              <button className="primary-button" type="button" disabled={busy !== ''} onClick={() => void run(t('busy.focus'), async () => {
                await shellToolWindows.focus(toolId)
                return api.getSnapshot()
              })}><LocateFixed />{t('action.focus')}</button>
              <button className="secondary-button" type="button" disabled={busy !== ''} onClick={() => void run(t('busy.dock'), () => api.dock(readBounds()))}>
                <PanelTopClose />{t('action.dock')}
              </button>
            </div>
          </section>
        )}
        {!snapshot.exists && (
          <div className="tool-webview-placeholder">
            <Power />
            <strong>{t('closed.title', { title })}</strong>
            <span>{t('closed.detail')}</span>
          </div>
        )}
      </div>

    </section>
  )
}
