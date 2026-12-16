import { localDataApi } from '../platform/api/localDataApi'

export type ToolDraftKind = 'regex' | 'calculator'

export function toolDraftKey(kind: ToolDraftKind): string {
  return `mootool.${kind}.draft`
}

export async function readStoredToolDraft(kind: ToolDraftKind): Promise<string | null> {
  const local = readLocalToolDraft(kind)
  if (local !== null) return local
  try {
    const stored = await localDataApi.getToolDraft(kind)
    // A local edit made while the database was loading must win.
    const current = readLocalToolDraft(kind)
    if (current !== null) return current
    if (!stored || !isDraft(stored)) return null
    try {
      window.localStorage.setItem(toolDraftKey(kind), stored)
    } catch {
      // The database copy remains available on the next desktop launch.
    }
    return stored
  } catch {
    return null
  }
}

export function writeStoredToolDraft(kind: ToolDraftKind, value: string): void {
  try {
    window.localStorage.setItem(toolDraftKey(kind), value)
  } catch {
    // Database persistence remains available.
  }
  void localDataApi.saveToolDraft(kind, value).catch(() => undefined)
}

function readLocalToolDraft(kind: ToolDraftKind): string | null {
  try {
    const value = window.localStorage.getItem(toolDraftKey(kind))
    return value !== null && isDraft(value) ? value : null
  } catch {
    return null
  }
}

function isDraft(raw: string): boolean {
  try {
    const value: unknown = JSON.parse(raw)
    return value !== null && typeof value === 'object' && !Array.isArray(value)
  } catch {
    return false
  }
}
