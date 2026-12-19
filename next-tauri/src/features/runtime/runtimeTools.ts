import { runtimeDirectoryLimit } from '../../platform/contracts/settings'

export type RuntimeToolErrorCode = 'unclosedArguments' | 'argumentLimit' | 'codeLimit' | 'directoryLimit'

export class RuntimeToolError extends Error {
  constructor(readonly code: RuntimeToolErrorCode) {
    super(`RUNTIME_TOOL_${code}`)
    this.name = 'RuntimeToolError'
  }
}

export function validateRuntimeInput(code: string, directory: string) {
  if (code.length > 1024 * 1024 || new TextEncoder().encode(code).byteLength > 1024 * 1024) {
    throw new RuntimeToolError('codeLimit')
  }
  if (directory.length > runtimeDirectoryLimit || directory.includes('\0')) throw new RuntimeToolError('directoryLimit')
}

export function parseRuntimeArguments(value: string): string[] {
  const result: string[] = []; let current = ''; let quote = ''; let escaped = false
  const push = () => { if (current) result.push(current); current = '' }
  for (const character of value.trim()) {
    if (escaped) { current += character; escaped = false }
    else if (character === '\\' && quote !== "'") escaped = true
    else if (quote) { if (character === quote) quote = ''; else current += character }
    else if (character === '"' || character === "'") quote = character
    else if (/\s/.test(character)) push()
    else current += character
  }
  if (escaped || quote) throw new RuntimeToolError('unclosedArguments')
  push()
  if (result.length > 40 || result.some(item => item.length > 1000 || item.includes('\0'))) {
    throw new RuntimeToolError('argumentLimit')
  }
  return result
}

export async function formatRuntimeSource(value: string, runtime: 'java' | 'groovy' | 'python' | 'node'): Promise<string> {
  if (!value.trim()) return ''
  if (runtime === 'node') {
    const [{ format }, babel, estree] = await Promise.all([
      import('prettier/standalone'),
      import('prettier/plugins/babel'),
      import('prettier/plugins/estree')
    ])
    return (await format(value, {
      parser: 'babel',
      plugins: [babel.default, estree.default],
      printWidth: 100,
      tabWidth: 2,
      semi: false,
      singleQuote: true,
      endOfLine: 'lf'
    })).trimEnd()
  }
  if (runtime === 'java') {
    const { formatCode } = await import('../reformat/reformatTools')
    return formatCode(value, 'java')
  }
  return value
    .replace(/\t/g, '    ')
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .join('\n')
    .trimEnd()
}
