import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, chmod, copyFile, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import type { UpdateCheckResult } from '../../src/shared/contracts/update'
import { verifyDownloadedFile } from './updateDownloader'
import { compareVersions } from './updateService'
import { validReleaseVersion } from './updateTrust'

const run = promisify(execFile)
const appId = 'com.rememberber.mootool.next.electron'
const appName = 'MooTool Next Electron'
const tokenPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export type InstallConfig = {
  platform: NodeJS.Platform
  architecture: string
  resources: string
  executable: string
  profile: string
  protectedPaths: string[]
  criticalPaths: string[]
  currentVersion: string
  env: NodeJS.ProcessEnv
}
type InstallTarget = { kind: 'app' | 'file'; target: string; executableRelative: string; packageType: 'zip' | 'appimage' | 'portable' }
export type InstallPlan = { command: string; args: string[]; directory: string; started: string; staged: string }
type InstallResult = 'success' | 'rollback' | 'failed' | 'uncertain'

function outside(root: string, path: string): boolean {
  const rel = relative(root, path)
  return rel !== '' && (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep))
}
async function safeExistingPath(path: string): Promise<string> {
  if (!isAbsolute(path)) throw new Error('Update path must be absolute')
  const info = await lstat(path)
  if (info.isSymbolicLink()) throw new Error('Symbolic link installation requires manual update')
  const actual = await realpath(path)
  if (actual !== resolve(path) && (process.platform !== 'win32' || actual.toLowerCase() !== resolve(path).toLowerCase())) {
    throw new Error('Redirected installation requires manual update')
  }
  return actual
}
async function checkProtected(target: string, paths: string[]): Promise<void> {
  for (const path of paths.filter(Boolean)) {
    const actual = await realpath(path).catch(() => resolve(path))
    if (!outside(target, actual)) throw new Error('User data is inside the installation; update manually to preserve data')
  }
}
async function metadataAt(resources: string, version: string): Promise<void> {
  // Electron's asar-aware fs reads package.json inside app.asar. The unpacked
  // app path is accepted for development/native smoke fixtures only.
  const file = join(resources, 'app.asar', 'package.json')
  const info = await stat(file)
  if (info.size > 1024 * 1024) throw new Error('Invalid application metadata')
  const json = JSON.parse(await readFile(file, 'utf8')) as { name?: unknown; version?: unknown; build?: { appId?: unknown } }
  if (json.name !== 'mootool-next' || json.version !== version) throw new Error('MooTool Electron application identity mismatch')
  if (json.build?.appId !== undefined && json.build.appId !== appId) throw new Error('MooTool Electron application ID mismatch')
}
async function plist(bundle: string, field: string): Promise<string> {
  return (await run('/usr/libexec/PlistBuddy', ['-c', 'Print :' + field, join(bundle, 'Contents', 'Info.plist')], { timeout: 10000 })).stdout.trim()
}
async function validateMacBundle(bundle: string, version: string, arch: string, verifySignature: boolean): Promise<void> {
  const shortVersion = await plist(bundle, 'CFBundleShortVersionString')
  if (await plist(bundle, 'CFBundleIdentifier') !== appId ||
      await plist(bundle, 'CFBundleExecutable') !== appName ||
      (shortVersion !== version && shortVersion !== version.split(/[-+]/)[0])) throw new Error('MooTool Electron macOS bundle metadata mismatch')
  const executable = join(bundle, 'Contents', 'MacOS', appName)
  await access(executable, constants.X_OK)
  // /usr/bin/file is present on ordinary macOS installations, unlike Xcode tools.
  const architectureDescription = (await run('/usr/bin/file', ['-b', executable], { timeout: 15000 })).stdout
  if (!architectureDescription.includes('Mach-O') || !new RegExp('(?:^|[^A-Za-z0-9_])' + (arch === 'x64' ? 'x86_64' : arch) + '(?:$|[^A-Za-z0-9_])').test(architectureDescription)) throw new Error('MooTool update architecture mismatch')
  if (verifySignature) await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { timeout: 120000 })
}
async function hasMagic(file: string, kind: 'appimage' | 'portable'): Promise<boolean> {
  const handle = await open(file, 'r')
  try {
    const bytes = Buffer.alloc(12)
    const read = await handle.read(bytes, 0, bytes.length, 0)
    return read.bytesRead === bytes.length && (kind === 'portable' ? bytes.subarray(0, 2).toString() === 'MZ'
      : bytes.subarray(0, 4).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46])) &&
        bytes[8] === 0x41 && bytes[9] === 0x49 && [1, 2].includes(bytes[10]))
  } finally { await handle.close() }
}

