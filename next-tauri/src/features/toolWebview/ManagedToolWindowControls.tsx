import { invoke } from '../../platform/api/toolCacheGuard'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { PanelTopClose, PanelTopOpen } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { useI18n } from '../../app/i18n'
import { toolCatalog } from '../../app/toolCatalog'
import { useWorkspaceShortcuts } from '../../app/workspaceShortcuts'
import { openWorkspaceShortcut } from '../../platform/api/desktopApi'
import { subscribeToolPlacement } from '../../platform/api/toolWindowApi'
import type { ToolWebviewSnapshot } from '../../platform/contracts/toolWebview'
import { errorMessage } from '../../shared/errors'
import { Tooltip } from '../../shared/components/Tooltip'
import { useToast } from '../../shared/ToastProvider'
import { toolWebviewMessages } from './toolWebviewMessages'

export function ManagedToolWindowControls({ surface }: { surface: string }) {
  if (getCurrentWebview().label !== `tool-${surface}`) return null
  return <WindowControls surface={surface} />
}

function WindowControls({ surface }: { surface: string }) {
  const { t } = useLocalizedMessages(toolWebviewMessages)
  const { t: common, toolTitle } = useI18n()
  const tool = toolCatalog.find(item => item.id === surface)
  const title = tool && toolTitle(tool)
  const showToast = useToast()
  const [detached, setDetached] = useState(false)
  const [busy, setBusy] = useState(false)
  const [menu, setMenu] = useState(false)
  const slot = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const placementRevision = useRef(0)

  function reportWindowError(cause: unknown) {
    showToast({ tone: 'error', message: errorMessage(cause, 'tool.window.action') })
  }

  useWorkspaceShortcuts((shortcut) => {
    void openWorkspaceShortcut(shortcut).catch(reportWindowError)
  })

  useEffect(() => {
    let disposed = false
    let stop: (() => void) | undefined
    const refresh = () => {
      const revision = ++placementRevision.current
      void invoke<ToolWebviewSnapshot>('get_tool_webview_snapshot', { toolId: surface }).then((snapshot) => {
        if (!disposed && revision === placementRevision.current) setDetached(snapshot.placement === 'detached')
      }).catch(() => undefined)
    }
    refresh()
    void subscribeToolPlacement(({ toolId, placement }) => {
      if (disposed || toolId !== surface) return
      placementRevision.current++
      setDetached(placement === 'detached')
    }).then((unsubscribe) => {
      if (disposed) unsubscribe()
      else stop = unsubscribe
    }).catch(() => undefined)
    window.addEventListener('focus', refresh)
    return () => {
      disposed = true
      stop?.()
      window.removeEventListener('focus', refresh)
    }
  }, [surface])

  useEffect(() => {
    if (!menu) return
    const outside = (event: Event) => {
      if (!slot.current?.contains(event.target as Node)) setMenu(false)
    }
    const dismiss = () => setMenu(false)
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    window.addEventListener('blur', dismiss)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('blur', dismiss)
    }
  }, [menu])

  useEffect(() => {
    if (!detached || !title) return
    void invoke('set_own_tool_window_title', { title }).catch(cause => errorMessage(cause, 'tool.window.title'))
  }, [detached, title])

  async function toggle(): Promise<void> {
    setBusy(true)
    try {
      const snapshot = await invoke<ToolWebviewSnapshot>('toggle_own_tool_webview')
      placementRevision.current++
      setDetached(snapshot.placement === 'detached')
    } catch (cause) {
      reportWindowError(cause)
    } finally {
      setBusy(false)
    }
  }

  const label = t(detached ? 'action.dock' : 'action.detach')
  const Icon = detached ? PanelTopClose : PanelTopOpen
  return (
    <div ref={slot} className="tool-window-toggle-slot">
      <Tooltip content={label} side="left">
        <button ref={trigger} className="toolbar-button tool-window-toggle glass-control" type="button" disabled={busy}
          aria-label={label} aria-haspopup="menu" aria-expanded={menu}
          onClick={(event) => { event.currentTarget.blur(); setMenu(false); void toggle() }}
          onContextMenu={(event) => { event.preventDefault(); setMenu((open) => !open) }}>
          <Icon size={16} aria-hidden="true" />
        </button>
      </Tooltip>
      {menu && <div className="tool-window-toggle-menu" role="menu" onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          setMenu(false)
          trigger.current?.focus({ preventScroll: true })
        }
      }}>
        <button autoFocus type="button" className="toolbar-button" role="menuitem" onClick={() => {
          setMenu(false)
          void invoke('close_own_tool_webview').catch(reportWindowError)
        }}>{common('settings.close')}</button>
      </div>}
    </div>
  )
}
