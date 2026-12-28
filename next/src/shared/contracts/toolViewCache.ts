import type { ToolId } from './app'

/** These workspaces are deliberately resident after their first opening. */
export const residentToolIds = new Set<ToolId>(['mootool', 'json', 'quickNote'])
export const idleToolLimit = 3
export const idleToolMs = 120_000
export const toolCacheSweepMs = 15_000

export type ToolCacheProbeResult = 'clean' | 'protected' | 'busy'
export type IdleTool = { toolId: ToolId; idleSince: number }

/** Callers must exclude active, detached, dirty, busy and unready views first. */
export function selectIdleToolEvictions(eligible: readonly IdleTool[], now: number, limit = idleToolLimit, ttl = idleToolMs): ToolId[] {
  const ordered = eligible.filter(item => !residentToolIds.has(item.toolId)).sort((a, b) => a.idleSince - b.idleSince)
  const excess = Math.max(0, ordered.length - limit)
  return ordered.filter((item, index) => index < excess || now - item.idleSince >= ttl).map(item => item.toolId)
}

/** The non-native, shared renderer has no per-view IPC ownership. Only clearly
 * local tools may be cleared there, and then only before any interaction. */
export const fallbackCleanTools = new Set<ToolId>([
  'uaParse', 'protobuf', 'encode', 'crypto', 'cron', 'ymlProperties', 'timeConvert', 'reformat'
])
