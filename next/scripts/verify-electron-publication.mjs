import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'

const [directoryArg, version, tag] = process.argv.slice(2)
if (!version || tag !== 'next-electron-v' + version) throw new Error('Publication tag mismatch')
const directory = resolve(directoryArg)
const repo = 'rememberber/MooTool'
const metadata = JSON.parse(await readFile(join(directory, 'next-electron-update.json'), 'utf8'))
if (metadata.productId !== 'next-electron' || metadata.repository !== repo || metadata.tag !== tag || metadata.version !== version) throw new Error('Invalid Electron metadata for promotion')
const release = JSON.parse(execFileSync('gh', ['api', 'repos/' + repo + '/releases/tags/' + encodeURIComponent(tag)],
  { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }))
if (release.tag_name !== tag || release.draft || !release.published_at ||
    release.prerelease !== version.split('+')[0].includes('-') || !Array.isArray(release.assets)) throw new Error('Electron release is not publicly published')
const expected = metadata.assets.map(asset => asset.fileName).concat(['next-electron-update.json', 'next-electron-update.sig'])
const temporary = await mkdtemp(join(tmpdir(), 'mootool-electron-public-verify-'))
const sha256 = async file => {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return 'sha256:' + hash.digest('hex')
}
try {
  for (const fileName of expected) {
    const matches = release.assets.filter(asset => asset.name === fileName)
    const local = join(directory, fileName)
    const localInfo = await lstat(local)
    if (matches.length !== 1 || matches[0].state !== 'uploaded' || matches[0].size !== localInfo.size || !localInfo.isFile() || localInfo.isSymbolicLink()) {
      throw new Error('Missing or incorrect published Electron asset: ' + fileName)
    }
    const localDigest = await sha256(local)
    if (typeof matches[0].digest === 'string' && matches[0].digest !== '') {
      if (matches[0].digest !== localDigest) throw new Error('Published Electron asset digest mismatch: ' + fileName)
    } else {
      // GitHub may not return a digest for an asset. Download only that exact file.
      execFileSync('gh', ['release', 'download', tag, '--repo', repo, '--pattern', fileName, '--dir', temporary], { stdio: 'inherit' })
      if (await sha256(join(temporary, fileName)) !== localDigest) throw new Error('Published Electron asset bytes mismatch: ' + fileName)
      await rm(join(temporary, fileName))
    }
  }
  console.log('Verified all public Electron signed assets against release artifacts')
} finally { await rm(temporary, { recursive: true, force: true }) }
