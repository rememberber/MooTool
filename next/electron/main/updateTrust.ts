import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import type { UpdateCheckResult, UpdateDownload, UpdateInstallMode } from '../../src/shared/contracts/update'
import { compareVersions } from './updateService'

export const repository = 'rememberber/MooTool'
export const productId = 'next-electron'
export const metadataFile = 'next-electron-update.json'
export const signatureFile = 'next-electron-update.sig'
export const maxAssetSize = 2 * 1024 ** 3
const official = 'https://github.com/' + repository
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
export function validReleaseVersion(value: string): boolean {
  const match = value.length <= 100 ? versionPattern.exec(value) : null
  return !!match && match.slice(1, 4).every(part => Number.isSafeInteger(Number(part))) &&
    !(match[4]?.split('.').some(part => /^0\d+$/.test(part) || (/^\d+$/.test(part) && !Number.isSafeInteger(Number(part)))) ?? false)
}
function prerelease(value: string): boolean { return value.split('+')[0].includes('-') }

type Artifact = UpdateDownload & { platform: string; architecture: string }
type TrustMetadata = {
  schemaVersion: 1
  repository: string
  productId: string
  tag: string
  version: string
  channel: 'stable' | 'prerelease'
  keyId: string
  assets: Artifact[]
}

export function assetName(version: string, platform: string, architecture: string, packageType: string): string | undefined {
  if (!validReleaseVersion(version)) return
  const prefix = 'MooTool-Next-Electron-' + version
  if (platform === 'darwin' && ['arm64', 'x64'].includes(architecture) && ['dmg', 'zip'].includes(packageType)) {
    return prefix + '-mac-' + architecture + '.' + packageType
  }
  if (platform === 'win32' && architecture === 'x64' && ['nsis', 'portable'].includes(packageType)) {
    return prefix + '-win-x64-' + (packageType === 'nsis' ? 'setup' : 'portable') + '.exe'
  }
  if (platform === 'linux' && architecture === 'x64' && ['appimage', 'deb'].includes(packageType)) {
    return prefix + '-linux-x64.' + (packageType === 'appimage' ? 'AppImage' : 'deb')
  }
}

export function isTrustedGitHubUrl(url: URL): boolean {
  return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    ['github.com', 'raw.githubusercontent.com', 'api.github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(url.hostname)
}

export async function getTrustedResponse(url: string, signal: AbortSignal, fetcher: typeof fetch = fetch): Promise<Response> {
  let current = new URL(url)
  for (let redirects = 0; redirects < 6; redirects++) {
    if (!isTrustedGitHubUrl(current)) throw new Error('Untrusted update URL')
    const response = await fetcher(current, { redirect: 'manual', signal, headers: { Accept: 'application/octet-stream, application/json', 'User-Agent': 'MooTool-Next-Electron' } })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      await response.body?.cancel()
      if (!location) throw new Error('Invalid update redirect')
      current = new URL(location, current)
      continue
    }
    if (!response.ok) { await response.body?.cancel(); throw new Error('Update server HTTP ' + response.status) }
    return response
  }
  throw new Error('Too many update redirects')
}

export async function boundedBytes(response: Response, limit: number): Promise<Buffer> {
  if (!response.body) throw new Error('Empty update response')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > limit) throw new Error('Update response exceeds size limit')
      chunks.push(value)
    }
    return Buffer.concat(chunks)
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

function keyId(key: KeyObject): string {
  return createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex')
}

