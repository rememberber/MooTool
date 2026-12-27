import { basename } from 'node:path'
import type { UpdateCheckResult, UpdateDownload, UpdateDownloadState } from '../../src/shared/contracts/update'
import { verifyDownloadedFile } from './updateDownloader'

type UpdateProgress = { percent?: number; transferred?: number; total?: number }
export type UpdateManagerOptions = {
  downloadFile: (download: UpdateDownload, onProgress: (progress: UpdateProgress) => void) => Promise<string>
  openDownloadedFile: (filePath: string) => Promise<void> | void
  installDownloadedFile: (filePath: string, result: UpdateCheckResult) => Promise<void>
  quitApp: () => void
  verifyFile?: typeof verifyDownloadedFile
}

function idleState(): UpdateDownloadState {
  return { status: 'idle', installMode: 'manual', version: null, fileName: null, percent: null,
    transferred: null, total: null, message: null, releaseNotes: null }
}

export class UpdateManager {
  private state: UpdateDownloadState = idleState()
  private activeResult: UpdateCheckResult | null = null
  private downloadPromise: Promise<UpdateDownloadState> | null = null
  private downloadedFilePath: string | null = null
  private autoDownload = false
  private installationResult: UpdateDownloadState['installResult'] = null

  constructor(private readonly enabled: boolean, private readonly onStateChange: (state: UpdateDownloadState) => void,
    private readonly options: UpdateManagerOptions) {}

  getState(): UpdateDownloadState { return { ...this.state, installResult: this.installationResult } }

  setInstallResult(result: UpdateDownloadState['installResult']): void {
    this.installationResult = result
    this.onStateChange(this.getState())
  }

  setAutoDownload(enabled: boolean): void {
    this.autoDownload = enabled
    if (enabled && this.enabled && this.activeResult?.verification === 'verified' && this.state.status === 'available') {
      void this.download().catch(() => undefined)
    }
  }

  prepare(result: UpdateCheckResult, autoDownload: boolean): void {
    this.autoDownload = autoDownload
    if (this.state.status === 'downloading' || this.state.status === 'installing') return
    if (result.status !== 'available' || !result.download) {
      this.activeResult = null
      this.downloadedFilePath = null
      this.publish({ ...idleState(), verification: result.verification })
      return
    }
    if (this.activeResult?.latestVersion === result.latestVersion &&
      this.activeResult.download?.sha512 === result.download.sha512 &&
      this.state.status === 'ready' && result.verification === 'verified') return
    this.activeResult = result
    this.downloadedFilePath = null
    this.publish({ ...idleState(), status: 'available', installMode: result.installMode ?? 'manual',
      version: result.latestVersion, fileName: result.download.fileName, verification: result.verification,
      releaseNotes: result.releaseNotes || null })
    if (this.autoDownload && this.enabled && result.verification === 'verified') void this.download().catch(() => undefined)
  }

  async download(): Promise<UpdateDownloadState> {
    if (this.downloadPromise) return this.downloadPromise
    this.downloadPromise = this.performDownload().catch(error => {
      this.publish({ ...this.state, status: 'error', message: safeMessage(error) })
      throw error
    }).finally(() => { this.downloadPromise = null })
    return this.downloadPromise
  }

  private async performDownload(): Promise<UpdateDownloadState> {
    if (!this.enabled) throw new Error('Updates can only be downloaded by a packaged application')
    const active = this.activeResult
    if (active?.verification !== 'verified' || !active.download) throw new Error('No signed compatible update is available')
    if (this.state.status === 'ready' || this.state.status === 'installing') return this.getState()
    this.publish({ ...this.state, status: 'downloading', percent: 0, message: null })
    const path = await this.options.downloadFile(active.download, progress => {
      this.publish({ ...this.state, status: 'downloading',
        percent: clampProgress(progress.percent), transferred: validByteCount(progress.transferred),
        total: validByteCount(progress.total), message: null })
    })
    await (this.options.verifyFile ?? verifyDownloadedFile)(path, active.download)
    this.downloadedFilePath = path
    this.publish({ ...this.state, status: 'ready', fileName: basename(path), percent: 100, message: null })
    return this.getState()
  }

  async reveal(): Promise<void> {
    if (!this.enabled || this.activeResult?.verification !== 'verified' || !this.activeResult.download ||
        !this.downloadedFilePath || this.state.status !== 'ready') throw new Error('Signed update is not ready')
    await (this.options.verifyFile ?? verifyDownloadedFile)(this.downloadedFilePath, this.activeResult.download)
    await this.options.openDownloadedFile(this.downloadedFilePath)
  }

  async install(): Promise<void> {
    if (!this.enabled || !this.activeResult || this.activeResult.verification !== 'verified' ||
        !this.activeResult.download || !this.downloadedFilePath || this.state.status !== 'ready') throw new Error('Signed update is not ready')
    const selected = this.activeResult
    const file = this.downloadedFilePath
    this.publish({ ...this.state, status: 'installing', message: null })
    try {
      await (this.options.verifyFile ?? verifyDownloadedFile)(file, selected.download!)
    } catch (error) {
      this.downloadedFilePath = null
      this.publish({ ...this.state, status: 'error', message: safeMessage(error) })
      throw error
    }
    try {
      if (this.state.installMode === 'manual') {
        await this.options.openDownloadedFile(file)
        this.publish({ ...this.state, status: 'ready' })
        // Manual installation must not unexpectedly close the current app.
        return
      }
      await this.options.installDownloadedFile(file, selected)
      this.options.quitApp()
    } catch (error) {
      this.publish({ ...this.state, status: 'ready', message: safeMessage(error) })
      throw error
    }
  }

  private publish(state: UpdateDownloadState): void {
    this.state = { ...state, releaseNotes: this.activeResult?.releaseNotes || null }
    this.onStateChange(this.getState())
  }
}

function safeMessage(error: unknown): string {
  return (error instanceof Error ? error.message : 'Update operation failed').slice(0, 500)
}
function clampProgress(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(100, Math.max(0, Number(value.toFixed(1)))) : null
}
function validByteCount(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null
}
