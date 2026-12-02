import { listen } from '@tauri-apps/api/event'
import { AlignCenter, AlignLeft, Maximize2, Minimize2, Sparkles, Sun } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocalizedMessages, type LocalizedMessageKey } from '../../app/localizedMessages'
import { nativeDesktopApi } from '../../platform/api/nativeDesktopApi'
import { contentFingerprint } from '../../shared/fingerprint'
import { useSettings } from '../settings/SettingsProvider'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { messageBoardMessages } from './messageBoardMessages'
import './messageBoardWorkspace.css'

type BoardTheme = 'sunbeam' | 'coral' | 'cobalt' | 'forest' | 'paper' | 'midnight'
type BoardAlignment = 'left' | 'center'
type BoardMessageKey = LocalizedMessageKey<typeof messageBoardMessages>

interface BoardPreferences {
  message: string
  theme: BoardTheme
  alignment: BoardAlignment
  size: number
}

const storageKey = 'mootool.message-board.preferences.v1'
const legacyStorageKey = 'mootool-next-tauri.message-board.v1'
const maximumMessageLength = 80
const defaultPreferences: BoardPreferences = {
  message: '',
  theme: 'sunbeam',
  alignment: 'center',
  size: 100
}
const presets: Array<{ messageKey: BoardMessageKey; theme: BoardTheme }> = [
  { messageKey: 'preset.away', theme: 'sunbeam' },
  { messageKey: 'preset.closed', theme: 'coral' },
  { messageKey: 'preset.rest', theme: 'paper' },
  { messageKey: 'preset.busy', theme: 'cobalt' },
  { messageKey: 'preset.meeting', theme: 'forest' },
  { messageKey: 'preset.quiet', theme: 'midnight' },
  { messageKey: 'preset.maintenance', theme: 'cobalt' },
  { messageKey: 'preset.call', theme: 'forest' }
]
const themes: Array<{ id: BoardTheme; labelKey: BoardMessageKey; colors: [string, string] }> = [
  { id: 'sunbeam', labelKey: 'theme.sunbeam', colors: ['#f4ce57', '#183832'] },
  { id: 'coral', labelKey: 'theme.coral', colors: ['#f36b55', '#fff7ec'] },
  { id: 'cobalt', labelKey: 'theme.cobalt', colors: ['#3459d4', '#f3f5ff'] },
  { id: 'forest', labelKey: 'theme.forest', colors: ['#0f4a3a', '#e8f0c2'] },
  { id: 'paper', labelKey: 'theme.paper', colors: ['#efe9dc', '#29241f'] },
  { id: 'midnight', labelKey: 'theme.midnight', colors: ['#151821', '#e8f0ff'] }
]

export function MessageBoardSurface({ active = true }: { active?: boolean }) {
  const { ready } = useSettings()
  const { t } = useLocalizedMessages(messageBoardMessages)
  return ready ? <MessageBoard active={active} /> : <div className="tool-webview-placeholder">{t('host.loading')}</div>
}

