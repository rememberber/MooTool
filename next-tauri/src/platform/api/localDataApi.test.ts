import { describe, expect, it, vi } from 'vitest'
import type { BoardMessage, QuickNote, ToolFavorite } from '../contracts/localData'
import { normalizeNoteSyntax } from '../contracts/localData'
import { createLocalDataApi } from './localDataApi'

describe('local data API', () => {
  it('maps notes and board messages to the owned Rust commands', async () => {
    const note: QuickNote = {
      id: 'note-1',
      title: 'Tauri',
      content: 'Independent',
      tags: [],
      color: 'default',
      folderPath: '',
      editorFont: 'default',
      lineHeight: 'normal',
      fontSize: 14,
      fontName: '',
      lineSpacing: 1,
      relativePath: '',
      lineWrapping: true,
      syntax: 'text/markdown',
      pinned: false,
      createdAt: 1,
      updatedAt: 1
    }
    const message: BoardMessage = {
      id: 'message-1',
      content: 'Ship',
      color: 'blue',
      pinned: true,
      createdAt: 2,
      updatedAt: 2
    }
    const invoke = vi.fn()
      .mockResolvedValueOnce([note])
      .mockResolvedValueOnce(note)
      .mockResolvedValueOnce(note)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce([message])
      .mockResolvedValueOnce(message)
      .mockResolvedValueOnce(true)
    const api = createLocalDataApi(invoke)

    await expect(api.listNotes()).resolves.toEqual([note])
    await expect(api.ensureNoteWorkspaceDocument('/notes')).resolves.toEqual(note)
    await api.saveNote(note)
    await api.deleteNote(note, '/notes')
    await expect(api.listMessages()).resolves.toEqual([message])
    await api.saveMessage(message)
    await api.deleteMessage(message.id)

    expect(invoke.mock.calls).toEqual([
      ['list_quick_notes'],
      ['ensure_quick_note_workspace_document', { workspace: '/notes' }],
      ['save_quick_note', { note }],
      ['delete_quick_note', { expectedNote: note, expectedWorkspace: '/notes' }],
      ['list_board_messages'],
      ['save_board_message', { message }],
      ['delete_board_message', { id: 'message-1' }]
    ])
  })

  it('maps nested quick-note folder operations to owned Rust commands', async () => {
    const folder = { path: 'work/tauri', createdAt: 1, updatedAt: 2 }
    const invoke = vi.fn()
      .mockResolvedValueOnce([folder])
      .mockResolvedValueOnce(folder)
      .mockResolvedValueOnce([{ ...folder, path: 'projects/tauri' }])
      .mockResolvedValueOnce(3)
    const api = createLocalDataApi(invoke)

    await api.listNoteFolders()
    await api.saveNoteFolder(folder, '/notes')
    await api.renameNoteFolder('work', 'projects', 3, '/notes')
    await api.deleteNoteFolder('projects', '/notes')

    expect(invoke.mock.calls).toEqual([
      ['list_quick_note_folders'],
      ['save_quick_note_folder', { folder, expectedWorkspace: '/notes' }],
      ['rename_quick_note_folder', { path: 'work', nextPath: 'projects', updatedAt: 3, expectedWorkspace: '/notes' }],
      ['delete_quick_note_folder', { path: 'projects', expectedWorkspace: '/notes' }]
    ])
  })

  it('binds note imports, exports and file manager actions to the originating workspace', async () => {
    const invoke = vi.fn().mockResolvedValue(null)
    const api = createLocalDataApi(invoke)
    const expectedWorkspace = '/notes'
    const input = { title: 'report', parentPath: 'Work', fontName: 'Mono', fontSize: 14, lineWrap: true, content: '# Hello', syntax: 'text/markdown' as const }
    const relativePath = 'Work/report.md'
    await api.createNote(input, expectedWorkspace)
    await api.revealNoteEntry(relativePath, expectedWorkspace)
    await api.openNoteVault(expectedWorkspace)
    await expect(api.exportNotes([relativePath], expectedWorkspace)).resolves.toBeNull()
    expect(invoke.mock.calls).toEqual([
      ['create_quick_note', { input, expectedWorkspace }],
      ['reveal_quick_note_entry', { relativePath, expectedWorkspace }],
      ['open_quick_note_vault', { expectedWorkspace }],
      ['export_quick_note_files', { relativePaths: [relativePath], expectedWorkspace }]
    ])
  })

  it('passes preview links to the native Quick Note command', async () => {
    const invoke = vi.fn().mockResolvedValue(undefined)
    await createLocalDataApi(invoke).openNoteLink('//example.test/guide#intro')
    expect(invoke).toHaveBeenCalledWith('open_quick_note_link', { href: '//example.test/guide#intro' })
  })

  it('maps tool preset favorites to owned Rust commands', async () => {
    const favorite: ToolFavorite = {
      id: 'favorite-1',
      toolId: 'regex',
      name: 'Identifiers',
      payloadJson: '{"pattern":"[a-z]+"}',
      createdAt: 1,
      updatedAt: 2
    }
    const invoke = vi.fn()
      .mockResolvedValueOnce([favorite])
      .mockResolvedValueOnce(favorite)
      .mockResolvedValueOnce(true)
    const api = createLocalDataApi(invoke)

    await expect(api.listToolFavorites('regex')).resolves.toEqual([favorite])
    await api.saveToolFavorite(favorite)
    await api.deleteToolFavorite(favorite.id)

    expect(invoke.mock.calls).toEqual([
      ['list_tool_favorites', { toolId: 'regex' }],
      ['save_tool_favorite', { favorite }],
      ['delete_tool_favorite', { id: 'favorite-1' }]
    ])
  })

  it('maps legacy quick note syntax names to Electron MIME values', () => {
    expect(normalizeNoteSyntax('sql')).toBe('text/sql')
    expect(normalizeNoteSyntax('markdown')).toBe('text/markdown')
    expect(normalizeNoteSyntax('text/plain')).toBe('text/plain')
    expect(normalizeNoteSyntax('unknown')).toBe('text/plain')
  })
})