export function isSupportedPortableName(name: string, currentVersion: string): boolean {
  const match = /^MooTool-Next-Electron-(.+)-win-x64-portable\.exe$/i.exec(name)
  return !!match && validReleaseVersion(match[1]) && validReleaseVersion(currentVersion) && compareVersions(match[1], currentVersion) <= 0
}

async function findTarget(config: InstallConfig): Promise<InstallTarget> {
  await metadataAt(config.resources, config.currentVersion)
  let target: InstallTarget
  if (config.platform === 'darwin') {
    const bundle = await safeExistingPath(resolve(config.resources, '..', '..'))
    if (!bundle.endsWith('.app') || bundle.includes('/AppTranslocation/') || !(await lstat(bundle)).isDirectory() ||
        resolve(config.executable) !== join(bundle, 'Contents', 'MacOS', appName)) throw new Error('Run the installed application, not from a disk image or translocation')
    await validateMacBundle(bundle, config.currentVersion, config.architecture, false)
    target = { kind: 'app', target: bundle, executableRelative: 'Contents/MacOS/' + appName, packageType: 'zip' }
  } else if (config.platform === 'linux' && config.env.APPIMAGE && config.env.APPDIR && config.architecture === 'x64') {
    const image = await safeExistingPath(config.env.APPIMAGE)
    const appDir = await realpath(config.env.APPDIR)
    const executable = await realpath(config.executable)
    if (outside(appDir, executable) || !(await lstat(image)).isFile() || !await hasMagic(image, 'appimage')) throw new Error('AppImage identity mismatch')
    target = { kind: 'file', target: image, executableRelative: '', packageType: 'appimage' }
  } else if (config.platform === 'win32' && config.env.PORTABLE_EXECUTABLE_FILE && config.env.PORTABLE_EXECUTABLE_DIR &&
      config.env.PORTABLE_EXECUTABLE_APP_FILENAME && config.architecture === 'x64') {
    const portable = await safeExistingPath(config.env.PORTABLE_EXECUTABLE_FILE)
    // The outer portable filename remains at the original path across updates.
    if (!isSupportedPortableName(basename(portable), config.currentVersion) ||
        dirname(portable).toLowerCase() !== resolve(config.env.PORTABLE_EXECUTABLE_DIR).toLowerCase() ||
        basename(config.executable).toLowerCase() !== (appName + '.exe').toLowerCase() ||
        !(await lstat(portable)).isFile() || !await hasMagic(portable, 'portable')) throw new Error('Portable application identity mismatch')
    target = { kind: 'file', target: portable, executableRelative: '', packageType: 'portable' }
  } else throw new Error('This installation type requires manual update')
  await checkProtected(target.target, [config.profile, ...config.protectedPaths, ...config.criticalPaths])
  await access(dirname(target.target), constants.W_OK)
  return target
}

export async function automaticPackageType(config: InstallConfig): Promise<string | undefined> {
  try { return (await findTarget(config)).packageType } catch { return undefined }
}

async function checkBundleLinks(root: string, directory = root, counter = { value: 0 }): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (++counter.value > 100000) throw new Error('Update bundle has too many entries')
    const child = join(directory, entry.name)
    if (entry.isSymbolicLink()) {
      if (outside(root, await realpath(child))) throw new Error('Update bundle link escapes installation')
    } else if (entry.isDirectory()) await checkBundleLinks(root, child, counter)
    else if (!entry.isFile()) throw new Error('Unexpected file type in update bundle')
  }
}

async function helperRoot(profile: string): Promise<string> {
  const root = join(profile, 'pending-updates')
  await mkdir(root, { recursive: true, mode: 0o700 })
  if ((await lstat(root)).isSymbolicLink() || !(await lstat(root)).isDirectory()) throw new Error('Unsafe update directory')
  return root
}

