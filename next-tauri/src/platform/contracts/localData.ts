export type QuickNoteSyntax =
  | 'text/plain'
  | 'text/markdown'
  | 'application/json'
  | 'text/java'
  | 'text/javascript'
  | 'text/typescript'
  | 'text/python'
  | 'text/html'
  | 'text/xml'
  | 'text/yaml'
  | 'text/sql'

const QUICK_NOTE_SYNTAX: Record<string, QuickNoteSyntax> = {
  plain: 'text/plain',
  markdown: 'text/markdown',
  json: 'application/json',
  java: 'text/java',
  javascript: 'text/javascript',
  typescript: 'text/typescript',
  python: 'text/python',
  html: 'text/html',
  xml: 'text/xml',
  yaml: 'text/yaml',
  sql: 'text/sql',
  'text/plain': 'text/plain',
  'text/markdown': 'text/markdown',
  'application/json': 'application/json',
  'text/java': 'text/java',
  'text/javascript': 'text/javascript',
  'text/typescript': 'text/typescript',
  'text/python': 'text/python',
  'text/html': 'text/html',
  'text/xml': 'text/xml',
  'text/yaml': 'text/yaml',
  'text/sql': 'text/sql'
}

export function normalizeNoteSyntax(value: unknown): QuickNoteSyntax {
  return typeof value === 'string' ? QUICK_NOTE_SYNTAX[value] ?? 'text/plain' : 'text/plain'
}

export interface QuickNote {
  style?: string
  id: string
  title: string
  content: string
  tags: string[]
  color: 'default' | 'coral' | 'yellow' | 'green' | 'blue' | 'purple' | 'red'
  folderPath: string
  editorFont: 'default' | 'mono' | 'serif'
  lineHeight: 'compact' | 'normal' | 'relaxed'
  fontSize: number
  fontName: string
  lineSpacing: number
  relativePath: string
  lineWrapping: boolean
  syntax: QuickNoteSyntax
  pinned: boolean
  createdAt: number
  updatedAt: number
}

export function sameQuickNote(note: QuickNote, other: QuickNote | undefined): boolean {
  if (!other) return false
  return (Object.keys(note) as (keyof QuickNote)[]).every((key) =>
    key === 'tags'
      ? note.tags.length === other.tags.length && note.tags.every((tag, index) => tag === other.tags[index])
      : note[key] === other[key]
  )
}

export interface CreateQuickNoteInput {
  content?: string
  syntax?: QuickNoteSyntax
  title: string
  parentPath: string
  fontName: string
  fontSize: number
  lineWrap: boolean
}

export interface QuickNoteFolder {
  path: string
  createdAt: number
  updatedAt: number
}

export interface ToolFavorite {
  id: string
  toolId: string
  name: string
  payloadJson: string
  createdAt: number
  updatedAt: number
}

export type NamedFavoriteKind = 'regex' | 'cron' | 'color'

export interface NamedFavorite {
  id: number
  kind: NamedFavoriteKind
  folderId: number
  name: string
  value: string
  description: string
  createTime: string
}

export interface SaveNamedFavoriteInput {
  id?: number
  kind: NamedFavoriteKind
  folderId?: number
  name: string
  value: string
  description?: string
}

export interface FavoriteFolder {
  id: number
  kind: NamedFavoriteKind
  title: string
  createTime: string
}

export interface QuickNoteAttachment {
  name: string
  relativePath: string
  markdown: string
  dataUrl: string
}

export type BoardMessageColor = 'blue' | 'green' | 'yellow' | 'pink' | 'purple' | 'gray'

export interface BoardMessage {
  id: string
  content: string
  color: BoardMessageColor
  pinned: boolean
  createdAt: number
  updatedAt: number
}

export interface FuncHistoryRecord {
  id: number
  funcType: string
  summary: string
  inputText: string
  outputText: string
  extraData: string | null
  createTime: string
}

export interface SaveFuncHistoryInput {
  funcType: string
  summary?: string
  inputText: string
  outputText: string
  extraData?: string | null
}

