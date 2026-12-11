export interface UserTextFile {
  name: string
  path: string
  content: string
}

export interface UserFilesApi {
  pickText(kind?: 'text' | 'source' | 'json'): Promise<UserTextFile | null>
  exportText(defaultName: string, content: string, kind?: 'source'): Promise<string | null>
  exportDataUrl(defaultName: string, dataUrl: string): Promise<string | null>
}
