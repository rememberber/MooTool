import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cacheVaultSelection, loadVaultSelection, readVaultSelection, relocateCachedSelection, rememberVaultSelection
} from './vaultWorkspaceSelection'

function installWorkspace() {
  const values = new Map<string, string>()
  const invoke = vi.fn()
  vi.stubGlobal('window', {
    __TAURI_INTERNALS__: { invoke },
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value)
    }
  })
  return invoke
}

describe('Vault workspace recovery', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('prefers the native selection, migrating legacy records only when opened', async () => {
    const invoke = installWorkspace()
    cacheVaultSelection('quickNote', '/notes', 'previous.md')
    invoke.mockResolvedValueOnce('new.md').mockResolvedValueOnce(null)
    expect(await loadVaultSelection('quickNote', '/notes')).toBe('new.md')
    expect(await loadVaultSelection('quickNote', '/notes')).toBe('previous.md')
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(invoke.mock.calls[0].slice(0, 2)).toEqual(['vault_active_file', { rootDirectory: '/notes' }])
    rememberVaultSelection('quickNote', '/notes', 'previous.md')
    expect(invoke.mock.calls[2].slice(0, 2)).toEqual(['vault_active_file', {
      rootDirectory: '/notes', relativePath: 'previous.md'
    }])
  })

  it('keeps the cached selection isolated when a file moves or a native root changes', async () => {
    const invoke = installWorkspace().mockRejectedValue(new Error('Workspace changed'))
    rememberVaultSelection('json', '/shared', 'before/item.json')
    cacheVaultSelection('quickNote', '/shared', 'before/item.json')
    cacheVaultSelection('json', '/other', 'before/item.json')
    relocateCachedSelection('json', '/shared', 'before', 'after')
    relocateCachedSelection('json', '/shared', 'aft', 'unrelated')
    expect(await loadVaultSelection('json', '/shared')).toBe('after/item.json')
    expect(readVaultSelection('quickNote', '/shared')).toBe('before/item.json')
    expect(readVaultSelection('json', '/other')).toBe('before/item.json')
    expect(invoke).toHaveBeenCalledTimes(2)
  })
})
