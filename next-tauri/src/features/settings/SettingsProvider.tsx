import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren
} from 'react'
import { getDataWorkspace, onDatabaseRestored, type DataWorkspace } from '../../platform/api/dataWorkspace'
import { settingsApi } from '../../platform/api/settingsApi'
import {
  defaultAppSettings,
  type AppSettings,
  type SettingsApi
} from '../../platform/contracts/settings'
import { errorMessage } from '../../shared/errors'
import { configureVaultCheckpoints } from './vaultCheckpoints'
import { accentPresets, resolveTheme } from './appearance'
import { cssFontFamily } from '../../shared/fonts/systemFonts'
import { useWindowMaterial } from './useWindowMaterial'
import type { WindowMaterialStatus } from '../../platform/contracts/windowMaterial'

interface SettingsContextValue {
  workspace: DataWorkspace | undefined
  materialStatus: WindowMaterialStatus | null
  settings: AppSettings
  ready: boolean
  error: string
  save(next: AppSettings | ((current: AppSettings) => AppSettings)): Promise<AppSettings>
  updateCommandPalette: SettingsApi['updateCommandPalette']
  reset(): Promise<AppSettings>
}

const SettingsContext = createContext<SettingsContextValue | undefined>(undefined)

export function SettingsProvider({ children }: PropsWithChildren) {
  const [settings, setSettings] = useState(defaultAppSettings)
  const [workspace, setWorkspace] = useState<DataWorkspace>()
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const settingsRef = useRef(settings)
  const pendingWrite = useRef<Promise<unknown>>(Promise.resolve())

  const accept = useCallback((next: AppSettings) => {
    settingsRef.current = next
    setSettings(next)
    setReady(true)
    setError('')
  }, [])

  useEffect(() => {
    let unlisten: (() => void) | undefined
    let cancelled = false
    void settingsApi.get()
      .then((next) => {
        if (!cancelled) accept(next)
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setReady(true)
          setError(errorMessage(cause))
        }
      })
    void settingsApi.subscribe((next) => {
      if (!cancelled && next.revision >= settingsRef.current.revision) accept(next)
    }).then((dispose) => {
      if (cancelled) dispose()
      else unlisten = dispose
    }).catch((cause: unknown) => {
      if (!cancelled) setError(errorMessage(cause))
    })
    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [accept])

  useEffect(() => {
    if (!ready) return
    let disposed = false
    let version = 0
    const refresh = () => {
      const request = ++version
      void getDataWorkspace(settings.data.directory).then(next => {
        if (!disposed && request === version) setWorkspace(next)
      }).catch(cause => {
        if (!disposed && request === version) setError(errorMessage(cause))
      })
    }
    const subscription = onDatabaseRestored(refresh)
    void subscription.catch(cause => {
      if (!disposed) setError(errorMessage(cause))
    }).finally(() => { if (!disposed) refresh() })
    return () => {
      disposed = true
      void subscription.then(stop => stop()).catch(() => undefined)
    }
  }, [ready, settings.data.directory])

  useEffect(() => applyDocumentAppearance(settings), [settings])

  const enqueueWrite = useCallback((operation: () => Promise<AppSettings>) => {
    const next = pendingWrite.current.then(operation)
    pendingWrite.current = next.catch(() => undefined)
    return next
  }, [])

  const save = useCallback((
    next: AppSettings | ((current: AppSettings) => AppSettings)
  ) => enqueueWrite(async () => {
    const candidate = typeof next === 'function' ? next(settingsRef.current) : next
    try {
      const saved = await settingsApi.update(candidate)
      if (saved.revision >= settingsRef.current.revision) accept(saved)
      return saved
    } catch (cause) {
      const message = errorMessage(cause)
      setError(message)
      throw new Error(message)
    }
  }), [accept, enqueueWrite])

  const updateCommandPalette = useCallback<SettingsApi['updateCommandPalette']>((operation, legacy) =>
    enqueueWrite(async () => {
      const saved = await settingsApi.updateCommandPalette(operation, legacy)
      if (saved.revision >= settingsRef.current.revision) accept(saved)
      return saved
    }), [accept, enqueueWrite])

  const reset = useCallback(() => enqueueWrite(async () => {
    try {
      const saved = await settingsApi.reset()
      accept(saved)
      return saved
    } catch (cause) {
      const message = errorMessage(cause)
      setError(message)
      throw new Error(message)
    }
  }), [accept, enqueueWrite])

  useEffect(() => {
    if (!ready) return
    configureVaultCheckpoints(settings)
  }, [ready, settings])

  const materialStatus = useWindowMaterial(ready, settings.appearance.windowMaterial)
  const value = useMemo<SettingsContextValue>(() => ({
    materialStatus,
    workspace,
    settings,
    ready,
    error,
    save,
    updateCommandPalette,
    reset
  }), [error, materialStatus, ready, reset, save, settings, updateCommandPalette, workspace])

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
}

export function useSettings(): SettingsContextValue {
  const value = useContext(SettingsContext)
  if (!value) throw new Error('useSettings must be used inside SettingsProvider')
  return value
}

function applyDocumentAppearance(settings: AppSettings): () => void {
  const root = document.documentElement
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  const applyTheme = () => {
    const resolved = resolveTheme(settings.appearance.theme, media.matches)
    const accent = accentPresets[settings.appearance.accentColor]
    const fontSize = Math.min(18, Math.max(12, settings.appearance.fontSize || 13))
    root.dataset.theme = resolved
    root.dataset.accent = settings.appearance.accentColor
    root.dataset.controlMaterial = settings.appearance.windowMaterial === 'solid' ? 'solid' : 'glass'
    root.dataset.interfaceStyle = settings.appearance.interfaceStyle
    root.lang = settings.general.language
    root.style.colorScheme = resolved
    root.style.setProperty('--accent', accent.value)
    root.style.setProperty('--accent-strong', accent.strong)
    root.style.setProperty('--accent-contrast', accent.contrast)
    root.style.setProperty('--app-font-size', `${fontSize}px`)
    root.style.setProperty('--json-editor-font-size', `${settings.editor.jsonFontSize}px`)
    root.style.setProperty('--quick-note-editor-font-size', `${settings.editor.quickNoteFontSize}px`)
    root.style.setProperty('--json-editor-font-family', cssFontFamily(settings.editor.jsonFontName))
    root.style.setProperty('--quick-note-editor-font-family', cssFontFamily(settings.editor.quickNoteFontName))
    root.style.setProperty('--app-font-family', settings.appearance.fontFamily)
    if (window.__TAURI_INTERNALS__) {
      void import('@tauri-apps/api/window')
        .then(({ getCurrentWindow }) => getCurrentWindow().setTheme(resolved))
        .catch(() => undefined)
    }
  }
  applyTheme()
  media.addEventListener('change', applyTheme)
  return () => media.removeEventListener('change', applyTheme)
}
