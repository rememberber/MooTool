import textFileFilters from './textFileFilters.json'

export type TextFileKind = keyof typeof textFileFilters
export const textFileLimit = 20 * 1024 * 1024

export function acceptedTextFiles(kind: TextFileKind): string {
  return textFileFilters[kind].extensions.map(extension => '.' + extension).join(',')
}

export function defaultTextFileName(value: string, kind: TextFileKind): string {
  const extension = kind === 'source' ? 'txt' : textFileFilters[kind].extensions[0]
  const base = value.split(/[/\\]/).pop() ?? ''
  const name = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 120) || 'untitled'
  return name.includes('.') ? name : name + '.' + extension
}

export interface UserTextFile {
  name: string
  path: string
  content: string
}

export interface UserFilesApi {
  pickText(kind?: TextFileKind): Promise<UserTextFile | null>
  exportText(defaultName: string, content: string, kind?: TextFileKind): Promise<string | null>
  exportDataUrl(defaultName: string, dataUrl: string): Promise<string | null>
}