export async function prepareInstall(file: string, result: UpdateCheckResult, config: InstallConfig): Promise<InstallPlan> {
  const download = result.download
  if (result.verification !== 'verified' || !download || result.productId !== 'next-electron' ||
      result.currentVersion !== config.currentVersion || result.target.platform !== config.platform ||
      result.target.architecture !== config.architecture || !validReleaseVersion(result.latestVersion) || !validReleaseVersion(config.currentVersion) ||
      compareVersions(result.latestVersion, config.currentVersion) <= 0) {
    throw new Error('Update authorization changed; check again')
  }
  const target = await findTarget(config)
  const initialTarget = await lstat(target.target)
  if (target.packageType !== download.packageType) throw new Error('Installation type changed; manual update required')
  await verifyDownloadedFile(file, download)
  const token = randomUUID()
  const root = await helperRoot(config.profile)
  const directory = join(root, 'install-' + token)
  await mkdir(directory, { mode: 0o700 })
  const stageParent = dirname(target.target)
  const stage = join(stageParent, '.mootool-electron-stage-' + token)
  const backup = join(stageParent, '.mootool-electron-backup-' + token)
  const started = join(directory, 'started')
  const ready = join(directory, 'ready')
  const resultPath = join(root, 'last-install.txt')
  try {
    if (target.kind === 'app') {
      // Validate archive entries before extraction, including ditto's resource fork folder.
      const listing = (await run('/usr/bin/unzip', ['-Z1', file], { timeout: 30000, maxBuffer: 16 * 1024 * 1024 })).stdout
      const entries = listing.trimEnd().split('\n')
      const bundleNames = ['MooTool Next Electron.app', 'MooTool.app'].filter(name => entries.some(path => path.startsWith(name + '/')))
      const bundleName = bundleNames[0]
      if (entries.length > 100000 || bundleNames.length !== 1 ||
          entries.some(path => path.includes('\\') || /[\u0000\r]/.test(path) ||
            path.split('/').some(part => part === '..' || part === '.') ||
            !(path === bundleName || path.startsWith(bundleName + '/') || path.startsWith('__MACOSX/')))) {
        throw new Error('Unexpected update archive paths')
      }
      const extraction = await mkdtemp(join(directory, 'extract-'))
      await run('/usr/bin/ditto', ['-x', '-k', file, extraction], { timeout: 240000 })
      const bundle = join(extraction, bundleName)
      if (!(await lstat(bundle)).isDirectory() || (await lstat(bundle)).isSymbolicLink()) throw new Error('Update application bundle missing')
      await checkBundleLinks(bundle)
      await validateMacBundle(bundle, result.latestVersion, config.architecture, true)
      await metadataAt(join(bundle, 'Contents', 'Resources'), result.latestVersion)
      await run('/usr/bin/ditto', [bundle, stage], { timeout: 240000 })
      await validateMacBundle(stage, result.latestVersion, config.architecture, true)
      await checkBundleLinks(stage)
      // Electron's asar-aware fs can interpret app.asar as a virtual
      // directory during recursive rm. Use the native filesystem command on
      // this exact updater-created private extraction path; cleanup failure
      // does not invalidate the already verified sibling staging bundle.
      await run('/bin/rm', ['-rf', extraction], { timeout: 120000 }).catch(() => undefined)
    } else {
      await copyFile(file, stage, constants.COPYFILE_EXCL)
      await verifyDownloadedFile(stage, download)
      if (!await hasMagic(stage, target.packageType === 'appimage' ? 'appimage' : 'portable')) throw new Error('Update executable format mismatch')
      if (config.platform !== 'win32') await chmod(stage, 0o755)
    }
    const rechecked = await findTarget(config)
    const targetInfo = await lstat(target.target)
    if (rechecked.target !== target.target || targetInfo.dev !== initialTarget.dev || targetInfo.ino !== initialTarget.ino) {
      throw new Error('Installed application changed during update preparation')
    }
    const criticalPaths = [...new Set(config.criticalPaths.map(path => resolve(path)))]
    if (criticalPaths.length > 16 || criticalPaths.some(path => /[\r\n\0]/.test(path))) throw new Error('Unsafe profile snapshot paths')
    await writeFile(join(directory, 'critical-files'), (config.platform === 'win32' ? '\ufeff' : '') + criticalPaths.join('\n') + '\n', { flag: 'wx', mode: 0o600 })
    await writeFile(join(directory, 'plan.json'), JSON.stringify({ token, version: result.latestVersion, target: target.target, stage, backup,
      backupIdentity: { dev: targetInfo.dev, ino: targetInfo.ino, kind: target.kind } }), { flag: 'wx', mode: 0o600 })
    const script = join(directory, config.platform === 'win32' ? 'install.ps1' : 'install.sh')
    await writeFile(script, config.platform === 'win32' ? powershellHelper : posixHelper, { flag: 'wx', mode: 0o700 })
    const params = [String(process.pid), target.target, stage, backup, target.executableRelative || '.', config.profile,
      token, result.latestVersion, started, ready, resultPath]
    return { command: config.platform === 'win32' ? join(config.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : '/bin/sh',
      args: config.platform === 'win32' ? ['-NoProfile', '-NonInteractive', '-File', script, ...params] : [script, ...params], directory, started, staged: stage }
  } catch (error) {
    if (config.platform === 'darwin') {
      await run('/bin/rm', ['-rf', stage, directory], { timeout: 120000 }).catch(() => undefined)
    } else {
      await rm(stage, { recursive: target.kind === 'app', force: true }).catch(() => undefined)
      await rm(directory, { recursive: true, force: true }).catch(() => undefined)
    }
    throw error
  }
}

/** Only called before the helper was launched, for newly created private paths. */
export async function cancelPreparedInstall(plan: InstallPlan): Promise<void> {
  if (process.platform === 'darwin') await run('/bin/rm', ['-rf', plan.staged, plan.directory], { timeout: 120000 }).catch(() => undefined)
  else {
    await rm(plan.staged, { recursive: true, force: true }).catch(() => undefined)
    await rm(plan.directory, { recursive: true, force: true }).catch(() => undefined)
  }
}

export async function startInstall(plan: InstallPlan): Promise<void> {
  const child = spawn(plan.command, plan.args, { detached: true, stdio: 'ignore', windowsHide: true, cwd: plan.directory })
  await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject) })
  child.unref()
  // Do not quit if OS policy prevented the helper from running. It acknowledges
  // before waiting for the old process, never after replacing the application.
  for (let count = 0; count < 50; count++) {
    if (await lstat(plan.started).then(info => info.isFile() && !info.isSymbolicLink()).catch(() => false)) return
    await wait(100)
  }
  throw new Error('Update helper could not start; use the verified manual package')
}

