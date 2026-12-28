import { settingsApi } from './settingsApi'

/** Storage errors or unknown settings are always treated as private. */
export async function privacyAllowsAutomaticPersistence(): Promise<boolean> {
  try { return (await settingsApi.get()).privacy?.privateMode === false }
  catch { return false }
}
export function cryptoHistoryAllowed(funcType: string, operation?: string | null): boolean {
  return funcType.toLowerCase() !== 'crypto' || operation === 'random|uuid' || operation === 'digest|file'
}
