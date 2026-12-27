import { createPublicKey } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'

// Keep old DMG/NSIS/AppImage/DEB release asset tooling intact. Add the explicit
// macOS rollback-capable archive from exactly the packaged app before signing.
const [target, version] = process.argv.slice(2)
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version ?? '')) throw new Error('Invalid Electron version')
const dist = resolve('dist')
const output = resolve('release-assets')
const mac = target === 'mac-apple-silicon' || target === 'mac-intel'
let resources
if (mac) {
  const arch = target === 'mac-apple-silicon' ? 'arm64' : 'x64'
  const appPaths = (await readdir(dist, { withFileTypes: true })).filter(entry => entry.isDirectory() && /^mac(?:-arm64|-x64)?$/.test(entry.name))
    .flatMap(entry => ['MooTool Next Electron.app', 'MooTool.app'].map(name => join(dist, entry.name, name)))
  const valid = []
  for (const app of appPaths) {
    if (await lstat(app).then(info => info.isDirectory() && !info.isSymbolicLink(), () => false)) valid.push(app)
  }
  if (valid.length !== 1) throw new Error('Expected exactly one packaged MooTool.app')
  const app = valid[0]
  const info = join(app, 'Contents', 'Info.plist')
  const field = (name) => execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print :' + name, info], { encoding: 'utf8' }).trim()
  if (field('CFBundleIdentifier') !== 'com.rememberber.mootool.next.electron' || field('CFBundleExecutable') !== 'MooTool Next Electron') throw new Error('Incorrect Electron bundle identity')
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
  const executable = join(app, 'Contents', 'MacOS', field('CFBundleExecutable'))
  const expectedArch = arch === 'x64' ? 'x86_64' : arch
  if (!execFileSync('/usr/bin/lipo', ['-archs', executable], { encoding: 'utf8' }).trim().split(/\s+/).includes(expectedArch)) throw new Error('Incorrect Electron bundle architecture')
  resources = join(app, 'Contents', 'Resources')
  const file = join(output, `MooTool-Next-Electron-${version}-mac-${arch}.zip`)
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, file], { stdio: 'inherit' })
} else if (target === 'windows-x64') resources = join(dist, 'win-unpacked', 'resources')
else if (target === 'linux-x64') resources = join(dist, 'linux-unpacked', 'resources')
else throw new Error('Unsupported target')
const packaged = JSON.parse(await readFile(join(resources, 'ota-trust.json'), 'utf8'))
if (packaged.schemaVersion !== 1 || packaged.productId !== 'next-electron') throw new Error('Incorrect packaged OTA trust identity')
const expected = process.env.MOOTOOL_ELECTRON_OTA_PUBLIC_KEY?.trim()
if (expected) {
  const key = createPublicKey(expected.replace(/\\n/g, '\n'))
  if (!packaged.publicKey || !key.export({ format: 'der', type: 'spki' }).equals(createPublicKey(packaged.publicKey).export({ format: 'der', type: 'spki' }))) throw new Error('Packaged Electron OTA key mismatch')
} else if (process.argv.includes('--require-key') || packaged.publicKey !== null) throw new Error('Missing expected Electron signing key')
console.log('Verified packaged Electron OTA identity and staged release archive for ' + target)
