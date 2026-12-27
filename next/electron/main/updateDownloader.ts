import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, open, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { UpdateDownload } from '../../src/shared/contracts/update'

type DownloadResponse = Pick<Response, 'ok' | 'status' | 'body'>
type DownloadFetch = (url: string, init: RequestInit) => Promise<DownloadResponse>

export type DownloadProgress = {
  percent: number
  transferred: number
  total: number
}

export async function downloadUpdateFile(
  download: UpdateDownload,
  directory: string,
  onProgress: (progress: DownloadProgress) => void,
  fetcher: DownloadFetch = fetch
): Promise<string> {
  const safeRelease = /^MooTool-Next-Electron-[A-Za-z0-9.+-]{1,170}\.(?:dmg|zip|exe|AppImage|deb)$/.test(download.fileName)
  // Optional OCR already authenticates its own component manifest embedded in the app.
  const safeComponent = /^MooTool-OCR-[a-f0-9]{64}-(?:win32|linux|darwin)-(?:x64|arm64)\.bin\.gz$/.test(download.fileName)
  if ((!safeRelease && !safeComponent) ||
      !Number.isSafeInteger(download.size) || download.size <= 0 || download.size > 2 * 1024 ** 3 ||
      !/^[A-Za-z0-9+/]{86}==$/.test(download.sha512)) throw new Error('Invalid update artifact')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const directoryStat = await lstat(directory)
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) throw new Error('Unsafe update directory')
  const destination = join(directory, download.fileName)
  const temporary = join(directory, `.${download.fileName}.${process.pid}-${randomUUID()}.download`)
  const response = await fetcher(download.url, {
    headers: { Accept: 'application/octet-stream', 'User-Agent': 'MooTool-Next' },
    redirect: 'follow',
    signal: AbortSignal.timeout(30 * 60 * 1_000)
  })
  if (!response.ok) throw new Error(`Update download returned HTTP ${response.status}`)
  if (!response.body) throw new Error('Update download returned an empty response')

  const file = await open(temporary, 'wx', 0o600).catch(async error => {
    await response.body?.cancel().catch(() => undefined)
    throw error
  })
  const hash = createHash('sha512')
  const reader = response.body.getReader()
  let transferred = 0
  let closed = false

  try {
    onProgress({ percent: 0, transferred, total: download.size })
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (transferred + value.byteLength > download.size) throw new Error('Update download exceeds expected size')
      await writeAll(file, value)
      hash.update(value)
      transferred += value.byteLength
      onProgress({
        percent: Number(Math.min(100, transferred / download.size * 100).toFixed(1)),
        transferred,
        total: download.size
      })
    }
    if (transferred !== download.size) {
      throw new Error(`Update download size mismatch: expected ${download.size}, received ${transferred}`)
    }
    const actualChecksum = hash.digest()
    const expectedChecksum = Buffer.from(download.sha512, 'base64')
    if (expectedChecksum.length !== actualChecksum.length || !timingSafeEqual(actualChecksum, expectedChecksum)) {
      throw new Error('Update download checksum mismatch')
    }
    await file.sync()
    await file.close()
    closed = true
    // Windows rename does not replace an existing file. Never follow a symlink.
    const old = await lstat(destination).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (old && (!old.isFile() || old.isSymbolicLink())) throw new Error('Unsafe existing update file')
    if (old && process.platform === 'win32') await rm(destination)
    await rename(temporary, destination)
    return destination
  } catch (error) {
    await reader.cancel().catch(() => undefined)
    if (!closed) await file.close().catch(() => undefined)
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  } finally {
    reader.releaseLock()
  }
}

async function writeAll(file: Awaited<ReturnType<typeof open>>, value: Uint8Array): Promise<void> {
  let offset = 0
  while (offset < value.byteLength) {
    const { bytesWritten } = await file.write(value, offset, value.byteLength - offset)
    if (bytesWritten <= 0) throw new Error('Could not write the downloaded update')
    offset += bytesWritten
  }
}

/** Verify again immediately before executing or extracting a previously downloaded file. */
export async function verifyDownloadedFile(path: string, artifact: UpdateDownload): Promise<void> {
  const info = await lstat(path)
  if (!info.isFile() || info.isSymbolicLink() || info.size !== artifact.size) throw new Error('Downloaded update size or type changed')
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  const actual = hash.digest()
  const expected = Buffer.from(artifact.sha512, 'base64')
  if (expected.length !== actual.length || !timingSafeEqual(actual, expected)) throw new Error('Downloaded update checksum mismatch')
}
