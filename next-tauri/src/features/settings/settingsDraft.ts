import type { AppSettings } from '../../platform/contracts/settings'

export function rebaseSettingsDraft(base: AppSettings, draft: AppSettings, current: AppSettings): AppSettings {
  return rebase(base, draft, current) as AppSettings
}

function rebase(base: unknown, draft: unknown, current: unknown): unknown {
  if (Object.is(base, draft)) return current
  if (!isRecord(base) || !isRecord(draft)) return draft

  const next = new Map(Object.entries(isRecord(current) ? current : {}))
  for (const [key, value] of Object.entries(draft)) {
    if (!Object.is(base[key], value)) next.set(key, rebase(base[key], value, next.get(key)))
  }
  for (const key of Object.keys(base)) {
    if (!Object.hasOwn(draft, key)) next.delete(key)
  }
  return Object.fromEntries(next)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