export async function markUpdateReady(profile: string, version: string, args: string[]): Promise<boolean> {
  const tokenArgs = args.filter(arg => arg.startsWith('--mootool-update-ready='))
  if (tokenArgs.length !== 1) return false
  const token = tokenArgs[0].slice('--mootool-update-ready='.length)
  if (!tokenPattern.test(token)) return false
  const root = await helperRoot(profile)
  const directory = join(root, 'install-' + token)
  try {
    const directoryInfo = await lstat(directory)
    if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) return false
    const planPath = join(directory, 'plan.json')
    const info = await lstat(planPath)
    if (!info.isFile() || info.isSymbolicLink() || info.size > 2048) return false
    const plan = JSON.parse(await readFile(planPath, 'utf8')) as { token?: unknown; version?: unknown }
    if (plan.token !== token || plan.version !== version) return false
    await writeFile(join(directory, 'ready'), token + ' ' + version, { flag: 'wx', mode: 0o600 })
    return true
  } catch { return false }
}

export async function readInstallResult(profile: string): Promise<InstallResult | null> {
  const file = join(profile, 'pending-updates', 'last-install.txt')
  try {
    const info = await lstat(file)
    if (!info.isFile() || info.isSymbolicLink() || info.size > 100) return null
    const result = (await readFile(file, 'utf8')).trim()
    return result === 'success' || result === 'rollback' || result === 'failed' || result === 'uncertain' ? result : null
  } catch { return null }
}

