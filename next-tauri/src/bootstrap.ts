import { startupErrorTitle } from './bootstrapMessages'

async function reportError(cause: unknown, context: 'application.bootstrap' | 'application.runtime'): Promise<void> {
  try {
    const { reportProductError, toProductError } = await import('./shared/errors')
    await reportProductError(toProductError(cause), context)
  } catch {
    // Error reporting must not trigger another unhandled rejection.
  }
}

function renderStartupError(cause: unknown): void {
  void reportError(cause, 'application.bootstrap')
  const root = document.getElementById('root')
  if (!root) return
  const message = cause instanceof Error
    ? `${cause.name}: ${cause.message}\n${cause.stack ?? ''}`
    : String(cause)
  document.title = 'MooTool Next Tauri · Startup Error'
  root.replaceChildren()
  const panel = document.createElement('pre')
  panel.textContent = `${startupErrorTitle()}\n\n${message}`
  Object.assign(panel.style, {
    margin: '0',
    minHeight: '100vh',
    padding: '48px',
    boxSizing: 'border-box',
    overflow: 'auto',
    background: '#17191e',
    color: '#f0a0a0',
    font: '13px/1.65 ui-monospace, SFMono-Regular, Menlo, monospace',
    whiteSpace: 'pre-wrap'
  })
  root.append(panel)
}

const startupPlaceholder = document.getElementById('root')?.firstElementChild
window.addEventListener('error', (event) => renderStartupError(event.error ?? event.message))
window.addEventListener('unhandledrejection', (event) => {
  // A failed background task must not replace the mounted workspace and its drafts.
  if (startupPlaceholder?.isConnected || !document.getElementById('root')?.hasChildNodes()) {
    renderStartupError(event.reason)
  } else {
    void reportError(event.reason, 'application.runtime')
  }
})

void import('./main').catch(renderStartupError)
