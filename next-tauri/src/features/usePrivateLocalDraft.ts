import { useEffect, useRef } from 'react'
import { useSettings } from './settings/SettingsProvider'
import { privacyAllowsAutomaticPersistence } from '../platform/api/privacy'

export function usePrivateLocalDraft(key: string, value: unknown, delay = 0) {
  const { settings, ready } = useSettings()
  const serialized = JSON.stringify(value)
  const previous = useRef<string | undefined>(undefined)
  useEffect(() => {
    const changed = previous.current !== serialized
    previous.current = serialized
    if (!changed || !ready || settings.privacy.privateMode) return
    let alive = true
    const timer = window.setTimeout(() => {
      void privacyAllowsAutomaticPersistence().then(allowed => {
        if (!alive || !allowed) return
        try { localStorage.setItem(key, serialized) } catch { /* Best effort. */ }
      })
    }, delay)
    return () => { alive = false; window.clearTimeout(timer) }
  }, [key, serialized, ready, settings.privacy.privateMode, delay])
}
