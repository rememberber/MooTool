import type { SaveFuncHistoryInput } from './history'

/** Only an explicitly allowed low-sensitivity crypto operation may enter automatic history.
 * Treat encryption, decryption, encoding, compatible/rand password generation and hashing
 * arbitrary text as potentially secret-bearing. Never store their input/output by default.
 */
export function shouldPersistToolHistory(input: Pick<SaveFuncHistoryInput, 'funcType' | 'extraData'>): boolean {
  if (input.funcType.trim().toLowerCase() !== 'crypto') return true
  return input.extraData === 'random|uuid' || input.extraData === 'digest|file'
}
