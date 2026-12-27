import { lstat, readFile, readdir, realpath, rm, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const run = promisify(execFile)
async function removeVerifiedOwnedDirectory(path: string): Promise<void> {
  if (process.platform === 'darwin') await run('/bin/rm', ['-rf', path], { timeout: 120000 })
  else await rm(path, { recursive: true, force: true })
}
const DAY = 24 * 60 * 60 * 1000
export const UPDATE_CLEANUP_INTERVAL = 6 * 60 * 60 * 1000
const asset = /^MooTool-Next-Electron-[0-9][A-Za-z0-9.+-]{0,120}-(?:mac-(?:arm64|x64)\.(?:dmg|zip)|win-x64-(?:setup|portable)\.exe|linux-x64\.(?:AppImage|deb))$/
const partial = /^\.(MooTool-Next-Electron-.+)\.\d+(?:-[0-9a-f-]{36})?\.download$/
const helper = /^install-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/
/** Only remove recognized updater files; never follow links or external recovery backups. */
export async function cleanupUpdateFiles(directory: string, isProtected: (fileName: string) => boolean = () => false, now = Date.now()): Promise<void> {
  let entries
  try {
    const root = await lstat(directory)
    if (!root.isDirectory() || root.isSymbolicLink()) return
    entries = await readdir(directory, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  for (const entry of entries.slice(0, 500)) {
    if (isProtected(entry.name)) continue
    const path = join(directory, entry.name)
    try {
      if (entry.isDirectory() && helper.test(entry.name)) {
        const info = await lstat(path)
        if (info.isSymbolicLink() || now - info.mtimeMs < 7 * DAY) continue
        const planFile = join(path, 'plan.json')
        const doneFile = join(path, 'done')
        const [planStat, doneStat] = await Promise.all([lstat(planFile), lstat(doneFile)])
        if (!planStat.isFile() || planStat.isSymbolicLink() || planStat.size > 4096 ||
            !doneStat.isFile() || doneStat.isSymbolicLink() || doneStat.size > 32) continue
        const plan = JSON.parse(await readFile(planFile, 'utf8')) as {
          token?: string; target?: string; backup?: string; backupIdentity?: { dev?: number; ino?: number; kind?: string }
        }
        const done = (await readFile(doneFile, 'utf8')).trim()
        // Failed/uncertain plans and their backups are never automatically deleted.
        if (plan.token !== helper.exec(entry.name)?.[1] || !['success', 'rollback'].includes(done)) continue
        if (done === 'success') {
          if (!plan.target || !plan.backup || !isAbsolute(plan.target) || !isAbsolute(plan.backup) ||
              plan.backup !== join(dirname(plan.target), '.mootool-electron-backup-' + plan.token) ||
              await realpath(dirname(plan.target)) !== resolve(dirname(plan.target))) continue
          const backup = await lstat(plan.backup).catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return null
            throw error
          })
          // Same-device inode proves it is the installation this plan renamed,
          // not an unrelated file subsequently placed at the same name.
          if (backup) {
            const identity = plan.backupIdentity
            if (!identity || !identity.ino || backup.ino !== identity.ino || backup.dev !== identity.dev ||
                backup.isSymbolicLink() || (identity.kind === 'app' ? !backup.isDirectory() : identity.kind !== 'file' || !backup.isFile())) continue
            if (isProtected(entry.name)) continue
            if (identity.kind === 'app') await removeVerifiedOwnedDirectory(plan.backup)
            else await rm(plan.backup, { force: true })
          }
        }
        if (!isProtected(entry.name)) await removeVerifiedOwnedDirectory(path)
        continue
      }
      if (!entry.isFile()) continue
      const partialMatch = partial.exec(entry.name)
      const isPartial = Boolean(partialMatch && asset.test(partialMatch[1]))
      if (!isPartial && !asset.test(entry.name)) continue
      const info = await lstat(path)
      if (!info.isFile() || info.isSymbolicLink() || now - info.mtimeMs < (isPartial ? DAY : 7 * DAY)) continue
      if (!isProtected(entry.name)) await unlink(path)
    } catch {
      // Best effort: no user dialog, no path/error details in logs, retry later.
    }
  }
}
