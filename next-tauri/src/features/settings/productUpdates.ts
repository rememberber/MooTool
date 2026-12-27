import { useSyncExternalStore } from 'react'
import { productUpdateApi } from '../../platform/api/updateApi'
import type { ProductUpdateCheck, ProductUpdateEvent } from '../../platform/contracts/update'
import { errorMessage, toProductError } from '../../shared/errors'

type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'cancelling' | 'ready' | 'installing' | 'installed'
type UpdateMessage = 'settings.updateFailed' | 'settings.updateDownloadFailed' | 'settings.updateInstallFailed' | 'settings.updateRestartFailed' | 'settings.updateCancelled' | 'settings.updateLinkFailed'

interface ProductUpdateState {
  phase: UpdatePhase
  result?: ProductUpdateCheck
  downloaded: number
  total: number | null
  message?: { key: UpdateMessage; detail?: string }
}

let state: ProductUpdateState = { phase: 'idle', downloaded: 0, total: null }
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function getState() {
  return state
}

function publish(patch: Partial<ProductUpdateState>): void {
  state = { ...state, ...patch }
  listeners.forEach((listener) => listener())
}

export function useProductUpdate(): ProductUpdateState {
  return useSyncExternalStore(subscribe, getState)
}

export function useProductUpdateReady(): boolean {
  return useSyncExternalStore(subscribe, () => state.result?.downloadReady === true)
}

export async function requestProductUpdateCheck(autoDownload: boolean): Promise<void> {
  try {
    const next = await checkProductUpdate()
    if (next?.status === 'available' && next.downloadFileName && !next.downloadReady && autoDownload) {
      await downloadProductUpdate()
    }
  } catch { /* The shared update state displays the error. */ }
}

export async function checkProductUpdate(): Promise<ProductUpdateCheck | undefined> {
  if (state.phase !== 'idle' && state.phase !== 'ready') return undefined
  const previousPhase = state.phase
  publish({ phase: 'checking', message: undefined })
  try {
    const check = await productUpdateApi.check()
    const result = { ...check, downloadFileName: check.download?.fileName ?? check.downloadFileName }
    publish({ phase: result.downloadReady ? 'ready' : 'idle', result })
    return result
  } catch (cause) {
    publish({ phase: previousPhase, message: { key: 'settings.updateFailed', detail: errorMessage(cause, 'settings.update.check') } })
    throw cause
  }
}

export async function downloadProductUpdate(): Promise<boolean> {
  if (state.phase !== 'idle' || state.result?.status !== 'available' || !state.result.downloadFileName) return false
  const result = state.result
  publish({ phase: 'downloading', downloaded: 0, total: result.download?.size ?? null, message: undefined })
  try {
    await productUpdateApi.download(handleProgress)
    publish({ phase: 'ready', result: { ...result, downloadReady: true } })
    return true
  } catch (cause) {
    if (toProductError(cause).code === 'cancelled') {
      publish({ phase: 'idle', message: { key: 'settings.updateCancelled' } })
      return false
    }
    publish({ phase: 'idle', message: { key: 'settings.updateDownloadFailed', detail: errorMessage(cause, 'settings.update.download') } })
    throw cause
  }
}

function handleProgress(event: ProductUpdateEvent): void {
  if (event.event === 'progress') {
    publish({ downloaded: event.data.downloadedBytes, total: event.data.contentLength ?? state.total })
  }
}

export async function cancelProductUpdate(): Promise<void> {
  if (state.phase !== 'downloading') return
  publish({ phase: 'cancelling' })
  try {
    if (!await productUpdateApi.cancel() && getState().phase === 'cancelling') publish({ phase: 'downloading' })
  } catch (cause) {
    if (getState().phase === 'cancelling') {
      publish({ phase: 'downloading', message: { key: 'settings.updateDownloadFailed', detail: errorMessage(cause, 'settings.update.cancel') } })
    }
  }
}

export async function installProductUpdate(expectedVersion: string | null | undefined): Promise<void> {
  const needsInstall = state.phase === 'ready'
  if ((!needsInstall && state.phase !== 'installed') || state.result?.latestVersion !== expectedVersion) return
  publish({ phase: 'installing', message: undefined })
  if (needsInstall) {
    try {
      await productUpdateApi.install()
    } catch (cause) {
      publish({ phase: 'ready', message: { key: 'settings.updateInstallFailed', detail: errorMessage(cause, 'settings.update.install') } })
      return
    }
  }
  try {
    await productUpdateApi.relaunch()
    publish({ phase: 'installed' })
  } catch (cause) {
    publish({ phase: state.result?.target.platform === 'darwin' ? 'ready' : 'installed', message: { key: 'settings.updateRestartFailed', detail: errorMessage(cause, 'settings.update.relaunch') } })
  }
}

export async function openProductUpdatePage(page: 'project' | 'release'): Promise<void> {
  try {
    await productUpdateApi.openPage(page, state.result?.releaseUrl)
  } catch (cause) {
    publish({ message: { key: 'settings.updateLinkFailed', detail: errorMessage(cause, 'settings.update.link') } })
  }
}
