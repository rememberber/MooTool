export type RenameOptions = {
  find: string; replacement: string; prefix: string; suffix: string
  caseSensitive: boolean; preserveExtension: boolean; regex: boolean; replaceAll: boolean
  numbering: boolean; start: number; width: number; separator: string
}
export const defaultRenameOptions: RenameOptions = {
  find: '', replacement: '', prefix: '', suffix: '', caseSensitive: true,
  preserveExtension: true, regex: false, replaceAll: true, numbering: false, start: 1, width: 3, separator: '_'
}
export type RenamePreset = { name: string; options: RenameOptions }
export const maxRenamePresets = 30
export function renamePresetKey(name: string): string { return name.trim().normalize('NFC').toLowerCase() }

export function validRenamePresetName(name: unknown): name is string {
  return typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 64 && !/[\u0000-\u001f\u007f]/.test(name)
}

/** Normalize existing settings and bound persisted collections. No matching is done here. */
export function normalizeRenamePresets(value: unknown): RenamePreset[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const result: RenamePreset[] = []
  for (const entry of value.slice(0, maxRenamePresets)) {
    if (!entry || typeof entry !== 'object' || !validRenamePresetName(entry.name)) continue
    const name = entry.name.trim()
    const key = renamePresetKey(name)
    if (seen.has(key)) continue
    try {
      result.push({ name, options: normalizeRenameOptions(entry.options) })
      seen.add(key)
    } catch { /* Ignore malformed legacy/imported settings, without executing any rules. */ }
  }
  return result
}

export type RenameFile = { id: string; name: string; path: string }
export type RenameIssue = 'invalidName' | 'duplicate' | 'occupied' | 'changed' | 'sameFile'
export type RenameRow = RenameFile & { newName: string; status: 'ready' | 'unchanged' | 'conflict'; issue?: RenameIssue }
export type RenamePreview = { token: string | null; rows: RenameRow[]; changedCount: number }
export type RenameStatus = { undoAvailable: boolean; recoveryRequired: boolean; journalPath: string }
export type RenameResult = { changedCount: number; files: RenameFile[]; status: RenameStatus }

export function normalizeRenameOptions(value: unknown): RenameOptions {
  if (!value || typeof value !== 'object') throw new Error('batchRename.error.options')
  const source = value as Record<string, unknown>
  for (const key of ['find', 'replacement', 'prefix', 'suffix', 'separator'] as const) {
    if (typeof source[key] !== 'string' || source[key].length > 120) throw new Error('batchRename.error.options')
  }
  for (const key of ['caseSensitive', 'preserveExtension', 'numbering'] as const) {
    if (typeof source[key] !== 'boolean') throw new Error('batchRename.error.options')
  }
  if (!Number.isInteger(source.start) || Number(source.start) < 0 || Number(source.start) > 1_000_000
    || !Number.isInteger(source.width) || Number(source.width) < 1 || Number(source.width) > 8) throw new Error('batchRename.error.options')
  // Earlier callers had neither flag; retain literal replacement of all matches.
  for (const key of ['regex', 'replaceAll'] as const) {
    if (source[key] !== undefined && typeof source[key] !== 'boolean') throw new Error('batchRename.error.options')
  }
  const options = Object.fromEntries(Object.keys(defaultRenameOptions).map((key) => [key, source[key] ?? defaultRenameOptions[key as keyof RenameOptions]])) as RenameOptions
  if (options.regex && options.find) {
    try { new RegExp(options.find, 'u') } catch { throw new Error('batchRename.error.regexSyntax') }
    // Capture expansion is deliberately limited: whole match, numbered captures and literal dollar.
    // Actual capture references are checked against the compiled pattern in the worker.
    for (let i = 0; i < options.replacement.length; i += 1) {
      if (options.replacement[i] !== '$') continue
      const token = options.replacement.slice(i + 1).match(/^(?:\$|&|[1-9][0-9]?(?![0-9]))/)?.[0]
      if (!token) throw new Error('batchRename.error.regexReplacement')
      i += token.length
    }
  }
  return options
}

export function renameParts(name: string, options: RenameOptions): { stem: string; extension: string } {
  const dot = name.lastIndexOf('.')
  const split = options.preserveExtension && dot > 0 ? dot : name.length
  return { stem: name.slice(0, split), extension: name.slice(split) }
}

export function assembleRenameCandidate(stem: string, extension: string, options: RenameOptions, index: number): string {
  const number = options.numbering ? options.separator + String(options.start + index).padStart(options.width, '0') : ''
  return options.prefix + stem + options.suffix + number + extension
}

/** Literal-only synchronous path. User-supplied regex matching must run in the bounded worker. */
export function renameCandidate(name: string, options: RenameOptions, index: number): string {
  let { stem, extension } = renameParts(name, options)
  if (options.find) {
    if (options.regex) throw new Error('batchRename.error.regexWorker')
    const escaped = options.find.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&')
    // User text is escaped: replacement is literal and never evaluated as regex.
    stem = stem.replace(new RegExp(escaped, (options.replaceAll ? 'g' : '') + (options.caseSensitive ? '' : 'i')), () => options.replacement)
  }
  return assembleRenameCandidate(stem, extension, options, index)
}

export function validRenameName(name: string): boolean {
  return Boolean(name) && name !== '.' && name !== '..'
    && !/[<>:"/\\|?*\u0000-\u001f]/.test(name) && !/[. ]$/.test(name)
    && !/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)
    && new TextEncoder().encode(name).length <= 255
}

export function renameNameKey(name: string): string { return name.normalize('NFC').toLowerCase() }
