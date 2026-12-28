import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  defaultAppSettings,
  mergeSettings,
  type AppSettings,
  type SettingsPatch
} from '@/shared/contracts/settings'

type SettingsContextValue = {
  settings: AppSettings
  ready: boolean
  updateSettings: (patch: SettingsPatch) => Promise<AppSettings>
}

const SettingsContext = createContext<SettingsContextValue | null>(null)

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState(() => withPrivateMode(defaultAppSettings))
  const [ready, setReady] = useState(false)
  const pendingModeChanges = useRef(0)
  const knownSettings = useRef(false)

  const acceptSettings = useCallback((next: AppSettings) => {
    knownSettings.current = true
    setSettings(pendingModeChanges.current > 0 ? withPrivateMode(next) : next)
    setReady(true)
  }, [])

  useEffect(() => {
    let cancelled = false
    const unsubscribeDrafts = window.mootool.onPrivateDraftsCleared?.(() => {
      // Only automatic tool caches, never Vault documents or settings.
      for (const key of ['mootool.regex.draft', 'mootool.calculator.draft', 'mootool:text-diff:draft', 'mootool.message-board.preferences.v1']) {
        try { localStorage.removeItem(key) } catch { /* Storage unavailable. */ }
      }
    })
    const unsubscribe = window.mootool.onSettingsChange((nextSettings) => {
      if (!cancelled) {
        acceptSettings(nextSettings)
      }
    })

    window.mootool.getSettings()
      .then((nextSettings) => {
        // A newer broadcast may have arrived while this initial read was pending.
        if (!cancelled && !knownSettings.current) acceptSettings(nextSettings)
      })
      .catch(() => {
        // Fail closed: no automatic drafts until a trusted settings snapshot arrives.
      })

    return () => {
      cancelled = true
      unsubscribe()
      unsubscribeDrafts?.()
    }
  }, [acceptSettings])

  const updateSettings = useCallback(async (patch: SettingsPatch) => {
    const changesMode = typeof patch.privacy?.privateMode === 'boolean'
    if (changesMode) pendingModeChanges.current++
    setSettings(current => {
      const next = mergeSettings(current, patch)
      return pendingModeChanges.current > 0 || !knownSettings.current ? withPrivateMode(next) : next
    })
    try {
      const saved = await window.mootool.updateSettings(patch)
      if (changesMode) pendingModeChanges.current--
      acceptSettings(saved)
      return saved
    } catch (error) {
      // Do not re-enable automatic writes until the main process confirms its actual mode.
      if (changesMode) {
        setSettings(withPrivateMode)
        knownSettings.current = false
        setReady(false)
      }
      const restored = await window.mootool.getSettings().catch(() => null)
      if (changesMode) pendingModeChanges.current--
      if (restored) acceptSettings(restored)
      throw error
    }
  }, [acceptSettings])

  const value = useMemo<SettingsContextValue>(() => ({ settings, ready, updateSettings }), [ready, settings, updateSettings])
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>
}

export function useSettings(): SettingsContextValue {
  const context = use(SettingsContext)
  if (!context) {
    throw new Error('useSettings must be used inside SettingsProvider')
  }
  return context
}

function withPrivateMode(settings: AppSettings): AppSettings {
  return { ...settings, privacy: { ...settings.privacy, privateMode: true } }
}
