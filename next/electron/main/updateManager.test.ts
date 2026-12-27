// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { UpdateCheckResult, UpdateDownloadState } from '../../src/shared/contracts/update'
import { UpdateManager, type UpdateManagerOptions } from './updateManager'

function result(mode: 'automatic' | 'manual' = 'automatic'): UpdateCheckResult {
  return { status: 'available', productId: 'next-electron', productName: 'MooTool Next Electron',
    currentVersion: '1.0.0', latestVersion: '1.1.0', releaseUrl: 'https://github.com/rememberber/MooTool/releases/tag/next-electron-v1.1.0',
    releaseNotes: 'Update', target: { platform: 'darwin', architecture: 'arm64' },
    download: { fileName: 'MooTool-Next-Electron-1.1.0-mac-arm64.zip', packageType: 'zip',
      url: 'https://github.com/rememberber/MooTool/releases/download/next-electron-v1.1.0/MooTool-Next-Electron-1.1.0-mac-arm64.zip',
      sha512: Buffer.alloc(64).toString('base64'), size: 100 },
    checkedAt: new Date().toISOString(), verification: 'verified', installMode: mode }
}
function setup(enabled = true, overrides: Partial<UpdateManagerOptions> = {}) {
  const states: UpdateDownloadState[] = []
  const downloadFile = vi.fn(async (_download, progress) => {
    progress({ percent: 47.25, transferred: 47, total: 100 })
    return '/tmp/MooTool-Next-Electron-1.1.0-mac-arm64.zip'
  }) as unknown as UpdateManagerOptions['downloadFile']
  const options = {
    downloadFile, openDownloadedFile: vi.fn(), installDownloadedFile: vi.fn(async () => {}),
    quitApp: vi.fn(), verifyFile: vi.fn(async () => {}), ...overrides
  }
  return { manager: new UpdateManager(enabled, state => states.push(state), options), options, states }
}

describe('verified update manager', () => {
  it('downloads in background only for a verified candidate; never installs on its own', async () => {
    const { manager, options, states } = setup()
    manager.prepare(result(), true)
    await manager.download()
    expect(states.map(state => state.status)).toEqual(expect.arrayContaining(['available', 'downloading', 'ready']))
    expect(manager.getState()).toMatchObject({ status: 'ready', version: '1.1.0', percent: 100 })
    expect(options.installDownloadedFile).not.toHaveBeenCalled()
    expect(options.quitApp).not.toHaveBeenCalled()
    await manager.install()
    expect(options.verifyFile).toHaveBeenCalledTimes(2)
    expect(options.installDownloadedFile).toHaveBeenCalledTimes(1)
    expect(options.quitApp).toHaveBeenCalledTimes(1)
  })
  it('blocks unsigned manifest data and development builds', async () => {
    const { manager, options } = setup()
    manager.prepare({ ...result(), verification: undefined }, true)
    await expect(manager.download()).rejects.toThrow('signed compatible')
    expect(options.downloadFile).not.toHaveBeenCalled()
    const disabled = setup(false)
    disabled.manager.prepare(result(), true)
    await expect(disabled.manager.download()).rejects.toThrow('packaged')
    expect(disabled.options.downloadFile).not.toHaveBeenCalled()
  })
  it('reveals manual verified package without unexpectedly exiting app', async () => {
    const { manager, options } = setup()
    manager.prepare(result('manual'), false)
    expect(options.downloadFile).not.toHaveBeenCalled()
    await manager.download()
    await manager.install()
    expect(options.openDownloadedFile).toHaveBeenCalledTimes(1)
    expect(options.quitApp).not.toHaveBeenCalled()
    expect(manager.getState().status).toBe('ready')
  })
  it('does not execute or reveal a file changed after download', async () => {
    const verifyFile = vi.fn(async () => {}).mockRejectedValueOnce(undefined)
    // first call succeeds; subsequent installation hash verification must reject
    verifyFile.mockReset().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('checksum mismatch'))
    const { manager, options } = setup(true, { verifyFile })
    manager.prepare(result(), false)
    await manager.download()
    await expect(manager.install()).rejects.toThrow('checksum mismatch')
    expect(options.installDownloadedFile).not.toHaveBeenCalled()
    expect(options.quitApp).not.toHaveBeenCalled()
    expect(manager.getState().status).toBe('error')
    await expect(manager.reveal()).rejects.toThrow('not ready')
  })
  it('can retry failed helper launch and explicitly reveal the verified package', async () => {
    const { manager, options } = setup(true, { installDownloadedFile: vi.fn(async () => { throw new Error('Helper failed') }) })
    manager.prepare(result(), false)
    await manager.download()
    await expect(manager.install()).rejects.toThrow('Helper failed')
    expect(options.quitApp).not.toHaveBeenCalled()
    expect(manager.getState()).toMatchObject({ status: 'ready', message: 'Helper failed' })
    await manager.reveal()
    expect(options.openDownloadedFile).toHaveBeenCalledTimes(1)
  })
  it('does not replace an in-progress candidate during refresh', async () => {
    let finish!: (path: string) => void
    const { manager } = setup(true, { downloadFile: () => new Promise(resolve => { finish = resolve }) })
    manager.prepare(result(), true)
    manager.prepare({ ...result(), latestVersion: '1.2.0' }, true)
    finish('/tmp/file')
    await manager.download()
    expect(manager.getState().version).toBe('1.1.0')
  })
})
