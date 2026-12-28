import type { EnvironmentEntry } from '@/shared/contracts/system'

/** Export only the rows in the active scope/filter; masking never embeds the value. */
export function formatEnvironmentRows(entries: readonly EnvironmentEntry[], includeValues = false): string {
  return entries.map(({ key, value }) => `${key}=${includeValues ? value : '[REDACTED]'}`).join('\n')
}
