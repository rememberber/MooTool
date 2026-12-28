import { invoke as nativeInvoke, type InvokeArgs, type InvokeOptions } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'

type CacheProbe = { instance: number; token: number }
type CacheWindow = Window & { __MOOTOOL_CACHE_INSTANCE__?: number }
const instance = typeof window === 'undefined' ? undefined : (window as CacheWindow).__MOOTOOL_CACHE_INSTANCE__
const productView = typeof instance === 'number' && Boolean(window.__TAURI_INTERNALS__)
let dirty = false
let pending = 0
let registered = false
let freeze: { token: number; promise: Promise<void>; resume: () => void; timer: ReturnType<typeof setTimeout> } | undefined

function resume(token?: number): void {
  if (!freeze || (token !== undefined && token !== freeze.token)) return
  const current = freeze
  freeze = undefined
  clearTimeout(current.timer)
  current.resume()
}

function protect(): void {
  if (!productView || dirty) return
  dirty = true
  void nativeInvoke('protect_tool_cache', { instance }).catch(() => undefined)
}

/** Install before rendering application tool content. Unknown renderers remain
 * ineligible until both listeners have successfully registered. */
export function initializeToolCacheGuard(): void {
  if (!productView || registered) return
  registered = true
  const view = getCurrentWebview()
  if (view.label === 'tool-json' || view.label === 'tool-quick-note' || view.label === 'tool-editor-lab' || view.label === 'p0-tool-probe') return
  for (const name of ['pointerdown', 'mousedown', 'click', 'keydown', 'beforeinput', 'input', 'change', 'paste', 'cut', 'drop', 'compositionstart']) {
    window.addEventListener(name, event => {
      if (event instanceof KeyboardEvent && ['Tab', 'Escape', 'Shift', 'Meta', 'Ctrl', 'Alt'].includes(event.key)) return
      protect()
    }, { capture: true, passive: true })
  }
  void Promise.all([
    view.listen<number>('mootool://tool-cache-cancel', ({ payload }) => resume(payload)),
    view.listen<CacheProbe>('mootool://tool-cache-probe', ({ payload }) => {
      if (payload.instance !== instance || !Number.isSafeInteger(payload.token)) return
      const result = dirty ? 'protected' : pending > 0 || document.querySelector('[role="dialog"], [aria-modal="true"]') ? 'busy' : 'clean'
      if (result === 'clean') {
        resume()
        let release!: () => void
        const promise = new Promise<void>(resolve => { release = resolve })
        const timer = setTimeout(() => resume(payload.token), 11_000)
        freeze = { token: payload.token, promise, resume: release, timer }
      }
      void nativeInvoke('acknowledge_tool_cache', { instance, token: payload.token, result })
        .catch(() => resume(payload.token))
    })
  ]).then(() => nativeInvoke('register_tool_cache_guard', { instance })).catch(() => protect())
}

/** Guard all app IPC, including async reads. The native owner independently
 * protects unknown/mutating commands; never inspect or persist tool contents. */
export async function invoke<T>(command: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  if (!productView) return nativeInvoke<T>(command, args, options)
  pending++
  try {
    while (freeze) await freeze.promise
    const result = await nativeInvoke<T>(command, args, options)
    if ((command === 'take_pending_screen_color' || command === 'take_tool_destination' || command === 'take_tool_operation_restore') && result != null) protect()
    return result
  } finally {
    pending--
  }
}