export const posixHelper = `#!/bin/sh
set -u
pid=$1; target=$2; stage=$3; backup=$4; exe=$5; profile=$6; token=$7; version=$8; started=$9
shift 9
ready=$1; result=$2
umask 077
helper=$(dirname "$started")
critical="$helper/critical-files"
snapshot="$helper/profile-snapshot"
write_result() { printf '%s\\n' "$1" > "$result.$token" && mv -f "$result.$token" "$result"; printf '%s' "$1" > "$helper/done"; }
hash_file() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'; else /usr/bin/shasum -a 256 "$1" | awk '{print $1}'; fi
}
capture_profile() {
  mkdir -m 700 "$snapshot" || return 1
  : > "$snapshot/fingerprint" || return 1
  i=0; total=0
  while IFS= read -r path; do
    [ -n "$path" ] || continue
    i=$((i+1))
    [ ! -L "$path" ] || return 1
    if [ ! -e "$path" ]; then printf 'missing\\n' >> "$snapshot/fingerprint" || return 1; continue; fi
    [ -f "$path" ] || return 1
    size=$(wc -c < "$path") || return 1
    total=$((total+size)); [ "$total" -le 536870912 ] || return 1
    cp -p "$path" "$snapshot/$i" || return 1
    chmod 600 "$snapshot/$i" || return 1
    digest=$(hash_file "$snapshot/$i") || return 1
    [ -n "$digest" ] && [ "$digest" = "$(hash_file "$path")" ] || return 1
    printf '%s\\n' "$digest" >> "$snapshot/fingerprint" || return 1
  done < "$critical"
}
profile_unchanged() {
  : > "$snapshot/current" || return 1
  while IFS= read -r path; do
    [ -n "$path" ] || continue
    [ ! -L "$path" ] || return 1
    if [ ! -e "$path" ]; then printf 'missing\\n' >> "$snapshot/current" || return 1; continue; fi
    [ -f "$path" ] || return 1
    size=$(wc -c < "$path") || return 1
    [ "$size" -le 536870912 ] || return 1
    digest=$(hash_file "$path") || return 1
    [ -n "$digest" ] || return 1
    printf '%s\\n' "$digest" >> "$snapshot/current" || return 1
  done < "$critical"
  cmp -s "$snapshot/fingerprint" "$snapshot/current"
}
launch() {
  executable="$target"
  [ "$exe" = "." ] || executable="$target/$exe"
  unset APPIMAGE APPDIR OWD
  nohup "$executable" "--user-data-dir=$profile" "$@" </dev/null >/dev/null 2>&1 &
  newpid=$!
  newstart="$(/bin/ps -o lstart= -p "$newpid" 2>/dev/null || :)"
}
new_alive() {
  [ -n "$newstart" ] && kill -0 "$newpid" 2>/dev/null &&
    [ "$(/bin/ps -o lstart= -p "$newpid" 2>/dev/null || :)" = "$newstart" ]
}
launch_previous() {
  launch
  sleep 1
  if ! new_alive && [ "$exe" != "." ] && [ -x /usr/bin/open ]; then
    /usr/bin/open -n "$target" --args "--user-data-dir=$profile" >/dev/null 2>&1 || :
  fi
}
ready_matches() { [ -f "$ready" ] && [ "$(cat "$ready")" = "$token $version" ]; }
[ -e "$target" ] && [ -e "$stage" ] && [ ! -e "$backup" ] || exit 1
printf 'started' > "$started" || exit 1
i=0
while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 90 ]; do i=$((i+1)); sleep 1; done
if kill -0 "$pid" 2>/dev/null; then write_result failed; exit 1; fi
if ! capture_profile; then write_result failed; launch_previous; exit 1; fi
if ! mv "$target" "$backup"; then write_result failed; launch_previous; exit 1; fi
if ! mv "$stage" "$target"; then
  if mv "$backup" "$target"; then write_result rollback; launch_previous; else write_result failed; fi
  exit 1
fi
launch "--mootool-update-ready=$token"
i=0
while [ "$i" -lt 90 ] && new_alive; do
  if ready_matches; then write_result success; exit 0; fi
  i=$((i+1)); sleep 1
done
# Never force-stop a live application. A timeout/modified profile is uncertain.
if new_alive; then write_result uncertain; exit 1; fi
if ready_matches; then write_result uncertain; exit 1; fi
if ! profile_unchanged; then write_result uncertain; exit 1; fi
# LaunchServices fallback for a direct macOS launch failure. If LaunchServices
# accepts the launch, we cannot assume process exit; retain the backup on timeout.
if [ "$exe" != "." ] && [ -x /usr/bin/open ]; then
  if /usr/bin/open -n "$target" --args "--user-data-dir=$profile" "--mootool-update-ready=$token" >/dev/null 2>&1; then
    i=0
    while [ "$i" -lt 90 ]; do
      if ready_matches; then write_result success; exit 0; fi
      i=$((i+1)); sleep 1
    done
    write_result uncertain; exit 1
  fi
  if ! profile_unchanged; then write_result uncertain; exit 1; fi
fi
if mv "$target" "$stage" && mv "$backup" "$target"; then
  rm -rf "$stage"; write_result rollback; launch_previous
else write_result failed; fi
`

