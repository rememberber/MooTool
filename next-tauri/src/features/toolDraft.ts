import { useEffect, useLayoutEffect, useRef, useState, type SetStateAction } from 'react'
import { localDataApi } from '../platform/api/localDataApi'
import { useProductImportRevision } from '../platform/api/useProductImportRevision'

export type ToolDraftKind = 'regex' | 'calculator'

function readObject(raw: string | null): object | undefined {
  if (!raw) return
  try {
    const value: unknown = JSON.parse(raw)
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch { /* A malformed local copy can be recovered from SQLite. */ }
}

function readLocal(kind: ToolDraftKind): object | undefined {
  try {
    return readObject(window.localStorage.getItem(`mootool.${kind}.draft`))
  } catch {
    return undefined
  }
}

// Keep writes ordered across tool remounts. Only the most recent edit needs to
// follow an outstanding write, even when the editor produces many changes.
const pending = new Map<ToolDraftKind, string>()
async function saveLatest(kind: ToolDraftKind, value: string): Promise<void> {
  const writing = pending.has(kind)
  pending.set(kind, value)
  if (writing) return
  while (true) {
    const latest = pending.get(kind)!
    try {
      await localDataApi.saveToolDraft(kind, latest)
    } catch { /* Keep the local copy and allow the next edit to retry. */ }
    if (latest === pending.get(kind)) {
      pending.delete(kind)
      return
    }
  }
}

export function useStoredToolDraft<T extends object>(kind: ToolDraftKind, normalize: (value: unknown) => T) {
  const [initial] = useState(() => readObject(pending.get(kind) ?? null) ?? readLocal(kind))
  const [draft, setDraft] = useState(() => normalize(initial))
  const [ready, setReady] = useState(Boolean(initial))
  const edited = useRef(false)
  const importRevision = useProductImportRevision()
  const restored = useRef(false)

  useEffect(() => {
    if (initial || edited.current || restored.current) return
    let alive = true
    void localDataApi.getToolDraft(kind).then(raw => {
      if (!alive || edited.current) return
      const saved = readLocal(kind) ?? readObject(raw)
      if (!saved) return
      restored.current = true
      setDraft(normalize(saved))
    }).catch(() => {
      // Leave the editor untouched. A subsequent import can retry the read.
    }).finally(() => {
      if (alive) setReady(true)
    })
    return () => { alive = false }
  }, [importRevision, kind, initial, normalize])

  useLayoutEffect(() => {
    // Example content must not reserve a SQLite row and block a later import.
    if (!edited.current && !initial && !restored.current) return
    const value = JSON.stringify(draft)
    try {
      window.localStorage.setItem(`mootool.${kind}.draft`, value)
    } catch { /* SQLite can still store the draft when WebView storage is full. */ }
    if (edited.current || initial) void saveLatest(kind, value)
  }, [draft, initial, kind])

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
