// @vitest-environment node
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { authorizeUpdate, getTrustedResponse, validReleaseVersion, verifyMetadata } from './updateTrust'
import type { UpdateCheckResult } from '../../src/shared/contracts/update'

const { publicKey, privateKey } = generateKeyPairSync('ed25519') // ephemeral fixture only
const keyId = createHash('sha256').update(publicKey.export({ format: 'der', type: 'spki' })).digest('hex')
const version = '1.1.0'
const tag = 'next-electron-v' + version
const base = 'https://github.com/rememberber/MooTool/releases/download/' + tag + '/'
const dmg = { platform: 'darwin', architecture: 'arm64', packageType: 'dmg', fileName: 'MooTool-Next-Electron-1.1.0-mac-arm64.dmg',
  url: base + 'MooTool-Next-Electron-1.1.0-mac-arm64.dmg', sha512: Buffer.alloc(64, 1).toString('base64'), size: 120 }
const zip = { ...dmg, packageType: 'zip', fileName: dmg.fileName.replace('.dmg', '.zip'), url: dmg.url.replace('.dmg', '.zip') }
const metadata = { schemaVersion: 1, productId: 'next-electron', repository: 'rememberber/MooTool', version, tag, channel: 'stable', keyId, assets: [dmg, zip] }
const result: UpdateCheckResult = { status: 'available', productId: 'next-electron', productName: 'MooTool Next Electron',
  currentVersion: '1.0.0', latestVersion: version, releaseUrl: 'https://github.com/rememberber/MooTool/releases/tag/' + tag, releaseNotes: '',
  target: { platform: 'darwin', architecture: 'arm64' }, download: dmg, checkedAt: new Date().toISOString() }
function fixture(value: unknown = metadata) {
  const raw = Buffer.from(JSON.stringify(value))
  const signature = sign(null, raw, privateKey)
  const fetcher = vi.fn(async (url: URL | string | Request) => new Response(new Uint8Array(String(url).endsWith('.sig') ? signature : raw))) as unknown as typeof fetch
  return { raw, signature, fetcher }
}

describe('independent signed Electron release trust', () => {
  it('binds product, exact version, architecture, URL, and installer bytes; chooses ZIP only for safe install', async () => {
    const f = fixture()
    expect(verifyMetadata(f.raw, f.signature, publicKey, version).assets).toHaveLength(2)
    expect(await authorizeUpdate(result, publicKey, 'zip', f.fetcher)).toMatchObject({ verification: 'verified', installMode: 'automatic', download: { fileName: zip.fileName } })
    expect(await authorizeUpdate(result, publicKey, undefined, f.fetcher)).toMatchObject({ verification: 'verified', installMode: 'manual', download: { fileName: dmg.fileName } })
  })
  it('fails closed for absent key, another product, missing archive, duplicate and mismatched manifest checksum', async () => {
    const f = fixture()
    expect(await authorizeUpdate(result, null, 'zip', f.fetcher)).toMatchObject({ verification: 'unconfigured', download: null })
    expect(await authorizeUpdate(result, publicKey, 'zip', fixture({ ...metadata, productId: 'java' }).fetcher)).toMatchObject({ verification: 'unverified', download: null })
    expect(await authorizeUpdate({ ...result, download: { ...dmg, size: 121 } }, publicKey, 'zip', f.fetcher)).toMatchObject({ verification: 'unverified', download: null })
    expect(await authorizeUpdate(result, publicKey, 'zip', fixture({ ...metadata, assets: [dmg, dmg] }).fetcher)).toMatchObject({ verification: 'unverified', download: null })
    expect(() => verifyMetadata(f.raw, Buffer.alloc(64), publicKey, version)).toThrow('signature')
    expect(await authorizeUpdate({ ...result, currentVersion: '1.2.0' }, publicKey, 'zip', f.fetcher)).toMatchObject({ verification: 'unverified', download: null })
    expect(validReleaseVersion('1.0.0-beta.01')).toBe(false)
    expect(validReleaseVersion('1.0.0+build')).toBe(true)
  })
  it('rejects redirects off the exact trusted HTTPS host set and caps redirects', async () => {
    const fetcher = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'http://evil.invalid/file' } })) as unknown as typeof fetch
    await expect(getTrustedResponse(base + 'asset', AbortSignal.timeout(1000), fetcher)).rejects.toThrow('Untrusted')
    const loop = vi.fn(async () => new Response(null, { status: 302, headers: { location: base + 'asset' } })) as unknown as typeof fetch
    await expect(getTrustedResponse(base + 'asset', AbortSignal.timeout(1000), loop)).rejects.toThrow('Too many')
  })
})
