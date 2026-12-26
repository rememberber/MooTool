import { describe, expect, it, vi } from 'vitest'
import { draftKey, workspaceInvoke } from './dataWorkspace'
import { createLocalDataApi } from './localDataApi'
import { createHttpApi } from './httpApi'

describe('local database bindings', () => {
  it('captures the database for queued writes, collection reads and destructive actions', async () => {
    const invoke = vi.fn()
    const first = createLocalDataApi(workspaceInvoke('first', invoke))
    const second = createLocalDataApi(workspaceInvoke('second', invoke))
    const http = createHttpApi(workspaceInvoke('first', invoke))
    await first.listHostProfiles('test')
    await second.deleteHostProfile(1)
    await first.saveToolDraft('regex', '{}')
    await second.deleteNamedFavorite(1)
    await http.clearHistory()
    await first.clearTranslationHistory()
    expect(invoke.mock.calls).toEqual([
      ['list_host_profiles', { keyword: 'test', includeContent: true, workspace: 'first' }],
      ['delete_host_profile', { id: 1, workspace: 'second' }],
      ['save_tool_draft', { kind: 'regex', value: '{}', workspace: 'first' }],
      ['delete_named_favorite', { id: 1, workspace: 'second' }],
      ['clear_http_request_history', { workspace: 'first' }],
      ['clear_translation_history', { workspace: 'first' }]
    ])
  })

  it('keeps the original draft keys available for migration without mixing tools or databases', () => {
    expect(draftKey('calculator', '')).toBe('mootool.calculator.draft')
    expect(draftKey('regex', 'left')).not.toBe(draftKey('regex', 'right'))
    expect(draftKey('regex', 'left')).not.toBe(draftKey('calculator', 'left'))
  })
})
