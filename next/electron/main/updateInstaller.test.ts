// @vitest-environment node
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { isSupportedPortableName, markUpdateReady, posixHelper, readInstallResult } from './updateInstaller'

const run = promisify(execFile)

async function fixture(healthy: boolean, mutate = false) {
  const root = await mkdtemp(join(tmpdir(), 'mootool-ota-helper-test-'))
  const profile = join(root, 'profile')
  const updates = join(profile, 'pending-updates')
  const token = randomUUID()
  const helper = join(updates, 'install-' + token)
  await mkdir(helper, { recursive: true })
  const stage = join(root, '.mootool-electron-stage-' + token)
  const backup = join(root, '.mootool-electron-backup-' + token)
  const target = join(root, 'MooTool fixture')
  const ready = join(helper, 'ready')
  const started = join(helper, 'started')
  const result = join(updates, 'last-install.txt')
  const program = join(helper, 'install.sh')
  const original = '#!/bin/sh\nprintf old > "' + join(root, 'old-relaunched') + '"\n'
  const candidate = healthy ? '#!/bin/sh\n' +
    'printf "candidate" > "' + join(root, 'new-started') + '"\n' +
    'printf "' + token + ' 1.1.0" > "' + ready + '"\n' +
    'sleep 3\n' : '#!/bin/sh\n' + (mutate ? 'printf changed > "' + join(profile, 'user-note.txt') + '"\n' : '') + 'exit 42\n'
  await writeFile(target, original, { mode: 0o700 })
  await writeFile(stage, candidate, { mode: 0o700 })
  await writeFile(program, posixHelper, { mode: 0o700 })
  await writeFile(join(profile, 'user-note.txt'), 'keep me')
  await writeFile(join(helper, 'critical-files'), join(profile, 'user-note.txt') + '\n')
  const old = spawn('/bin/sh', ['-c', 'exit 0'])
  await new Promise<void>(resolve => old.once('exit', () => resolve()))
  return { root, profile, updates, token, helper, stage, backup, target, ready, started, result, program, original, candidate, oldPid: String(old.pid) }
}

describe.skipIf(process.platform === 'win32')('POSIX replacement helper', () => {
  for (const healthy of [true, false]) {
    it(healthy ? 'commits only a running ready application and preserves profile' : 'restores the original after failed startup, leaving user data untouched', async () => {
      const f = await fixture(healthy)
      try {
        await run('/bin/sh', [f.program, f.oldPid, f.target, f.stage, f.backup, '.', f.profile, f.token, '1.1.0', f.started, f.ready, f.result], { timeout: 20_000 })
        expect(await readInstallResult(f.profile)).toBe(healthy ? 'success' : 'rollback')
        expect(await readFile(f.target, 'utf8')).toBe(healthy ? f.candidate : f.original)
        expect(await readFile(join(f.profile, 'user-note.txt'), 'utf8')).toBe('keep me')
        if (healthy) {
          expect(await readFile(f.backup, 'utf8')).toBe(f.original)
          expect(await readFile(join(f.helper, 'profile-snapshot', '1'), 'utf8')).toBe('keep me')
        } else await expect(lstat(f.backup)).rejects.toMatchObject({ code: 'ENOENT' })
        await access(f.started)
      } finally { await rm(f.root, { recursive: true, force: true }) }
    }, 25_000)
  }
  it('preserves both versions and newer profile if failed startup changed data', async () => {
    const f = await fixture(false, true)
    try {
      await expect(run('/bin/sh', [f.program, f.oldPid, f.target, f.stage, f.backup, '.', f.profile, f.token, '1.1.0', f.started, f.ready, f.result], { timeout: 20_000 })).rejects.toThrow()
      expect(await readInstallResult(f.profile)).toBe('uncertain')
      expect(await readFile(f.target, 'utf8')).toBe(f.candidate)
      expect(await readFile(f.backup, 'utf8')).toBe(f.original)
      expect(await readFile(join(f.profile, 'user-note.txt'), 'utf8')).toBe('changed')
      expect(await readFile(join(f.helper, 'profile-snapshot', '1'), 'utf8')).toBe('keep me')
    } finally { await rm(f.root, { recursive: true, force: true }) }
  }, 25_000)
})

it('recognizes original portable filename after multiple successful updates', () => {
  expect(isSupportedPortableName('MooTool-Next-Electron-1.4.1-win-x64-portable.exe', '1.6.0')).toBe(true)
  expect(isSupportedPortableName('MooTool-Next-Electron-1.7.0-win-x64-portable.exe', '1.6.0')).toBe(false)
  expect(isSupportedPortableName('unrelated.exe', '1.6.0')).toBe(false)
})

it('startup marker requires a private exact-token plan and matching running version', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mootool-ota-ready-test-'))
  const token = randomUUID()
  const directory = join(root, 'pending-updates', 'install-' + token)
  await mkdir(directory, { recursive: true })
  try {
    await writeFile(join(directory, 'plan.json'), JSON.stringify({ token, version: '1.2.0' }))
    expect(await markUpdateReady(root, '1.1.0', ['--mootool-update-ready=' + token])).toBe(false)
    expect(await markUpdateReady(root, '1.2.0', ['--mootool-update-ready=../../outside'])).toBe(false)
    expect(await markUpdateReady(root, '1.2.0', ['--mootool-update-ready=' + token])).toBe(true)
    expect(await readFile(join(directory, 'ready'), 'utf8')).toBe(token + ' 1.2.0')
  } finally { await rm(root, { recursive: true, force: true }) }
})
