export type GlobalShortcutState = 'disabled' | 'registered' | 'invalid' | 'conflict' | 'unavailable'

export type GlobalShortcutStatus = {
  state: GlobalShortcutState
  accelerator: string
}

const modifierNames: Record<string, string> = {
  commandorcontrol: 'CommandOrControl',
  cmdorctrl: 'CommandOrControl',
  command: 'Command',
  cmd: 'Command',
  control: 'Control',
  ctrl: 'Control',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
  super: 'Super',
  win: 'Super',
  meta: 'Super'
}

const specialKeys = [
  'Space', 'Return', 'Tab', 'Backspace', 'Delete', 'Insert', 'Home', 'End',
  'PageUp', 'PageDown', 'Up', 'Down', 'Left', 'Right', 'Escape'
]

type WorkspaceShortcuts = { search: string; settings: string }

// Electron accelerators use Return and Up. Web events and older Tauri settings
// use Enter and ArrowUp, and a Space key event carries a literal space.
function acceleratorKey(key: string): string {
  if (key === ' ') return 'Space'
  if (/^enter$/i.test(key)) return 'Return'
  return key.replace(/^arrow(?=up$|down$|left$|right$)/i, '')
}

export function shortcutPlatform(): string {
  return navigator.platform.toLowerCase().includes('mac') ? 'darwin' : 'win32'
}

export function normalizeShortcut(value: string, platform: string): string | null {
  if (typeof value !== 'string' || value.length > 160 || /[\u0000-\u001f\u007f-\u009f]/.test(value)) return null
  const parts = value.split('+').map((part) => part.trim())
  if (parts.length < 2 || parts.some((part) => !part)) return null
  const rawKey = acceleratorKey(parts.pop()!)
  const key = /^[a-z0-9]$/i.test(rawKey) || /^F(?:[1-9]|1\d|2[0-4])$/i.test(rawKey)
    ? rawKey.toUpperCase()
    : specialKeys.find((item) => item.toLowerCase() === rawKey.toLowerCase())
      ?? (/^[,./;\[\]\\'`=-]$/.test(rawKey) ? rawKey : null)
  if (!key) return null
  const modifiers = parts.map((part) => {
    const name = part.toLowerCase()
    return Object.hasOwn(modifierNames, name) ? modifierNames[name] : undefined
  }).map((modifier) =>
    modifier === 'CommandOrControl'
      ? platform === 'darwin' ? 'Command' : 'Control'
      : modifier === 'Super' && platform === 'darwin' ? 'Command' : modifier)
  if (modifiers.some((modifier) => !modifier)
    || new Set(modifiers).size !== modifiers.length
    || !modifiers.some((modifier) => modifier !== 'Shift')
    || (platform !== 'darwin' && modifiers.includes('Command'))) return null
  return [...modifiers.sort((left, right) => ['Command', 'Control', 'Alt', 'Shift', 'Super'].indexOf(left!) - ['Command', 'Control', 'Alt', 'Shift', 'Super'].indexOf(right!)), key].join('+')
}

const punctuationCodes: Record<string, string> = {
  Comma: ',', Period: '.', Slash: '/', Semicolon: ';', BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', Quote: "'", Backquote: '`', Minus: '-', Equal: '='
}

export function matchesWorkspaceShortcut(
  event: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
  value: string, platform = shortcutPlatform()
): boolean {
  if (!event.metaKey && !event.ctrlKey && !event.altKey) return false
  const keys = normalizeShortcut(value, platform)?.split('+')
  if (!keys) return false
  const key = keys.pop()!
  if (event.metaKey !== (keys.includes('Command') || keys.includes('Super')) ||
    event.ctrlKey !== keys.includes('Control') || event.altKey !== keys.includes('Alt') ||
    event.shiftKey !== keys.includes('Shift')) return false
  if (acceleratorKey(event.key).toLowerCase() === key.toLowerCase()) return true
  // Shift changes punctuation, and Option can produce a symbol or a dead key.
  if (!event.shiftKey && !event.altKey) return false
  return punctuationCodes[event.code] === key || event.code === 'Digit' + key ||
    (event.altKey && !/^[a-z]$/i.test(event.key) && event.code === 'Key' + key)
}

export function validateGlobalShortcut(value: string, platform: string, workspace?: WorkspaceShortcuts): GlobalShortcutStatus {
  const accelerator = normalizeShortcut(value, platform)
  if (!accelerator) return { state: 'invalid', accelerator: value }
  const reserved = ['K', ',', 'C', 'V', 'X', 'A', 'Z', 'F', 'S', 'Return', 'Shift+F', 'Shift+Z', 'Alt+4',
    '0', '=', '-', 'Q', 'Shift+M', platform === 'darwin' ? 'H' : 'Shift+H']
    .map((keys) => normalizeShortcut(`CommandOrControl+${keys}`, platform))
  const inAppConflict = workspace && [workspace.search, workspace.settings]
    .some(shortcut => normalizeShortcut(shortcut, platform) === accelerator)
  const inAppSearch = accelerator.endsWith('+K')
    && accelerator.split('+').some((part) => ['Control', 'Command', 'Super'].includes(part))
  return {
    state: inAppSearch || inAppConflict || reserved.includes(accelerator) ? 'conflict' : 'registered',
    accelerator
  }
}

export function displayShortcut(value: string, platform = shortcutPlatform()): string {
  return (normalizeShortcut(value, platform) ?? value)
    .replace(/\bCommand\b/g, 'Cmd')
    .replace(/\bControl\b/g, 'Ctrl')
}

export function previewGlobalShortcutStatus(
  enabled: boolean,
  configured: string,
  platform: string,
  workspace?: WorkspaceShortcuts
): GlobalShortcutStatus {
  if (!enabled) return { state: 'disabled', accelerator: configured }
  const validation = validateGlobalShortcut(configured, platform, workspace)
  return validation.state === 'registered'
    ? { ...validation, state: 'unavailable' }
    : validation
}
