import { invoke } from '@tauri-apps/api/core'
import type { HttpResponseData } from '../contracts/http'

const readyMessage = 'mootool:http-response-ready'
const snapshotMessage = 'mootool:http-response-snapshot'

export function prepareHttpResponseWindow(): {
  show(response: HttpResponseData): Promise<void>
  close(): void
} {
  if (window.__TAURI_INTERNALS__) {
    return { show: (response) => invoke('open_http_response_window', { response }), close: () => undefined }
  }
  const popup = window.open(`${window.location.pathname}?surface=http-response`, '_blank', 'popup,width=1000,height=760')
  const handshake = new AbortController()
  const ready = new Promise<boolean>((resolve) => {
    if (!popup) {
      resolve(false)
      return
    }
    const timeout = window.setTimeout(() => handshake.abort(), 15_000)
    handshake.signal.addEventListener('abort', () => {
      window.clearTimeout(timeout)
      resolve(false)
    }, { once: true })
    window.addEventListener('message', (event) => {
      if (event.origin !== window.location.origin || event.source !== popup || event.data !== readyMessage) return
      resolve(true)
      handshake.abort()
    }, { signal: handshake.signal })
  })
  return {
    async show(response) {
      if (!popup || !await ready || popup.closed) throw new Error('HTTP response window is unavailable')
      popup.postMessage({ type: snapshotMessage, response }, window.location.origin)
    },
    close() {
      handshake.abort()
      popup?.close()
    }
  }
}

export async function openHttpResponseWindow(response: HttpResponseData): Promise<void> {
  const popup = prepareHttpResponseWindow()
  try {
    await popup.show(response)
  } catch (cause) {
    popup.close()
    throw cause
  }
}

let browserSnapshot: Promise<HttpResponseData | null> | undefined

export function getHttpResponseSnapshot(): Promise<HttpResponseData | null> {
  if (window.__TAURI_INTERNALS__) return invoke('get_http_response_snapshot')
  browserSnapshot ??= new Promise((resolve) => {
    const opener = window.opener
    if (!opener) {
      resolve(null)
      return
    }
    const listener = new AbortController()
    window.addEventListener('message', (event) => {
      if (event.origin !== window.location.origin || event.source !== opener || event.data?.type !== snapshotMessage) return
      listener.abort()
      resolve(event.data.response as HttpResponseData)
    }, { signal: listener.signal })
    opener.postMessage(readyMessage, window.location.origin)
  })
  return browserSnapshot
}