export const powershellHelper = `param([int]$OldPid,[string]$Target,[string]$Stage,[string]$Backup,[string]$Exe,[string]$Profile,[string]$Token,[string]$Version,[string]$Started,[string]$Ready,[string]$Result)
$ErrorActionPreference = 'Stop'
$helper = Split-Path -Parent $Started
$critical = Join-Path $helper 'critical-files'
$snapshot = Join-Path $helper 'profile-snapshot'
function Write-Result([string]$Status) {
  $tmp = "$Result.$Token"
  [IO.File]::WriteAllText($tmp, $Status)
  Move-Item -LiteralPath $tmp -Destination $Result -Force
  [IO.File]::WriteAllText((Join-Path $helper 'done'),$Status)
}
function Profile-Fingerprint([bool]$Capture) {
  if ($Capture) { New-Item -Path $snapshot -ItemType Directory | Out-Null }
  $lines = @(); $total = [long]0; $i = 0
  foreach ($path in Get-Content -LiteralPath $critical -Encoding UTF8) {
    if (!$path) { continue }
    $i++
    if (!(Test-Path -LiteralPath $path)) { $lines += 'missing'; continue }
    $info = Get-Item -LiteralPath $path -Force
    if ($info.PSIsContainer -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Invalid snapshot file' }
    $total += $info.Length
    if ($total -gt 536870912) { throw 'Profile exceeds snapshot limit' }
    $digest = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
    if ($Capture) {
      $copy = Join-Path $snapshot "$i"
      Copy-Item -LiteralPath $path -Destination $copy
      if ((Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash -cne $digest -or
          (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -cne $digest) { throw 'Profile changed during snapshot' }
    }
    $lines += $digest
  }
  return ($lines -join '|')
}
function Launch([string]$ReadyArg) {
  $command = [char]34 + '--user-data-dir=' + $Profile + [char]34
  if ($ReadyArg) { $command += ' ' + $ReadyArg }
  Start-Process -FilePath $Target -ArgumentList $command -PassThru
}
function Move-Retry([string]$From,[string]$To) {
  for ($i=0;$i -lt 30;$i++) {
    try { Move-Item -LiteralPath $From -Destination $To -ErrorAction Stop; return } catch { Start-Sleep -Seconds 1 }
  }
  throw 'Unable to replace locked portable application'
}
if (!(Test-Path -LiteralPath $Target -PathType Leaf) -or !(Test-Path -LiteralPath $Stage -PathType Leaf) -or (Test-Path -LiteralPath $Backup)) { exit 1 }
[IO.File]::WriteAllText($Started,'started')
for ($i=0;$i -lt 90 -and (Get-Process -Id $OldPid -ErrorAction SilentlyContinue);$i++) { Start-Sleep -Seconds 1 }
if (Get-Process -Id $OldPid -ErrorAction SilentlyContinue) { Write-Result failed; exit 1 }
try {
  $before = Profile-Fingerprint $true
  [IO.File]::WriteAllText((Join-Path $snapshot 'fingerprint'),$before)
} catch { Write-Result failed; Launch '' | Out-Null; exit 1 }
try { Move-Retry $Target $Backup } catch { Write-Result failed; Launch '' | Out-Null; exit 1 }
try { Move-Retry $Stage $Target } catch {
  try { Move-Retry $Backup $Target; Write-Result rollback; Launch '' | Out-Null } catch { Write-Result failed }
  exit 1
}
$p = $null
try { $p = Launch "--mootool-update-ready=$Token" } catch {}
for ($i=0;$i -lt 90;$i++) {
  if ($p -and $p.HasExited) { break }
  if ($p -and !$p.HasExited -and (Test-Path -LiteralPath $Ready) -and ([IO.File]::ReadAllText($Ready) -eq "$Token $Version")) {
    Write-Result success
    exit 0
  }
  Start-Sleep -Seconds 1
}
if (($p -and !$p.HasExited) -or (Test-Path -LiteralPath $Ready)) { Write-Result uncertain; exit 1 }
try { if ((Profile-Fingerprint $false) -cne $before) { Write-Result uncertain; exit 1 } }
catch { Write-Result uncertain; exit 1 }
try { Move-Retry $Target $Stage; Move-Retry $Backup $Target; Remove-Item -LiteralPath $Stage -Force; Write-Result rollback; Launch '' | Out-Null }
catch { Write-Result failed }
`
