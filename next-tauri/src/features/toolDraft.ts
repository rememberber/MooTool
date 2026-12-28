import { useEffect, useLayoutEffect, useRef, useState, type SetStateAction } from 'react'
import { privacyAllowsAutomaticPersistence } from '../platform/api/privacy'
import { draftKey } from '../platform/api/dataWorkspace'
import type { LocalDataApi } from '../platform/contracts/localData'
import { useSettings } from './settings/SettingsProvider'
import { useWorkspaceData } from './settings/useWorkspaceData'
import { useProductImportRevision } from '../platform/api/useProductImportRevision'

export type ToolDraftKind = 'regex' | 'calculator'

function readObject(raw: string | null): object | undefined {
  if (!raw) return
  try {
    const value: unknown = JSON.parse(raw)
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch { /* A malformed local copy can be recovered from SQLite. */ }
}

function readLocal(key: string): object | undefined {
  try {
    return readObject(window.localStorage.getItem(key))
  } catch {
    return undefined
  }
}

// Keep writes ordered across tool remounts. Only the most recent edit needs to
// follow an outstanding write, even when the editor produces many changes.
const pending = new Map<string, string>()
async function saveLatest(key: string, kind: ToolDraftKind, value: string, localDataApi: LocalDataApi): Promise<void> {
  const writing = pending.has(key)
  pending.set(key, value)
  if (writing) return
  while (true) {
    const latest = pending.get(key)!
    try {
      if (await privacyAllowsAutomaticPersistence()) await localDataApi.saveToolDraft(kind, latest)
    } catch { /* Keep the local copy and allow the next edit to retry. */ }
    if (latest === pending.get(key)) {
      pending.delete(key)
      return
    }
  }
}

export function useStoredToolDraft<T extends object>(kind: ToolDraftKind, normalize: (value: unknown) => T) {
  const localDataApi = useWorkspaceData()
  const { workspace, settings, ready: settingsReady } = useSettings()
  const key = draftKey(kind, workspace!.key)
  const [initial] = useState(() => readObject(pending.get(key) ?? null) ?? readLocal(key))
  // Pre-1.0 builds had just one local cache. Only use it as a fallback
  // for the original default database, never for restored or custom data.
  const [legacy] = useState(() => !initial && !settings.data.directory && !workspace!.restored && workspace!.key
    ? readLocal(draftKey(kind, '')) : undefined)
  const [draft, setDraft] = useState(() => normalize(initial))
  const [ready, setReady] = useState(Boolean(initial))
  const edited = useRef(false)
  const importRevision = useProductImportRevision()
  const restored = useRef(false)
  const previousDraft = useRef<T | undefined>(undefined)

  useEffect(() => {
    if (initial || edited.current || restored.current) return
    let alive = true
    void localDataApi.getToolDraft(kind).then(raw => {
      if (!alive || edited.current) return
      const saved = readLocal(key) ?? readObject(raw) ?? legacy
      if (saved && saved === legacy) edited.current = true
      if (!saved) return
      restored.current = true
      setDraft(normalize(saved))
    }).catch(() => {
      // Leave the editor untouched. A subsequent import can retry the read.
    }).finally(() => {
      if (alive) setReady(true)
    })
    return () => { alive = false }
  }, [importRevision, key, kind, initial, legacy, localDataApi, normalize])

  useLayoutEffect(() => {
    const changed = previousDraft.current !== draft
    previousDraft.current = draft
    if (!changed || !settingsReady || settings.privacy.privateMode) return
    // Example content must not reserve a SQLite row and block a later import.
    if (!edited.current && !initial && !restored.current) return
    const value = JSON.stringify(draft)
    let alive = true
    void privacyAllowsAutomaticPersistence().then(allowed => {
      if (!alive || !allowed) return
      try { window.localStorage.setItem(key, value) } catch { /* SQLite can still store the draft when WebView storage is full. */ }
      if (edited.current || initial) void saveLatest(key, kind, value, localDataApi)
    })
    return () => { alive = false }
  }, [draft, initial, key, kind, localDataApi, settingsReady, settings.privacy.privateMode])

  function update(action: SetStateAction<T>) {
    edited.current = true
    setDraft(action)
    setReady(true)
  }

  function setField<K extends keyof T>(key: K, value: T[K]) {
    update(current => ({ ...current, [key]: value }))
  }

  return { draft, ready, update, setField }
}
