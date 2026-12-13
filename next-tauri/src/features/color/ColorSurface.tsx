import { ArrowLeftRight, BookMarked, Copy, Eye, History, Palette, Star } from 'lucide-react'
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { localDataApi } from '../../platform/api/localDataApi'
import { nativeDesktopApi } from '../../platform/api/nativeDesktopApi'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { errorMessage } from '../../shared/errors'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { FuncHistoryDialog } from '../history/FuncHistoryDialog'
import { useOperationHistory } from '../history/useOperationHistory'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import { ColorFavoritesDialog } from './ColorFavoritesDialog'
import {
  applyColorOperation,
  colorPreviewText,
  colorThemes,
  formatColor,
  parseFavoriteColor,
  parseHexColor,
  standardColors,
  type ColorFormat,
  type ColorOperation,
  type ColorThemeId
} from './colorTools'
import { colorMessages } from './colorMessages'
import './colorWorkspace.css'

const operations: readonly ColorOperation[] = ['invert', 'intersect', 'add', 'difference', 'average']

export function ColorSurface() {
  const { t } = useLocalizedMessages(colorMessages)
  const [primary, setPrimary] = useState('#DE8F7D')
  const [secondary, setSecondary] = useState('#4F83CC')
  const [format, setFormat] = useState<ColorFormat>('HEX_UPPER')
  const [code, setCode] = useState(primary)
  const [themeId, setThemeId] = useState<ColorThemeId>('default')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [favoriteMode, setFavoriteMode] = useState<'save' | 'manage' | null>(null)
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>()
  const [sampling, setSampling] = useState(false)
  const noticeTimer = useRef<number>(undefined)
  const parsed = useMemo(() => parseHexColor(primary), [primary])
  const selectedTheme = colorThemes.find((theme) => theme.id === themeId) ?? colorThemes[0]
  const digest = JSON.stringify({ primary, secondary, themeId, format })
  const { reportError } = useToolSessionReport('color', digest, `${primary} / ${secondary}`)
  const recordOperation = useOperationHistory('color')

  useEffect(() => () => window.clearTimeout(noticeTimer.current), [])

  function showNotice(message: string, error = false): void {
    window.clearTimeout(noticeTimer.current)
    setNotice({ message, error })
    noticeTimer.current = window.setTimeout(() => setNotice(undefined), 3000)
  }

  function changePrimary(value: string): void {
    setPrimary(value)
    setCode(formatColor(parseHexColor(value), format))
  }

  function remember(summary: string, input: string, output: string, operation = summary): void {
    void localDataApi.saveFuncHistory({
      funcType: 'colorBoard', summary, inputText: input, outputText: output, extraData: operation
    }).catch((cause: unknown) => showNotice(errorMessage(cause, 'color.history.save'), true))
    recordOperation(summary, output, 'success', {
      inputText: input, outputText: output, metadata: { operation, secondary }
    })
  }

  function selectColor(value: string, asSecondary = false, summary = t('history.select')): void {
    try {
      const hex = parseFavoriteColor(value)
      if (asSecondary) {
        setSecondary(hex)
        return
      }
      changePrimary(hex)
      setNotice(undefined)
      remember(summary, primary, hex)
    } catch {
      showNotice(t('favorite.invalidColor'), true)
    }
  }

  useOperationRestore('color', (entry) => {
    const [value, swappedComparison] = (entry.outputText || entry.inputText).match(/#[0-9a-f]{6}/gi) ?? []
    if (!value) return
    const metadata = parseOperationMetadata(entry)
    let comparison = swappedComparison ?? metadata.secondary
    if (typeof comparison !== 'string') {
      try { comparison = JSON.parse(entry.inputText)?.contrastHex } catch { /* Legacy rows may contain plain text. */ }
    }
    changePrimary(value.toUpperCase())
    if (typeof comparison === 'string' && /^#[0-9a-f]{6}$/i.test(comparison)) setSecondary(comparison.toUpperCase())
    setNotice(undefined)
  })

  function changeFormat(next: ColorFormat): void {
    setFormat(next)
    setCode(formatColor(parsed, next))
    setNotice(undefined)
  }

  function runOperation(operation: ColorOperation): void {
    const output = formatColor(applyColorOperation(operation, parsed, parseHexColor(secondary)), 'HEX_UPPER')
    changePrimary(output)
    setNotice(undefined)
    remember(t(`operation.${operation}`), `${primary} / ${secondary}`, output, operation)
  }

  function swap(): void {
    changePrimary(secondary)
    setSecondary(primary)
    setNotice(undefined)
    remember(t('operation.swap'), `${primary} / ${secondary}`, `${secondary} / ${primary}`, 'swap')
  }

  async function copyCode(): Promise<void> {
    try {
      await clipboardApi.writeText(code)
      showNotice(t('notice.copied', { value: code }))
    } catch {
      showNotice(t('error.copy'), true)
    }
  }

  const applyPendingColor = useEffectEvent((value: string) => selectColor(value, false, t('history.picker')))
  useEffect(() => {
    if (!window.__TAURI_INTERNALS__) return
    let cancelled = false
    let unsubscribe: (() => void) | undefined
    async function consume() {
      const color = await nativeDesktopApi.takePendingColor()
      if (color && !cancelled) applyPendingColor(color)
    }
    void import('@tauri-apps/api/event').then(({ listen }) => listen('mootool://screen-color-picked', () => {
      if (!cancelled) void consume().catch(() => undefined)
    })).then((stop) => {
      if (cancelled) stop()
      else {
        unsubscribe = stop
        void consume().catch(() => undefined)
      }
    }).catch(() => undefined)
    return () => { cancelled = true; unsubscribe?.() }
  }, [])

  async function pickScreenColor(): Promise<void> {
    if (sampling) return
    setSampling(true)
    try {
      let value: string | null
      if (window.__TAURI_INTERNALS__) {
        value = await nativeDesktopApi.pickScreenColor()
      } else {
        const EyeDropper = (window as typeof window & {
          EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> }
        }).EyeDropper
        if (!EyeDropper) {
          showNotice(t('error.eyeDropper'), true)
          return
        }
        value = (await new EyeDropper().open()).sRGBHex
      }
      if (value) selectColor(value, false, t('history.picker'))
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'AbortError')) {
        showNotice(errorMessage(cause, 'color.pick-screen'), true)
      }
    } finally {
      setSampling(false)
    }
  }

  return (
    <main className="utility-workbench color-workbench">
      <h1 className="visually-hidden">{t('title')}</h1>
      <div className="color-toolbar" data-tauri-drag-region>
        <button className="toolbar-button" type="button" disabled={sampling} onClick={() => void pickScreenColor()}>
          <Eye size={14} />{t('action.pickScreen')}
        </button>
        <label className="color-native-input">
          <span>{t('picker.label')}</span>
          <input type="color" value={primary} onChange={(event) => selectColor(event.target.value, false, t('history.freePick'))} />
        </label>
        <label className="color-format-input">
          <span>{t('picker.format')}</span>
          <select value={format} onChange={(event) => changeFormat(event.target.value as ColorFormat)}>
            <option value="HEX_UPPER">HTML</option><option value="HEX_LOWER">html</option><option value="RGB">RGB</option>
          </select>
        </label>
        <label className="color-code-input">
          <span>{t('picker.code')}</span>
          <input value={code} spellCheck={false} onChange={(event) => setCode(event.target.value)} onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) selectColor(code, false, t('history.input'))
          }} />
        </label>
        <button className="toolbar-button color-copy-button" type="button" aria-label={t('action.copy')} onClick={() => void copyCode()}><Copy size={14} /></button>
        <span className="color-toolbar-spacer" data-tauri-drag-region />
        <button className="toolbar-button" type="button" onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true })
          setFavoriteMode('save')
        }}><Star size={14} />{t('action.favorite')}</button>
        <button className="toolbar-button" type="button" onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true })
          setFavoriteMode('manage')
        }}><BookMarked size={14} />{t('action.favorites')}</button>
        <button className="toolbar-button" type="button" onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true })
          setHistoryOpen(true)
        }}><History size={14} />{t('action.history')}</button>
      </div>
      <ResizableColumns id="color-board" className="color-board-layout" overlayDivider
        initialPrimary={0.34} defaultSizes={[0.34, 0.66]} minPrimary={240} minSecondary={420}>
        <section className="color-current-panel" aria-label={t('picker.current')}>
          <div className="color-preview" style={{ background: primary, color: colorPreviewText(parsed) }}>
            <span>{t('picker.current')}</span><strong>{primary}</strong><small>{formatColor(parsed, 'RGB')}</small>
          </div>
          <div className="color-compare-row">
            <span>{t('picker.compare')}</span>
            <label className="color-chip color-chip--large" style={{ background: secondary }}>
              <input type="color" value={secondary} aria-label={t('picker.compare')} onChange={(event) => selectColor(event.target.value, true)} />
            </label>
            <code>{secondary}</code>
            <button className="toolbar-button" type="button" onClick={swap}><ArrowLeftRight size={14} />{t('operation.swap')}</button>
          </div>
          <div className="color-operations">
            {operations.map((operation) => <button className="toolbar-button" type="button" key={operation} onClick={() => runOperation(operation)}>
              {t(`operation.${operation}`)}
            </button>)}
          </div>
        </section>
        <section className="color-palette-panel">
          <header><h2>{t('library.title')}</h2><label><Palette size={14} />
            <select aria-label={t('library.theme')} value={themeId} onChange={(event) => setThemeId(event.target.value as ColorThemeId)}>
              {colorThemes.map((theme) => <option key={theme.id} value={theme.id}>{t(`theme.${theme.id}`)}</option>)}
            </select>
          </label></header>
          <div className="theme-main-colors">{selectedTheme.main.map((value) => <ColorChip key={value} value={value} onSelect={selectColor} />)}</div>
          <div className="theme-shade-grid">{selectedTheme.shades.map((column, index) => (
            <div className="theme-shade-column" key={index}>{column.map((value, row) => (
              <ColorChip key={`${row}-${value}`} value={value} onSelect={selectColor} />
            ))}</div>
          ))}</div>
          <h2>{t('library.standard')}</h2>
          <div className="standard-colors">{standardColors.map((value) => <ColorChip key={value} value={value} onSelect={selectColor} />)}</div>
          <p className="color-shift-hint">{t('library.hint')}</p>
        </section>
      </ResizableColumns>
      {notice && <div className="color-notice" role={notice.error ? 'alert' : 'status'}>{notice.message}</div>}
      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
      <ColorFavoritesDialog color={primary} mode={favoriteMode} onClose={() => setFavoriteMode(null)}
        onSaved={() => showNotice(t('favorite.saved'))} onApply={(value) => selectColor(value, false, t('history.favorites'))} />
      {historyOpen && <FuncHistoryDialog funcType="colorBoard" onClose={() => setHistoryOpen(false)} onApply={(record) => {
        const color = (record.outputText || record.inputText).match(/#[0-9a-f]{6}/i)?.[0]
        if (color) selectColor(color, false, record.summary)
        setHistoryOpen(false)
      }} />}
    </main>
  )
}

function ColorChip({ value, onSelect }: { value: string; onSelect(value: string, asSecondary: boolean): void }) {
  return <button className="color-chip" type="button" aria-label={value} title={value} style={{ background: value }}
    onClick={(event) => onSelect(value, event.shiftKey)} />
}