export async function loadPinnedKey(path: string): Promise<KeyObject | null> {
  try {
    if ((await stat(path)).size > 8192) return null
    const value = JSON.parse(await readFile(path, 'utf8')) as { schemaVersion?: unknown; productId?: unknown; publicKey?: unknown }
    if (value.schemaVersion !== 1 || value.productId !== productId || typeof value.publicKey !== 'string') return null
    const key = createPublicKey(value.publicKey)
    return key.asymmetricKeyType === 'ed25519' ? key : null
  } catch { return null }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function verifyMetadata(raw: Buffer, signature: Buffer, key: KeyObject, expectedVersion: string): TrustMetadata {
  if (raw.length === 0 || raw.length > 64 * 1024 || signature.length !== 64 || key.asymmetricKeyType !== 'ed25519' ||
      !verify(null, raw, key, signature)) throw new Error('Update signature is invalid')
  const value: unknown = JSON.parse(raw.toString('utf8'))
  if (!record(value) || value.schemaVersion !== 1 || value.repository !== repository ||
      value.productId !== productId || value.version !== expectedVersion || !validReleaseVersion(expectedVersion) ||
      value.tag !== 'next-electron-v' + expectedVersion || value.keyId !== keyId(key) ||
      value.channel !== (prerelease(expectedVersion) ? 'prerelease' : 'stable') ||
      !Array.isArray(value.assets) || value.assets.length < 1 || value.assets.length > 16) throw new Error('Update metadata identity mismatch')
  const names = new Set<string>()
  const assets: Artifact[] = value.assets.map((asset: unknown) => {
    if (!record(asset) || typeof asset.platform !== 'string' || typeof asset.architecture !== 'string' || typeof asset.packageType !== 'string' ||
        typeof asset.fileName !== 'string' || asset.fileName !== assetName(expectedVersion, asset.platform, asset.architecture, asset.packageType) ||
        names.has(asset.fileName) || typeof asset.sha512 !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(asset.sha512) ||
        typeof asset.size !== 'number' || !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > maxAssetSize) {
      throw new Error('Invalid signed update asset')
    }
    names.add(asset.fileName)
    const url = official + '/releases/download/' + value.tag + '/' + asset.fileName
    if (asset.url !== url) throw new Error('Signed update URL mismatch')
    return { platform: asset.platform, architecture: asset.architecture, packageType: asset.packageType,
      fileName: asset.fileName, url, sha512: asset.sha512, size: asset.size }
  })
  return { schemaVersion: 1, repository, productId, tag: value.tag as string, version: expectedVersion, channel: value.channel as TrustMetadata['channel'], keyId: keyId(key), assets }
}

/** Discovery manifest is only a locator; every downloadable byte requires product-key verification. */
export async function authorizeUpdate(
  result: UpdateCheckResult, pinnedKey: KeyObject | null, automaticPackageType: string | undefined,
  fetcher: typeof fetch = fetch
): Promise<UpdateCheckResult> {
  const version = result.latestVersion
  const releaseUrl = validReleaseVersion(version) ? official + '/releases/tag/next-electron-v' + version : official + '/releases'
  if (result.status !== 'available') return { ...result, releaseUrl, download: null }
  const blocked = (verification: 'unconfigured' | 'unverified'): UpdateCheckResult => ({
    ...result, releaseUrl, download: null, verification, installMode: 'manual'
  })
  if (!pinnedKey) return blocked('unconfigured')
  if (result.productId !== productId || result.releaseUrl !== releaseUrl || !validReleaseVersion(version) ||
      !validReleaseVersion(result.currentVersion) || compareVersions(version, result.currentVersion) <= 0 ||
      (!prerelease(result.currentVersion) && prerelease(version))) return blocked('unverified')
  try {
    const base = official + '/releases/download/next-electron-v' + version + '/'
    const signal = AbortSignal.timeout(20_000)
    const [raw, sig] = await Promise.all([
      getTrustedResponse(base + metadataFile, signal, fetcher).then(response => boundedBytes(response, 64 * 1024)),
      getTrustedResponse(base + signatureFile, signal, fetcher).then(response => boundedBytes(response, 64))
    ])
    const metadata = verifyMetadata(raw, sig, pinnedKey, version)
    const matching = metadata.assets.filter(asset => asset.platform === result.target.platform && asset.architecture === result.target.architecture)
    const manifestAsset = result.download && matching.find(asset => asset.fileName === result.download?.fileName &&
      asset.packageType === result.download?.packageType && asset.url === result.download?.url &&
      asset.sha512 === result.download?.sha512 && asset.size === result.download?.size)
    // Legacy discovery manifest must bind the same official installer, preventing stale/tampered asset selection.
    if (!manifestAsset) return blocked('unverified')
    const automaticAsset = automaticPackageType && matching.find(asset => asset.packageType === automaticPackageType)
    const selected = automaticAsset || manifestAsset
    const { platform: _platform, architecture: _architecture, ...download } = selected
    const installMode: UpdateInstallMode = automaticAsset ? 'automatic' : 'manual'
    return { ...result, releaseUrl, download, verification: 'verified', installMode }
  } catch { return blocked('unverified') }
}
