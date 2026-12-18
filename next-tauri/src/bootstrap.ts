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
function handleWindowError(cause: unknown): void {
  // Runtime errors (including WebKit resize notifications) must not destroy
  // an already mounted workspace and its unsaved drafts.
  if (startupPlaceholder?.isConnected || !document.getElementById('root')?.hasChildNodes()) {
    renderStartupError(cause)
  } else {
    void reportError(cause, 'application.runtime')
  }
}

window.addEventListener('error', event => handleWindowError(event.error ?? event.message))
window.addEventListener('unhandledrejection', event => handleWindowError(event.reason))

void import('./main').catch(renderStartupError)