export interface LocalDataApi {
  listNotes(): Promise<QuickNote[]>
  ensureNoteWorkspaceDocument(workspace: string): Promise<QuickNote | null>
  watchNotes(onChange: () => void): Promise<() => void>
  saveNote(note: QuickNote, expectedWorkspace?: string, expectedNote?: QuickNote): Promise<QuickNote>
  createNote(input: CreateQuickNoteInput, expectedWorkspace: string): Promise<QuickNote>
  duplicateNote(relativePath: string, expectedWorkspace: string): Promise<QuickNote>
  moveNoteEntry(relativePath: string, targetDirectory: string, expectedWorkspace: string): Promise<QuickNote>
  renameNoteEntry(relativePath: string, name: string, expectedWorkspace: string): Promise<QuickNote>
  deleteNote(expectedNote: QuickNote, expectedWorkspace: string): Promise<boolean>
  revealNoteEntry(relativePath: string, expectedWorkspace: string): Promise<void>
  exportNotes(relativePaths: string[], expectedWorkspace: string): Promise<number | null>
  openNoteVault(expectedWorkspace: string): Promise<void>
  openNoteLink(href: string): Promise<void>
  listNoteFolders(): Promise<QuickNoteFolder[]>
  saveNoteFolder(folder: QuickNoteFolder, expectedWorkspace: string): Promise<QuickNoteFolder>
  renameNoteFolder(path: string, nextPath: string, updatedAt: number, expectedWorkspace: string): Promise<QuickNoteFolder[]>
  deleteNoteFolder(path: string, expectedWorkspace: string): Promise<number>
  listToolFavorites(toolId: string): Promise<ToolFavorite[]>
  saveToolFavorite(favorite: ToolFavorite): Promise<ToolFavorite>
  deleteToolFavorite(id: string): Promise<boolean>
  listFavoriteFolders(kind: NamedFavoriteKind): Promise<FavoriteFolder[]>
  createFavoriteFolder(kind: NamedFavoriteKind, title: string): Promise<FavoriteFolder>
  renameFavoriteFolder(id: number, title: string): Promise<FavoriteFolder>
  deleteFavoriteFolder(id: number): Promise<void>
  listNamedFavorites(kind: NamedFavoriteKind, folderId?: number): Promise<NamedFavorite[]>
  saveNamedFavorite(input: SaveNamedFavoriteInput): Promise<NamedFavorite>
  deleteNamedFavorite(id: number): Promise<boolean>
  moveNamedFavorite(id: number, direction: -1 | 1): Promise<void>
  listFuncHistory(funcType: string, keyword?: string): Promise<FuncHistoryRecord[]>
  saveFuncHistory(input: SaveFuncHistoryInput): Promise<FuncHistoryRecord | null>
  deleteFuncHistory(id: number): Promise<boolean>
  clearFuncHistory(funcType: string): Promise<number>
  getToolDraft(kind: 'regex' | 'calculator'): Promise<string | null>
  saveToolDraft(kind: 'regex' | 'calculator', value: string): Promise<void>
  listMessages(): Promise<BoardMessage[]>
  saveMessage(message: BoardMessage): Promise<BoardMessage>
  deleteMessage(id: string): Promise<boolean>
  listHostProfiles(keyword?: string, includeContent?: boolean): Promise<HostProfile[]>
  saveHostProfile(profile: SaveHostProfileInput): Promise<HostProfile>
  deleteHostProfile(id: number): Promise<boolean>
  listTranslationWords(keyword?: string): Promise<TranslationWord[]>
  saveTranslationWord(word: SaveTranslationWordInput): Promise<TranslationWord>
  deleteTranslationWord(id: number): Promise<boolean>
  listTranslationHistory(keyword?: string): Promise<TranslationHistory[]>
  deleteTranslationHistory(id: number): Promise<boolean>
  clearTranslationHistory(): Promise<number>
}

export interface SaveHostProfileInput {
  id?: number
  name: string
  content: string
}

export interface HostProfile {
  id: number
  name: string
  content: string
  createTime: string
  modifiedTime: string
}

export interface SaveTranslationWordInput {
  id?: number
  sourceText: string
  targetText: string
  sourceLang: string
  targetLang: string
  remark: string
}

export interface TranslationWord extends SaveTranslationWordInput {
  id: number
  createTime: string
  modifiedTime: string
}

export interface TranslationHistory {
  id: number
  sourceText: string
  targetText: string
  sourceLang: string
  targetLang: string
  translatorType: 'google' | 'bing' | 'deepl'
  createTime: string
}
