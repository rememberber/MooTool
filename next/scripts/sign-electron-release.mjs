import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'

const [directoryArg, version, tag] = process.argv.slice(2)
const directory = resolve(directoryArg ?? 'release-assets')
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
if (!versionPattern.test(version ?? '') || tag !== 'next-electron-v' + version) throw new Error('Electron release tag/version mismatch')
const publicPem = process.env.MOOTOOL_ELECTRON_OTA_PUBLIC_KEY?.trim()
if (!publicPem) throw new Error('Configure MOOTOOL_ELECTRON_OTA_PUBLIC_KEY before signing or verifying release')
const publicKey = createPublicKey(publicPem.replace(/\\n/g, '\n'))
if (publicKey.asymmetricKeyType !== 'ed25519') throw new Error('Electron OTA signing key must be Ed25519')
const keyId = createHash('sha256').update(publicKey.export({ format: 'der', type: 'spki' })).digest('hex')
const prefix = 'MooTool-Next-Electron-' + version
const assetRules = [
  ['darwin', 'arm64', 'dmg', prefix + '-mac-arm64.dmg'],
  ['darwin', 'arm64', 'zip', prefix + '-mac-arm64.zip'],
  ['darwin', 'x64', 'dmg', prefix + '-mac-x64.dmg'],
  ['darwin', 'x64', 'zip', prefix + '-mac-x64.zip'],
  ['win32', 'x64', 'nsis', prefix + '-win-x64-setup.exe'],
  ['win32', 'x64', 'portable', prefix + '-win-x64-portable.exe'],
  ['linux', 'x64', 'appimage', prefix + '-linux-x64.AppImage'],
  ['linux', 'x64', 'deb', prefix + '-linux-x64.deb']
]
// Only a same-run CI evidence check supplies this JSON. The Ed25519 signature
// still authenticates the exact reconstructed metadata; no bytes are trusted
// on the basis of an unsigned manifest alone.
const evidenceArg = process.argv.indexOf('--verified-evidence')
const evidence = evidenceArg === -1 ? null : JSON.parse(await readFile(process.argv[evidenceArg + 1], 'utf8'))
if (evidence && (!process.argv.includes('--verify') || evidence.repository !== 'rememberber/MooTool' || evidence.product !== 'electron' || evidence.tag !== tag || evidence.version !== version || !Array.isArray(evidence.assets))) {
  throw new Error('Invalid compact Electron CI evidence')
}
const findEvidence = fileName => {
  const rows = evidence.assets.filter(row => row.name === fileName)
  if (rows.length !== 1 || !Number.isSafeInteger(rows[0].bytes) || rows[0].bytes < 1 || !/^[0-9a-f]{128}$/.test(rows[0].sha512) || !/^[0-9a-f]{64}$/.test(rows[0].sha256)) throw new Error('Missing exact Electron CI asset: ' + fileName)
  return rows[0]
}
const assets = []
for (const [platform, architecture, packageType, fileName] of assetRules) {
  if (evidence) {
    const row = findEvidence(fileName)
    if (row.bytes > 2 * 1024 ** 3) throw new Error('Oversized Electron asset')
    assets.push({ platform, architecture, packageType, fileName,
      url: 'https://github.com/rememberber/MooTool/releases/download/' + tag + '/' + fileName,
      sha512: Buffer.from(row.sha512, 'hex').toString('base64'), size: row.bytes })
    continue
  }
  const file = join(directory, fileName)
  const info = await lstat(file)
  if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > 2 * 1024 ** 3) throw new Error('Invalid Electron asset: ' + fileName)
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  assets.push({ platform, architecture, packageType, fileName,
    url: 'https://github.com/rememberber/MooTool/releases/download/' + tag + '/' + fileName,
    sha512: hash.digest('base64'), size: info.size })
}
const metadata = Buffer.from(JSON.stringify({ schemaVersion: 1, repository: 'rememberber/MooTool', productId: 'next-electron',
  tag, version, channel: version.split('+')[0].includes('-') ? 'prerelease' : 'stable', keyId, assets }, null, 2) + '\n')
const metadataPath = join(directory, 'next-electron-update.json')
const signaturePath = join(directory, 'next-electron-update.sig')
if (process.argv.includes('--verify')) {
  const raw = await readFile(metadataPath)
  const signature = await readFile(signaturePath)
  if (evidence) {
    for (const [fileName, bytes] of [['next-electron-update.json', raw], ['next-electron-update.sig', signature]]) {
      const row = findEvidence(fileName)
      if (row.bytes !== bytes.length || row.sha256 !== createHash('sha256').update(bytes).digest('hex') || row.sha512 !== createHash('sha512').update(bytes).digest('hex')) throw new Error('Signed metadata differs from verified public bytes')
    }
  }
  if (!metadata.equals(raw) || signature.length !== 64 || !verify(null, raw, publicKey, signature)) throw new Error('Electron signed release verification failed')
  console.log('Electron release signature and all eight assets verified')
} else {
  const privatePem = process.env.MOOTOOL_ELECTRON_OTA_PRIVATE_KEY?.trim()
  if (!privatePem) throw new Error('Configure MOOTOOL_ELECTRON_OTA_PRIVATE_KEY before publication')
  const privateKey = createPrivateKey({ key: privatePem.replace(/\\n/g, '\n'), passphrase: process.env.MOOTOOL_ELECTRON_OTA_KEY_PASSWORD })
  if (privateKey.asymmetricKeyType !== 'ed25519' ||
      !createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).equals(publicKey.export({ format: 'der', type: 'spki' }))) throw new Error('Private key does not match packaged Electron trust anchor')
  const signature = sign(null, metadata, privateKey)
  if (!verify(null, metadata, publicKey, signature)) throw new Error('Release signature verification failed')
  await writeFile(metadataPath, metadata, { flag: 'wx' })
  await writeFile(signaturePath, signature, { flag: 'wx' })
  console.log('Signed Electron update metadata for all eight assets; no private key is written')
}
