import { invoke } from '@tauri-apps/api/core'
import { diagnosticsApi } from '../../platform/api/diagnosticsApi'
import {
  mergeProcessEntries, parseEnvironmentContent, updateEnvironmentContent,
  type EnvironmentEntry, type EnvironmentSnapshot
} from './environmentFile'

export type PersistentScope = 'user' | 'system'
const previewKey = (scope: PersistentScope) => `mootool-next-tauri:environment-${scope}`
const modifiedKey = 'mootool-next-tauri:environment-modified-keys'

interface PersistentEnvironment {
  user: Record<string, string>
  system: Record<string, string>
  modifiedKeys: string[]
}

function sortedEntries(values: Record<string, string>): EnvironmentEntry[] {
  return Object.entries(values).map(([key, value]) => ({ key, value })).sort((a, b) => a.key.localeCompare(b.key))
}

function previewModifiedKeys(): string[] {
  const keys: unknown = JSON.parse(sessionStorage.getItem(modifiedKey) ?? '[]')
  return Array.isArray(keys) ? keys.filter(key => typeof key === 'string') : []
}

async function readPersistent() {
  if (window.__TAURI_INTERNALS__) {
    const { user, system, modifiedKeys } = await invoke<PersistentEnvironment>('read_persistent_environment')
    return { user: sortedEntries(user), system: sortedEntries(system), modifiedKeys }
  }
  return {
    user: parseEnvironmentContent(localStorage.getItem(previewKey('user')) ?? ''),
    system: parseEnvironmentContent(localStorage.getItem(previewKey('system')) ?? ''),
    modifiedKeys: previewModifiedKeys()
  }
}

export async function readEnvironmentSnapshot(): Promise<EnvironmentSnapshot> {
  const [variables, { user, system, modifiedKeys }, info] = await Promise.all([
    diagnosticsApi.environment(true), readPersistent(), readRuntimeProcess()
  ])
  const inherited = variables.map(({ name, value }) => ({ key: name, value }))
  return {
    user, system,
    environment: mergeProcessEntries(inherited, user, system, modifiedKeys, info.platform === 'win32'),
    runtime: runtimeProperties(info)
  }
}

export async function updateEnvironmentVariable(scope: PersistentScope, key: string, value?: string): Promise<void> {
  if (window.__TAURI_INTERNALS__) {
    await invoke('update_environment_variable', { scope, key, value: value ?? null })
    return
  }
  const storageKey = previewKey(scope)
  const current = localStorage.getItem(storageKey) ?? ''
  const next = updateEnvironmentContent(current, key, value, shellExport(scope))
  const modified = new Set(previewModifiedKeys()).add(key)
  localStorage.setItem(storageKey, next)
  sessionStorage.setItem(modifiedKey, JSON.stringify([...modified]))
}

interface RuntimeProcessInfo {
  platform: string
  arch: string
  execPath: string
  cwd: string
}

function runtimeProperties(info: RuntimeProcessInfo): EnvironmentEntry[] {
  const locale = Intl.DateTimeFormat().resolvedOptions()
  return [
    ['process.version', ''],
    ['process.versions.electron', ''],
    ['process.versions.chrome', ''],
    ['process.versions.node', ''],
    ['process.execPath', info.execPath],
    ['process.platform', info.platform],
    ['process.arch', info.arch],
    ['process.cwd', info.cwd],
    ['process.locale', locale.locale],
    ['process.timeZone', locale.timeZone ?? '']
  ].map(([key, value]) => ({ key, value })).sort((left, right) => left.key.localeCompare(right.key))
}

function browserRuntimeProcess(): RuntimeProcessInfo {
  const agent = navigator.userAgent
  const platform = /Win/.test(navigator.platform) ? 'win32' : /Linux/.test(navigator.platform) ? 'linux' : /Mac/.test(navigator.platform) ? 'darwin' : navigator.platform
  const arch = /arm64|aarch64/i.test(agent) ? 'arm64' : /x64|x86_64|Win64|WOW64/i.test(agent) ? 'x64' : /i686|ia32/i.test(agent) ? 'ia32' : ''
  return { platform, arch, execPath: '', cwd: '' }
}

async function readRuntimeProcess(): Promise<RuntimeProcessInfo> {
  if (window.__TAURI_INTERNALS__) return invoke<RuntimeProcessInfo>('read_runtime_process')
  return browserRuntimeProcess()
}

function shellExport(scope: PersistentScope): boolean {
  return scope === 'user' || /Mac|iPhone|iPad/.test(navigator.platform + navigator.userAgent)
}
