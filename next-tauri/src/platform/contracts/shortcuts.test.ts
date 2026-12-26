import { describe, expect, it } from 'vitest'
import { displayShortcut, matchesWorkspaceShortcut, normalizeShortcut, previewGlobalShortcutStatus, validateGlobalShortcut } from './shortcuts'

describe('global shortcut contract', () => {
  it('normalizes the Electron default and display form', () => {
    expect(normalizeShortcut('CommandOrControl+Shift+Space', 'darwin')).toBe('Command+Shift+Space')
    expect(normalizeShortcut('cmdorctrl+shift+space', 'win32')).toBe('Control+Shift+Space')
    expect(displayShortcut('CommandOrControl+Shift+Space', 'darwin')).toBe('Cmd+Shift+Space')
    expect(displayShortcut('CommandOrControl+Shift+Space', 'win32')).toBe('Ctrl+Shift+Space')
  })

  it('matches Electron accelerators against keyboard events and legacy Tauri key names', () => {
    const event = { key: 'ArrowUp', code: 'ArrowUp', metaKey: false, ctrlKey: true, shiftKey: false, altKey: false }
    expect(matchesWorkspaceShortcut(event, 'CmdOrCtrl+Up', 'win32')).toBe(true)
    expect(matchesWorkspaceShortcut(event, 'Ctrl+ArrowUp', 'linux')).toBe(true)
    expect(matchesWorkspaceShortcut(event, 'Win+Up', 'win32')).toBe(false)
    expect(matchesWorkspaceShortcut({ ...event, key: 'Enter', code: 'Enter' }, 'Ctrl+Return', 'linux')).toBe(true)
    expect(matchesWorkspaceShortcut({ ...event, key: '<', code: 'Comma', shiftKey: true }, 'Ctrl+Shift+,', 'linux')).toBe(true)
    expect(matchesWorkspaceShortcut({ ...event, key: '<', code: 'Comma', shiftKey: true }, 'Ctrl+,', 'linux')).toBe(false)
    expect(matchesWorkspaceShortcut({ ...event, ctrlKey: false, altKey: true, key: 'π', code: 'KeyP' }, 'Option+P', 'darwin')).toBe(true)
    expect(normalizeShortcut('constructor+P', 'win32')).toBeNull()
    expect(normalizeShortcut('Alt+\nUp', 'darwin')).toBeNull()
  })

  it('checks capture and configured workspace shortcuts before registration', () => {
    const workspace = { search: 'Ctrl+Shift+ArrowLeft', settings: 'Alt+Enter' }
    for (const value of ['Shift+Control+Left', 'Option+Return', 'CmdOrCtrl+Alt+4']) {
      expect(validateGlobalShortcut(value, 'darwin', workspace).state).toBe('conflict')
      expect(previewGlobalShortcutStatus(true, value, 'win32', workspace).state).toBe('conflict')
    }
    expect(validateGlobalShortcut('Ctrl+Shift+Right', 'darwin', workspace).state).toBe('registered')
    expect(validateGlobalShortcut('CommandOrControl+Enter', 'win32').state).toBe('conflict')
  })

  it('rejects reserved, shift-only, and conflicting combinations', () => {
    for (const shortcut of ['Cmd+0', 'Cmd+-', 'Cmd+=', 'Cmd+H']) {
      expect(validateGlobalShortcut(shortcut, 'darwin').state).toBe('conflict')
    }
    expect(validateGlobalShortcut('CommandOrControl+K', 'darwin').state).toBe('conflict')
    expect(validateGlobalShortcut('CommandOrControl+,', 'linux').state).toBe('conflict')
    expect(validateGlobalShortcut('Shift+A', 'darwin').state).toBe('invalid')
    expect(validateGlobalShortcut('Command+Shift+P', 'win32').state).toBe('invalid')
    expect(previewGlobalShortcutStatus(false, 'CommandOrControl+Shift+Space', 'darwin')).toEqual({
      state: 'disabled',
      accelerator: 'CommandOrControl+Shift+Space'
    })
    expect(previewGlobalShortcutStatus(true, 'Alt+Space', 'darwin').state).toBe('unavailable')
  })
})