function MessageBoard({ active }: { active: boolean }) {
  const { t } = useLocalizedMessages(messageBoardMessages)
  const [preferences, setPreferences] = useState(() => readPreferences(t('preset.away')))
  const { message, theme, alignment, size } = preferences
  const [presentationRequested, setPresenting] = useState(false)
  const presenting = presentationRequested && active
  const [displayAwake, setDisplayAwake] = useState(false)
  const frameRef = useRef<HTMLDivElement>(null)
  const labelRef = useRef<HTMLDivElement>(null)
  const visibleMessage = message.trim() || t('display.empty')
  const { reportError } = useToolSessionReport('message-board', JSON.stringify({
    messageHash: contentFingerprint(message), theme, alignment, size, presenting
  }), `${theme} · ${alignment} · ${message.length}/${maximumMessageLength}`)

  useEffect(() => {
    window.localStorage.setItem(storageKey, JSON.stringify(preferences))
  }, [preferences])

  useLayoutEffect(() => {
    const frame = frameRef.current
    const label = labelRef.current
    if (!frame || !label) return
    const fit = () => fitMessage(frame, label, size)
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(frame)
    return () => observer.disconnect()
  }, [alignment, presenting, size, visibleMessage])

  useEffect(() => {
    if (!active) setPresenting(false)
  }, [active])

  useEffect(() => {
    const exitWhenHidden = () => { if (document.hidden) setPresenting(false) }
    document.addEventListener('visibilitychange', exitWhenHidden)
    let disposed = false
    let stopListening: (() => void) | undefined
    if (window.__TAURI_INTERNALS__) {
      void listen('mootool://message-board-hidden', () => setPresenting(false)).then((unlisten) => {
        if (disposed) unlisten()
        else stopListening = unlisten
      }).catch(() => undefined)
    }
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', exitWhenHidden)
      stopListening?.()
    }
  }, [])

  useEffect(() => {
    if (!presenting) return
    const exitOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      setPresenting(false)
    }
    window.addEventListener('keydown', exitOnEscape, true)
    return () => window.removeEventListener('keydown', exitOnEscape, true)
  }, [presenting])

  useEffect(() => {
    if (!presenting || !window.__TAURI_INTERNALS__) return
    let disposed = false
    void nativeDesktopApi.setDisplaySleepPrevention('message-board-presentation', true)
      .then((status) => { if (!disposed) setDisplayAwake(status.owned) })
      .catch(() => undefined)
    return () => {
      disposed = true
      setDisplayAwake(false)
      void nativeDesktopApi.setDisplaySleepPrevention('message-board-presentation', false).catch(() => undefined)
    }
  }, [presenting])

  function selectPreset(preset: (typeof presets)[number]): void {
    setPreferences((current) => ({ ...current, message: t(preset.messageKey), theme: preset.theme }))
  }

  return (
    <section className={presenting ? 'message-board-tool message-board-tool--presenting' : 'message-board-tool'}>
      <h1 className="visually-hidden">{t('title')}</h1>

      <div className="message-board-workspace">
        <aside className="message-board-controls">
          <section className="message-board-control-section message-board-composer">
            <header data-tauri-drag-region>
              <label htmlFor="message-board-input">{t('content.title')}</label>
              <span data-tauri-drag-region>{message.length}/{maximumMessageLength}</span>
            </header>
            <textarea
              id="message-board-input"
              value={message}
              maxLength={maximumMessageLength}
              rows={3}
              placeholder={t('content.placeholder')}
              onChange={(event) => setPreferences({ ...preferences, message: event.currentTarget.value })}
            />
            <p>{t('content.hint')}</p>
          </section>

          <section className="message-board-control-section">
            <header>
              <h2>{t('presets.title')}</h2>
              <Sparkles size={14} aria-hidden="true" />
            </header>
            <div className="message-board-presets">
              {presets.map((preset) => {
                const label = t(preset.messageKey)
                return (
                  <button
                    className={message === label ? 'message-board-preset message-board-preset--active' : 'message-board-preset'}
                    type="button"
                    key={preset.messageKey}
                    onClick={() => selectPreset(preset)}
                  >
                    <span className={`message-board-preset__dot message-board-preset__dot--${preset.theme}`} />
                    {label}
                  </button>
                )
              })}
            </div>
          </section>

          <section className="message-board-control-section">
            <header><h2>{t('style.title')}</h2></header>
            <div className="message-board-themes">
              {themes.map((item) => (
                <button
                  className={theme === item.id ? 'message-board-theme message-board-theme--active' : 'message-board-theme'}
                  type="button"
                  aria-label={t(item.labelKey)}
                  aria-pressed={theme === item.id}
                  key={item.id}
                  onClick={() => setPreferences((current) => ({ ...current, theme: item.id }))}
                >
                  <span style={{ background: item.colors[0] }} />
                  <span style={{ background: item.colors[1] }} />
                </button>
              ))}
            </div>

            <div className="message-board-format-row">
              <label htmlFor="message-board-size">
                <span>{t('size.label')}</span>
                <output>{size}%</output>
              </label>
              <input
                id="message-board-size"
                type="range"
                min="70"
                max="130"
                step="5"
                value={size}
                onChange={(event) => setPreferences({ ...preferences, size: Number(event.currentTarget.value) })}
              />
              <div className="message-board-alignment" role="group" aria-label={t('align.label')}>
                <button
                  type="button"
                  className={alignment === 'left' ? 'message-board-alignment__active' : ''}
                  aria-label={t('align.left')}
                  aria-pressed={alignment === 'left'}
                  onClick={() => setPreferences((current) => ({ ...current, alignment: 'left' }))}
                >
                  <AlignLeft size={15} />
                </button>
                <button
                  type="button"
                  className={alignment === 'center' ? 'message-board-alignment__active' : ''}
                  aria-label={t('align.center')}
                  aria-pressed={alignment === 'center'}
                  onClick={() => setPreferences((current) => ({ ...current, alignment: 'center' }))}
                >
                  <AlignCenter size={15} />
                </button>
              </div>
            </div>
          </section>
        </aside>

        <main className={`message-board-stage message-board-stage--${theme} message-board-stage--${alignment}`}
          onDoubleClick={presenting ? () => setPresenting(false) : undefined} data-tauri-drag-region={presenting ? undefined : true}>
          <div className="message-board-stage__orb message-board-stage__orb--one" />
          <div className="message-board-stage__orb message-board-stage__orb--two" />
          <header className="message-board-stage__header" data-tauri-drag-region={presenting ? undefined : true}>
            <span><i />{t('stage.badge')}</span>
            <div className="message-board-stage__drag-zone" aria-hidden="true" data-tauri-drag-region={presenting ? undefined : true} />
            <div className="message-board-stage__actions">
              {displayAwake ? (
                <small className="message-board-stage__awake" role="status">
                  <Sun size={12} aria-hidden="true" />{t('display.awake')}
                </small>
              ) : <small>{t('stage.badgeEnglish')}</small>}
              {!presenting && (
                <button className="message-board-stage__display" type="button" onClick={() => setPresenting(true)}>
                  <Maximize2 size={15} />{t('action.start')}
                </button>
              )}
            </div>
          </header>
          <div className="message-board-stage__message-frame" ref={frameRef}>
            <div className="message-board-stage__message" ref={labelRef}>{visibleMessage}</div>
          </div>
          <footer>
            <span>{t('stage.footer')}</span>
            <i />
          </footer>
          {presenting && (
            <button className="message-board-stage__exit glass-control" type="button" aria-label={t('action.exit')} onClick={() => setPresenting(false)}>
              <Minimize2 size={15} />{t('action.exitHint')}
            </button>
          )}
        </main>
      </div>
      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
    </section>
  )
}

