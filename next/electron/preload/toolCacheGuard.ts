import { ipcRenderer } from 'electron'
import type { ToolCacheProbeResult } from '../../src/shared/contracts/toolViewCache'

// Only the disposable tool renderer owns this guard. Main/settings/overlay views
// have no independent cache lifetime.
const params = new URLSearchParams(window.location.search)
const nativeToolView = params.get('window') === 'tool'
const toolId = params.get('toolId')
let interacted = false
let pending = 0
let privateMode = true
function updatePrivacy(settings: unknown): void {
  if (settings === null || typeof settings !== 'object') return
  const value = settings as { privacy?: { privateMode?: boolean } }
  // A legacy profile without this preference is not private-mode enabled.
  privateMode = value.privacy?.privateMode === true
  if (privateMode && (toolId === 'calculator' || toolId === 'regex')) protect()
}
let freeze: { token: number; promise: Promise<void>; release: () => void; timer: ReturnType<typeof setTimeout> } | null = null
function unfreeze(token?: number): void {
  if (!freeze || (token !== undefined && token !== freeze.token)) return
  const current = freeze
  freeze = null
  clearTimeout(current.timer)
  current.release()
}

// Permit known initialization/read-only IPC paths, but fail closed for any new
// operation until reviewed. An unknown IPC call may produce results or start a
// native job even if dispatched without a pointer/keyboard event.
const safeInitializationChannels = new Set([
  'app:get-version', 'app:get-paths', 'window:material-status', 'window:fullscreen-get',
  'window:material-get', 'window:material-accessibility', 'theme:get-system',
  'settings:get', 'settings:update', 'batch-rename:status', 'shortcuts:global-status',
  'secret:status', 'workspace:get', 'command-palette:get',
  'tool-window:snapshot', 'tool-window:get-state', 'tool-window:set-title',
  'draft:get', 'draft:save', 'history:list', 'favorite:list', 'favorite-folder:list',
  'http:list', 'http:history-list', 'http:storage-status', 'http:environment-list',
  'translation:words-list', 'translation:history-list',
  'host:list', 'host:read-system', 'system:environment', 'system:local-addresses', 'system:info',
  'ocr:status', 'screen:capture-shortcut', 'images:list', 'images:read',
  'runtime:detect', 'screen-color:consume-pending'
])

function protect(): void {
  if (!nativeToolView || interacted) return
  interacted = true
  ipcRenderer.send('tool-window:cache-protected')
}

if (nativeToolView) {
  // Retain unsupported or uncommitted state conservatively. Do not persist any
  // private input or try to reconstruct arbitrary React/editor state from DOM.
  const guardInteraction = (event: Event) => {
    const target = event.target
    if (target instanceof Element && target.closest('.tool-window-toggle-slot')) return
    // Keyboard focus/navigation and ordinary text selection do not themselves
    // mutate draft state. Button activation, edits, and unknown gestures are
    // retained conservatively unless an explicit durable checkpoint follows.
    if (event instanceof KeyboardEvent && ['Tab', 'Escape', 'Shift', 'Control', 'Meta', 'Alt'].includes(event.key)) return
    if ((event.type === 'pointerdown' || event.type === 'mousedown') && target instanceof Element
      && target.closest('input, textarea, [contenteditable], .cm-editor')) return
    protect()
  }
  for (const event of ['pointerdown', 'mousedown', 'click', 'keydown', 'beforeinput', 'input', 'change', 'paste', 'cut', 'drop', 'compositionstart']) {
    window.addEventListener(event, guardInteraction, { capture: true, passive: true })
  }
  // Native capture/picker can populate a tool without local input.
  ipcRenderer.on('settings:changed', (_event, settings: unknown) => updatePrivacy(settings))
  if (toolId === 'image') ipcRenderer.on('images:capture-saved', protect)
  if (toolId === 'colorBoard') ipcRenderer.on('screen-color:picked', protect)
  ipcRenderer.on('tool-window:cache-cancelled', (_event, token: unknown) => {
    if (typeof token === 'number') unfreeze(token)
  })
  ipcRenderer.on('tool-window:cache-probe', (_event, token: unknown) => {
    if (typeof token !== 'number' || !Number.isSafeInteger(token)) return
    const result: ToolCacheProbeResult = interacted ? 'protected' : pending > 0 ? 'busy' : 'clean'
    if (result === 'clean') {
      // Commit handshake: freeze IPC before acknowledgement. A late automatic
      // job cannot begin while the manager may be destroying the renderer.
      // Reactivation cancels the probe; a lost cancellation expires safely
      // after the manager's maximum acceptance period.
      unfreeze()
      let release!: () => void
      const promise = new Promise<void>(resolve => { release = resolve })
      const timer = setTimeout(() => unfreeze(token), 11_000)
      freeze = { token, promise, release, timer }
    }
    ipcRenderer.send('tool-window:cache-result', token, result)
  })
}

/** Keep each outstanding operation alive. Retain the view after operations whose
 * resulting UI state cannot be restored losslessly. No data leaves the process. */
export async function invokeToolIpc(channel: string, ...args: unknown[]): ReturnType<typeof ipcRenderer.invoke> {
  if (!nativeToolView) return ipcRenderer.invoke(channel, ...args)
  if (!safeInitializationChannels.has(channel)) protect()
  pending++
  while (freeze) await freeze.promise
  return ipcRenderer.invoke(channel, ...args).then(result => {
    if (channel === 'settings:get' || channel === 'settings:update') updatePrivacy(result)
    // A picked color can be pending from a global shortcut.
    if (channel === 'screen-color:consume-pending' && result != null) protect()
    return result
  }).catch(error => {
    if (channel === 'draft:get' || channel === 'draft:save' || channel === 'settings:update') protect()
    throw error
  }).finally(() => { pending-- })
}

/** Only used by tools with reviewed, positively acknowledged durable draft
 * state. Dirty private sessions cannot ever be declared persisted. */
export function markToolCacheCheckpoint(): boolean {
  if (!nativeToolView || (toolId !== 'calculator' && toolId !== 'regex') ||
      privateMode || pending !== 0 || freeze ||
      document.querySelector('[role="dialog"], [role="menu"], [aria-modal="true"], details[open]')) return false
  interacted = false
  ipcRenderer.send('tool-window:cache-checkpoint')
  return true
}
