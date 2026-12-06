import { RefreshCw, TriangleAlert } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '../../app/i18n'
import { useDesktopDialog } from '../../shared/DesktopDialogProvider'
import { installProductUpdate, useProductUpdate } from './productUpdates'
import { renderReleaseNotes } from './releaseNotes'
import './sidebarUpdateAction.css'

export default function SidebarUpdateAction({ onOverlayChange }: {
  onOverlayChange(overlay: { notes: boolean; confirming: boolean }): void
}) {
  const { t } = useI18n()
  const dialog = useDesktopDialog()
  const { phase, result, message } = useProductUpdate()
  const [notesOpen, setNotesOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [position, setPosition] = useState<CSSProperties>({})
  const button = useRef<HTMLButtonElement>(null)
  const hideTimer = useRef<number>(undefined)
  const notesId = useId()
  const notes = useMemo(() => renderReleaseNotes(result?.releaseNotes), [result?.releaseNotes])
  const version = result?.latestVersion ?? ''
  const available = result?.status === 'available' && result.downloadReady && Boolean(version)
  const notesVisible = available && Boolean(notes) && notesOpen && !confirming && phase !== 'installing'

  function positionNotes(): void {
    if (!button.current) return
    const rect = button.current.getBoundingClientRect()
    const width = Math.min(360, Math.max(180, window.innerWidth - rect.right - 28))
    setPosition({
      width,
      left: Math.min(rect.right + 12, window.innerWidth - width - 16),
      bottom: Math.max(16, window.innerHeight - rect.bottom),
      maxHeight: Math.min(420, window.innerHeight - 32)
    })
  }

  function showNotes(): void {
    if (!notes || confirming || phase === 'installing') return
    window.clearTimeout(hideTimer.current)
    positionNotes()
    setNotesOpen(true)
  }

  function hideNotes(): void {
    window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => setNotesOpen(false), 120)
  }

  useEffect(() => () => window.clearTimeout(hideTimer.current), [])
  useEffect(() => () => onOverlayChange({ notes: false, confirming: false }), [onOverlayChange])
  useEffect(() => {
    onOverlayChange({ notes: notesVisible, confirming })
  }, [confirming, notesVisible, onOverlayChange])

  useEffect(() => {
    if (!notesVisible) return
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      event.preventDefault()
      setNotesOpen(false)
    }
    window.addEventListener('resize', positionNotes)
    window.addEventListener('keydown', dismiss)
    return () => {
      window.removeEventListener('resize', positionNotes)
      window.removeEventListener('keydown', dismiss)
    }
  }, [notesVisible])

  if (!available || !version) return null
  const action = t(phase === 'installing' ? 'settings.updateInstalling' : phase === 'installed' ? 'settings.updateRestart' : 'settings.updateInstallRestart')
  const ready = t('settings.updateReady', { version })
  const failure = message?.key === 'settings.updateInstallFailed' || message?.key === 'settings.updateRestartFailed' ? t(message.key) : undefined

  async function install(): Promise<void> {
    window.clearTimeout(hideTimer.current)
    setNotesOpen(false)
    if (phase === 'ready') {
      setConfirming(true)
      try {
        if (await dialog.confirm(t('settings.updateConfirm', { version }))) await installProductUpdate(version)
      } finally {
        setConfirming(false)
      }
    } else if (phase === 'installed') {
      await installProductUpdate(version)
    }
  }

  return (
    <div className="sidebar-update-ready">
      <button
        ref={button}
        className="sidebar-update-action"
        type="button"
        disabled={confirming || phase === 'checking' || phase === 'installing'}
        onMouseEnter={showNotes}
        onMouseLeave={hideNotes}
        onFocus={showNotes}
        onBlur={hideNotes}
        onClick={() => void install()}
        aria-label={`${action} · ${ready}`}
        aria-describedby={notesVisible ? notesId : undefined}
      >
        <RefreshCw size={17} aria-hidden="true" />
        <span><strong>{action}</strong><small>{ready}</small></span>
      </button>
      {failure && <p className="sidebar-update-error" role="alert" title={failure}>
        <TriangleAlert size={14} aria-hidden="true" /><span>{failure}</span>
      </p>}
      {notesVisible && createPortal(
        <aside
          className="sidebar-update-notes"
          id={notesId}
          role="tooltip"
          data-escape-guard
          style={position}
          onMouseEnter={showNotes}
          onMouseLeave={hideNotes}
        >
          <header className="sidebar-update-notes__header">
            <strong>{t('settings.updateWhatsNew')}</strong>
            <span>{ready}</span>
          </header>
          <article className="sidebar-update-notes__body" dangerouslySetInnerHTML={{ __html: notes }} />
        </aside>,
        document.body
      )}
    </div>
  )
}
