import { useEffect, useRef } from 'react'
import { useSettings } from '@/features/settings/SettingsProvider'

/**
 * Persist only actual public-mode edits, never a private draft merely because
 * the user leaves private mode. The caller's data remains available in memory.
 * Delayed writes are cancelled by mode changes before hitting storage.
 */
export function usePrivateDraftPersistence<T>(value: T, persist: (current: T) => void, debounceMs: number, enabled = true): void {
  const { settings, ready } = useSettings()
  const last = useRef(JSON.stringify(value))
  const pending = useRef(false)
  const latestPersist = useRef(persist)
  latestPersist.current = persist
  const serialized = JSON.stringify(value)
  useEffect(() => {
    const changed = serialized !== last.current
    last.current = serialized
    if (!ready || settings.privacy.privateMode) {
      pending.current = false
      return
    }
    if (changed) pending.current = true
    if (!enabled || !pending.current) return
    const timer = window.setTimeout(() => {
      pending.current = false
      latestPersist.current(JSON.parse(serialized) as T)
    }, debounceMs)
    return () => window.clearTimeout(timer)
  }, [serialized, ready, settings.privacy.privateMode, enabled, debounceMs])
}
