export const textCodeEditorLanguages = [
  'text',
  'json',
  'markdown',
  'java',
  'javascript',
  'typescript',
  'python',
  'xml',
  'html',
  'yaml',
  'sql'
] as const

export type TextCodeEditorLanguage = (typeof textCodeEditorLanguages)[number]

export function resolveTextCodeEditorLanguage(value?: string | null): TextCodeEditorLanguage {
  const normalized = value?.split(';', 1)[0].trim().toLocaleLowerCase() ?? ''
  if (!normalized) return 'text'
  if (normalized === 'json' || normalized === 'application/json' || normalized.endsWith('+json')) return 'json'
  if (normalized === 'markdown' || normalized === 'md' || normalized === 'text/markdown') return 'markdown'
  if (normalized === 'java' || normalized === 'text/java') return 'java'
  if (['javascript', 'js', 'node', 'text/javascript', 'application/javascript'].includes(normalized)) return 'javascript'
  if (['typescript', 'ts', 'text/typescript', 'application/typescript'].includes(normalized)) return 'typescript'
  if (normalized === 'python' || normalized === 'py' || normalized === 'text/python') return 'python'
  if (normalized === 'xml' || normalized === 'text/xml' || normalized === 'application/xml' || normalized.endsWith('+xml')) return 'xml'
  if (normalized === 'html' || normalized === 'text/html') return 'html'
  if (['yaml', 'yml', 'text/yaml', 'application/yaml', 'application/x-yaml'].includes(normalized)) return 'yaml'
  if (normalized === 'sql' || normalized === 'text/sql' || normalized === 'application/sql') return 'sql'
  return 'text'
}

const fileLanguages = {
  json: 'json',
  jsonc: 'json',
  md: 'markdown',
  markdown: 'markdown',
  java: 'java',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  xml: 'xml',
  html: 'html',
  htm: 'html',
  yml: 'yaml',
  yaml: 'yaml',
  sql: 'sql'
} as const satisfies Record<string, TextCodeEditorLanguage>

export const codeFileExtensions = Object.keys(fileLanguages)

export function codeFileLanguage(path: string): TextCodeEditorLanguage {
  const name = path.split(/[/\\]/).pop() ?? ''
  const extension = name.split('.').pop()?.toLowerCase() ?? ''
  return Object.hasOwn(fileLanguages, extension) ? fileLanguages[extension as keyof typeof fileLanguages] : 'text'
}