function fitMessage(frame: HTMLElement, label: HTMLElement, size: number): void {
  const availableHeight = frame.clientHeight
  const availableWidth = frame.clientWidth
  if (availableHeight <= 0 || availableWidth <= 0) return
  let low = 26
  let high = Math.max(low, Math.min(280, Math.round(availableHeight * 0.72 * size / 100)))
  while (low < high) {
    const candidate = Math.ceil((low + high) / 2)
    label.style.fontSize = `${candidate}px`
    if (label.scrollHeight <= availableHeight && label.scrollWidth <= availableWidth) low = candidate
    else high = candidate - 1
  }
  label.style.fontSize = `${low}px`
}

function readPreferences(fallbackMessage: string): BoardPreferences {
  const fallback: BoardPreferences = { ...defaultPreferences, message: fallbackMessage }
  try {
    const stored = window.localStorage.getItem(storageKey) ?? window.localStorage.getItem(legacyStorageKey)
    const value = JSON.parse(stored ?? '') as Partial<BoardPreferences>
    return {
      message: typeof value.message === 'string' ? value.message.slice(0, maximumMessageLength) : fallback.message,
      theme: themes.some((item) => item.id === value.theme) ? value.theme as BoardTheme : fallback.theme,
      alignment: value.alignment === 'left' || value.alignment === 'center' ? value.alignment : fallback.alignment,
      size: typeof value.size === 'number' && Number.isFinite(value.size) ? Math.min(130, Math.max(70, value.size)) : fallback.size
    }
  } catch {
    return fallback
  }
}

