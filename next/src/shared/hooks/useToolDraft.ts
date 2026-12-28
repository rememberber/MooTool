import { useSettings } from '@/features/settings/SettingsProvider'
import { usePrivateDraftPersistence } from './usePrivateDraftPersistence'
import { useEffect, useRef, useState, type SetStateAction } from 'react'

/** A local write-through cache also preserves edits made while the database is loading. */
export function useToolDraft<T extends object>(kind: 'regex' | 'calculator', defaults: T) {
  const key = `mootool.${kind}.draft`
  const initial = useRef(defaults)
  const readLocal = () => {
    try { return JSON.parse(localStorage.getItem(key) ?? 'null') } catch { return null }
  }
  const [draft, setDraft] = useState<T>(() => mergeDraft(initial.current, readLocal()))
  const [ready, setReady] = useState(false)
  const { ready: settingsReady, settings } = useSettings()
  const persistenceAllowed = useRef(false)
  persistenceAllowed.current = settingsReady && !settings.privacy.privateMode
  const [confirmed, setConfirmed] = useState<{ value: string; revision: number } | null>(null)
  const revision = useRef(0)
  useEffect(() => {
    let alive = true
    const version = revision.current
    void window.mootool.getToolDraft(kind).then(value => {
      if (alive && revision.current === version) setDraft(mergeDraft(initial.current, readLocal() ?? (value ? JSON.parse(value) : null)))
    }).catch(() => undefined).finally(() => { if (alive) setReady(true) })
    return () => { alive = false }
  }, [kind])
  useEffect(() => {
    if (!persistenceAllowed.current) setConfirmed(null)
  }, [settingsReady, settings.privacy.privateMode])
  useEffect(() => window.mootool.onPrivateDraftsCleared?.(() => { revision.current++; setConfirmed(null) }), [])
  usePrivateDraftPersistence(draft, (next) => {
    if (!ready) return
    const value = JSON.stringify(next)
    try { localStorage.setItem(key, value) } catch { /* Database persistence remains available. */ }
    const version = revision.current
    void window.mootool.saveToolDraft(kind, value).then(saved => {
      if (saved === true && persistenceAllowed.current && revision.current === version) {
        setConfirmed({ value, revision: version })
      }
    }).catch(() => undefined)
  }, 0, ready)

  function setField<K extends keyof T>(field: K, action: SetStateAction<T[K]>) {
    revision.current++
    setDraft(current => {
      const value = typeof action === 'function' ? (action as (previous: T[K]) => T[K])(current[field]) : action
      const next = { ...current, [field]: value }
      if (settingsReady && !settings.privacy.privateMode) {
        try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* Database persistence remains available. */ }
      }
      return next
    })
  }
  const canReleaseDraft = () => persistenceAllowed.current && ready
    && (revision.current === 0 || (confirmed?.value === JSON.stringify(draft) && confirmed?.revision === revision.current))
  return { draft, setField, canReleaseDraft }
}

export function mergeDraft<T extends object>(defaults: T, value: unknown): T {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaults
  const result = { ...defaults }
  for (const key of Object.keys(defaults) as (keyof T)[]) {
    const saved = (value as T)[key]
    const fallback = defaults[key]
    if (Array.isArray(fallback)) {
      if (Array.isArray(saved) && saved.every(item => typeof item === 'string')) result[key] = saved
    } else if (fallback && typeof fallback === 'object') result[key] = mergeDraft(fallback, saved) as T[keyof T]
    else if (typeof saved === typeof fallback) result[key] = saved
  }
  return result
}
