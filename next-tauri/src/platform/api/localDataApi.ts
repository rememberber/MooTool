import { invoke } from './toolCacheGuard'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { listStoredHostProfiles, replaceStoredHostProfile, saveStoredHostProfile } from '../../features/host/hostProfileStore'
import { listStoredTranslationHistory, listStoredTranslationWords, saveStoredTranslationWord } from '../../features/translation/translationRecords'
import { privacyAllowsAutomaticPersistence } from './privacy'
import { createFuncHistoryStore } from './funcHistoryStore'
import { draftKey, workspaceInvoke } from './dataWorkspace'
import {
  normalizeNoteSyntax,
  sameQuickNote,
  type BoardMessage,
  type FuncHistoryRecord,
  type HostProfile,
  type LocalDataApi,
  type FavoriteFolder,
  type NamedFavorite,
  type NamedFavoriteKind,
  type SaveNamedFavoriteInput,
  type CreateQuickNoteInput,
  type QuickNote,
  type QuickNoteFolder,
  type ToolFavorite,
  type TranslationHistory,
  type TranslationWord
} from '../contracts/localData'

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>

const NOTES_KEY = 'mootool-next-tauri:quick-notes:v1'
const NOTE_FOLDERS_KEY = 'mootool-next-tauri:quick-note-folders:v1'
const TOOL_FAVORITES_KEY = 'mootool-next-tauri:tool-favorites:v1'
const MESSAGES_KEY = 'mootool-next-tauri:board-messages:v1'
const HOST_PROFILES_KEY = 'mootool-next-tauri:host-profiles:v2'
const TRANSLATION_WORDS_KEY = 'mootool-next-tauri:translation-words:v2'
const TRANSLATION_HISTORY_KEY = 'mootool-next-tauri:translation-history:v2'

export function createLocalDataApi(invokeCommand: Invoke = invoke): LocalDataApi {
  return {
    listNotes: () => invokeCommand<QuickNote[]>('list_quick_notes'),
    ensureNoteWorkspaceDocument: (workspace) => invokeCommand<QuickNote | null>('ensure_quick_note_workspace_document', { workspace }),
    watchNotes: async (onChange) => {
      const unlisten = await getCurrentWebview().listen('mootool://quick-note-vault-changed', onChange)
      try {
        await invokeCommand<void>('watch_quick_note_vault')
        return unlisten
      } catch (cause) {
        unlisten()
        throw cause
      }
    },
    saveNote: (note, expectedWorkspace, expectedNote) => invokeCommand<QuickNote>('save_quick_note', {
      note,
      ...(expectedWorkspace === undefined ? {} : { expectedWorkspace }),
      ...(expectedNote === undefined ? {} : { expectedNote })
    }),
    createNote: (input, expectedWorkspace) => invokeCommand<QuickNote>('create_quick_note', { input, expectedWorkspace }),
    duplicateNote: (relativePath, expectedWorkspace) => invokeCommand<QuickNote>('duplicate_quick_note', { relativePath, expectedWorkspace }),
    moveNoteEntry: (relativePath, targetDirectory, expectedWorkspace) => invokeCommand<QuickNote>('move_quick_note_entry', { relativePath, targetDirectory, expectedWorkspace }),
    renameNoteEntry: (relativePath, name, expectedWorkspace) => invokeCommand<QuickNote>('rename_quick_note_entry', { relativePath, name, expectedWorkspace }),
    deleteNote: (expectedNote, expectedWorkspace) => invokeCommand<boolean>('delete_quick_note', { expectedNote, expectedWorkspace }),
    revealNoteEntry: (relativePath, expectedWorkspace) => invokeCommand<void>('reveal_quick_note_entry', { relativePath, expectedWorkspace }),
    exportNotes: (relativePaths, expectedWorkspace) => invokeCommand<number | null>('export_quick_note_files', { relativePaths, expectedWorkspace }),
    openNoteVault: (expectedWorkspace) => invokeCommand<void>('open_quick_note_vault', { expectedWorkspace }),
    openNoteLink: (href) => invokeCommand<void>('open_quick_note_link', { href }),
    listNoteFolders: () => invokeCommand<QuickNoteFolder[]>('list_quick_note_folders'),
    saveNoteFolder: (folder, expectedWorkspace) => invokeCommand<QuickNoteFolder>('save_quick_note_folder', { folder, expectedWorkspace }),
    renameNoteFolder: (path, nextPath, updatedAt, expectedWorkspace) => invokeCommand<QuickNoteFolder[]>('rename_quick_note_folder', { path, nextPath, updatedAt, expectedWorkspace }),
    deleteNoteFolder: (path, expectedWorkspace) => invokeCommand<number>('delete_quick_note_folder', { path, expectedWorkspace }),
    listToolFavorites: (toolId) => invokeCommand<ToolFavorite[]>('list_tool_favorites', { toolId }),
    saveToolFavorite: (favorite) => invokeCommand<ToolFavorite>('save_tool_favorite', { favorite }),
    deleteToolFavorite: (id) => invokeCommand<boolean>('delete_tool_favorite', { id }),
    listFavoriteFolders: (kind) => invokeCommand<FavoriteFolder[]>('list_favorite_folders', { kind }),
    createFavoriteFolder: (kind, title) => invokeCommand<FavoriteFolder>('create_favorite_folder', { kind, title }),
    renameFavoriteFolder: (id, title) => invokeCommand<FavoriteFolder>('rename_favorite_folder', { id, title }),
    deleteFavoriteFolder: (id) => invokeCommand<void>('delete_favorite_folder', { id }),
    listNamedFavorites: (kind, folderId) => invokeCommand<NamedFavorite[]>('list_named_favorites', { kind, folderId }),
    saveNamedFavorite: (input) => invokeCommand<NamedFavorite>('save_named_favorite', { input }),
    deleteNamedFavorite: (id) => invokeCommand<boolean>('delete_named_favorite', { id }),
    moveNamedFavorite: (id, direction) => invokeCommand<void>('move_named_favorite', { id, direction }),
    listFuncHistory: (funcType, keyword = '') => invokeCommand<FuncHistoryRecord[]>('list_func_history', { funcType, keyword }),
    saveFuncHistory: (input) => invokeCommand<FuncHistoryRecord | null>('save_func_history', { input }),
    deleteFuncHistory: (id) => invokeCommand<boolean>('delete_func_history', { id }),
    clearFuncHistory: (funcType) => invokeCommand<number>('clear_func_history', { funcType }),
    getToolDraft: (kind) => invokeCommand<string | null>('get_tool_draft', { kind }),
    saveToolDraft: (kind, value) => invokeCommand<void>('save_tool_draft', { kind, value }),
    listMessages: () => invokeCommand<BoardMessage[]>('list_board_messages'),
    saveMessage: (message) => invokeCommand<BoardMessage>('save_board_message', { message }),
    deleteMessage: (id) => invokeCommand<boolean>('delete_board_message', { id }),
    listHostProfiles: (keyword = '', includeContent = true) => invokeCommand<HostProfile[]>('list_host_profiles', { keyword, includeContent }),
    saveHostProfile: (profile) => invokeCommand<HostProfile>('save_host_profile', { profile }),
    deleteHostProfile: (id) => invokeCommand<boolean>('delete_host_profile', { id }),
    listTranslationWords: (keyword = '') => invokeCommand<TranslationWord[]>('list_translation_words', { keyword }),
    saveTranslationWord: (word) => invokeCommand<TranslationWord>('save_translation_word', { word }),
    deleteTranslationWord: (id) => invokeCommand<boolean>('delete_translation_word', { id }),
    listTranslationHistory: (keyword = '') => invokeCommand<TranslationHistory[]>('list_translation_history', { keyword }),
    deleteTranslationHistory: (id) => invokeCommand<boolean>('delete_translation_history', { id }),
    clearTranslationHistory: () => invokeCommand<number>('clear_translation_history')
  }
}

function createBrowserLocalDataApi(workspace = ''): LocalDataApi {
  const scoped = (key: string) => workspace ? key + ':' + workspace : key
  const history = createFuncHistoryStore({
    getItem: key => window.localStorage.getItem(scoped(key)),
    setItem: (key, value) => window.localStorage.setItem(scoped(key), value)
  })
  const hosts = scoped(HOST_PROFILES_KEY)
  const words = scoped(TRANSLATION_WORDS_KEY)
  const translations = scoped(TRANSLATION_HISTORY_KEY)
  const favorites = scoped(NAMED_FAVORITES_KEY)
  return {
    listNotes: async () => readBrowserList<QuickNote>(NOTES_KEY).map(normalizeQuickNote),
    ensureNoteWorkspaceDocument: async () => null,
    watchNotes: async (onChange) => {
      const onStorage = (event: StorageEvent) => {
        if (event.key === null || event.key === NOTES_KEY || event.key === NOTE_FOLDERS_KEY) onChange()
      }
      window.addEventListener('storage', onStorage)
      return () => window.removeEventListener('storage', onStorage)
    },
    saveNote: async (note, _expectedWorkspace, expectedNote) => {
      const notes = readBrowserList<QuickNote>(NOTES_KEY).map(normalizeQuickNote)
      const existing = notes.find((item) => item.id === note.id)
      if (expectedNote && !sameQuickNote(expectedNote, existing)) {
        throw { code: 'conflict', message: 'Quick Note changed since it was opened' }
      }
      const normalized = normalizeQuickNote({ ...note, relativePath: note.relativePath || existing?.relativePath || '' })
      const relativePath = browserNotePath(normalized)
      if (existing && existing.relativePath !== relativePath && notes.some((item) => item.relativePath === relativePath)) {
        throw new Error('An entry with that name already exists')
      }
      const saved = { ...normalized, relativePath, id: existing && existing.id === existing.relativePath ? relativePath : note.id }
      writeBrowserList(NOTES_KEY, upsert(notes.filter((item) => item.id !== note.id), saved))
      return saved
    },
    createNote: async (input) => createBrowserNote(input),
    renameNoteEntry: async (relativePath, name) => {
      const notes = readBrowserList<QuickNote>(NOTES_KEY).map(normalizeQuickNote)
      const source = notes.find((note) => note.relativePath === relativePath || note.id === relativePath)
      if (!source) throw new Error('Vault entry does not exist')
      const title = name.trim()
      if (!title || title.length > 180 || /[\r\n\0]/.test(title)) throw new Error('Invalid title')
      const sanitized = title.replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '').trim()
      if (!sanitized) throw new Error('Invalid file name')
      const leaf = (source.relativePath || `${source.title || 'note'}.txt`).split('/').pop() ?? 'note.txt'
      const dot = leaf.lastIndexOf('.')
      const extension = dot > 0 ? leaf.slice(dot) : ''
      const nextLeaf = `${sanitized.slice(0, 180)}${extension}`
      const parent = source.folderPath
      const taken = notes.some((note) => note.id !== source.id && note.folderPath === parent && (note.relativePath || '').split('/').pop() === nextLeaf)
      if (taken) throw new Error('An entry with that name already exists')
      const nextPath = parent ? `${parent}/${nextLeaf}` : nextLeaf
      const renamed: QuickNote = {
        ...source,
        title,
        id: nextPath,
        relativePath: nextPath,
        updatedAt: Date.now()
      }
      writeBrowserList(NOTES_KEY, notes.map((note) => note.id === source.id ? renamed : note))
      return renamed
    },
    moveNoteEntry: async (relativePath, targetDirectory) => {
      const notes = readBrowserList<QuickNote>(NOTES_KEY).map(normalizeQuickNote)
      const source = notes.find((note) => note.relativePath === relativePath || note.id === relativePath)
      if (!source) throw new Error('Vault entry does not exist')
      const currentParent = source.folderPath
      if (currentParent === targetDirectory) return source
      const leaf = (source.relativePath || `${source.title || 'note'}.txt`).split('/').pop() ?? 'note.txt'
      const nextPath = uniqueBrowserNotePath(notes, targetDirectory ? `${targetDirectory}/${leaf}` : leaf)
      const moved: QuickNote = { ...source, folderPath: targetDirectory, relativePath: nextPath, id: nextPath }
      writeBrowserList(NOTES_KEY, notes.map((note) => note.id === source.id ? moved : note))
      return moved
    },
    duplicateNote: async (relativePath) => {
      const notes = readBrowserList<QuickNote>(NOTES_KEY).map(normalizeQuickNote)
      const source = notes.find((note) => note.relativePath === relativePath || note.id === relativePath)
      if (!source) throw new Error('Vault entry does not exist')
      const now = Date.now()
      const title = `${source.title.trim() || 'note'} Copy`
      if (title.length > 180) throw new Error('Invalid title')
      const path = uniqueBrowserNotePath(notes, browserNotePath({ ...source, title, relativePath: '' }))
      const copy: QuickNote = {
        ...source,
        id: path,
        title,
        pinned: false,
        relativePath: path,
        createdAt: now,
        updatedAt: now
      }
      writeBrowserList(NOTES_KEY, [copy, ...notes])
      return copy
    },
    deleteNote: async (expectedNote) => {
      const current = readBrowserList<QuickNote>(NOTES_KEY).map(normalizeQuickNote).find(note => note.id === expectedNote.id)
      if (!sameQuickNote(expectedNote, current)) throw { code: 'conflict', message: 'Quick Note changed since it was opened' }
      return deleteBrowserItem<QuickNote>(NOTES_KEY, expectedNote.id)
    },
    revealNoteEntry: async () => { throw new Error('Reveal in the file manager requires the Tauri desktop app') },
    exportNotes: async () => { throw new Error('Exporting quick notes requires the Tauri desktop app') },
    openNoteVault: async () => { throw new Error('Opening the quick note vault requires the Tauri desktop app') },
    openNoteLink: async (href) => {
      const input = href.trim()
      let url: URL
      try { url = new URL(input.startsWith('//') ? `https:${input}` : input) } catch { return }
      if (url.protocol === 'http:' || url.protocol === 'https:') window.open(url.href, '_blank', 'noopener,noreferrer')
    },
    listNoteFolders: async () => readFolderList(),
    saveNoteFolder: async (folder) => {
      const values = readFolderList()
      if (values.some((item) => item.path === folder.path)) throw new Error('An entry with that name already exists')
      const parent = folder.path.includes('/') ? folder.path.slice(0, folder.path.lastIndexOf('/')) : ''
      const notes = readBrowserList<QuickNote>(NOTES_KEY).map(normalizeQuickNote)
      const parentExists = !parent || values.some((item) => item.path === parent) || notes.some((note) => note.folderPath === parent || note.folderPath.startsWith(`${parent}/`))
      if (!parentExists) throw new Error('failed to create folder: parent does not exist')
      writeBrowserList(NOTE_FOLDERS_KEY, [folder, ...values])
      return folder
    },
    renameNoteFolder: async (path, nextPath, updatedAt) => {
      const rename = (value: string) => value === path ? nextPath : value.startsWith(`${path}/`) ? `${nextPath}${value.slice(path.length)}` : value
      const existing = readFolderList()
      const listed = readBrowserList<QuickNote>(NOTES_KEY).map(normalizeQuickNote)
      const exists = (path: string) => [...existing.map((folder) => folder.path), ...listed.map((note) => note.folderPath)]
        .some((value) => value === path || value.startsWith(`${path}/`))
      if (!exists(path)) throw new Error('Vault entry does not exist')
      if (exists(nextPath) || nextPath.startsWith(`${path}/`)) throw new Error('An entry with that name already exists')
      const folders = existing.map((folder) => rename(folder.path) === folder.path ? folder : { ...folder, path: rename(folder.path), updatedAt })
      const notes = listed.map((note) => {
        const folderPath = rename(note.folderPath)
        if (folderPath === note.folderPath) return note
        const relativePath = rename(note.relativePath)
        return { ...note, folderPath, relativePath, id: relativePath }
      })
      writeBrowserList(NOTE_FOLDERS_KEY, folders)
      writeBrowserList(NOTES_KEY, notes)
      return folders
    },
    deleteNoteFolder: async (path) => {
      const inside = (value: string) => value === path || value.startsWith(`${path}/`)
      const folders = readFolderList()
      const notes = readBrowserList<QuickNote>(NOTES_KEY).map(normalizeQuickNote)
      const moved = notes.filter((note) => inside(note.folderPath)).length
      writeBrowserList(NOTE_FOLDERS_KEY, folders.filter((folder) => !inside(folder.path)))
      writeBrowserList(NOTES_KEY, notes.filter((note) => !inside(note.folderPath)))
      return moved
    },
    listToolFavorites: async (toolId) => readToolFavorites().filter((item) => item.toolId === toolId).sort((left, right) => right.updatedAt - left.updatedAt),
    saveToolFavorite: async (favorite) => {
      const values = readToolFavorites()
      const existing = values.find((item) => item.toolId === favorite.toolId && item.name === favorite.name)
      const saved = existing ? { ...favorite, id: existing.id, createdAt: existing.createdAt } : favorite
      writeBrowserList(TOOL_FAVORITES_KEY, [saved, ...values.filter((item) => item.id !== saved.id && !(item.toolId === saved.toolId && item.name === saved.name))])
      return saved
    },
    listFavoriteFolders: async (kind) => listBrowserFavoriteFolders(favorites, kind),
    createFavoriteFolder: async (kind, title) => createBrowserFavoriteFolder(favorites, kind, title),
    renameFavoriteFolder: async (id, title) => renameBrowserFavoriteFolder(favorites, id, title),
    deleteFavoriteFolder: async (id) => { deleteBrowserFavoriteFolder(favorites, id) },
    listNamedFavorites: async (kind, folderId) => listBrowserNamedFavorites(favorites, kind, folderId),
    saveNamedFavorite: async (input) => saveBrowserNamedFavorite(favorites, input),
    deleteNamedFavorite: async (id) => deleteBrowserNamedFavorite(favorites, id),
    moveNamedFavorite: async (id, direction) => { moveBrowserNamedFavorite(favorites, id, direction) },
    deleteToolFavorite: async (id) => {
      const values = readToolFavorites()
      const next = values.filter((item) => item.id !== id)
      writeBrowserList(TOOL_FAVORITES_KEY, next)
      return next.length !== values.length
    },
    listFuncHistory: async (funcType, keyword = '') => history.list(funcType, keyword),
    saveFuncHistory: async (input) => await privacyAllowsAutomaticPersistence() ? history.save(input) : null,
    deleteFuncHistory: async (id) => history.delete(id),
    clearFuncHistory: async (funcType) => history.clear(funcType),
    getToolDraft: async (kind) => window.localStorage.getItem(draftKey(kind, workspace)),
    saveToolDraft: async (kind, value) => {
      if (!await privacyAllowsAutomaticPersistence()) return
      JSON.parse(value)
      window.localStorage.setItem(draftKey(kind, workspace), value)
    },
    listMessages: async () => readBrowserList<BoardMessage>(MESSAGES_KEY),
    saveMessage: async (message) => {
      writeBrowserList(MESSAGES_KEY, upsert(readBrowserList<BoardMessage>(MESSAGES_KEY), message))
      return message
    },
    deleteMessage: async (id) => deleteBrowserItem<BoardMessage>(MESSAGES_KEY, id),
    listHostProfiles: async (keyword = '', includeContent = true) => listStoredHostProfiles(readHostProfiles(hosts), keyword, includeContent),
    saveHostProfile: async (profile) => {
      const saved = saveStoredHostProfile(readHostProfiles(hosts), profile)
      writeBrowserList(hosts, replaceStoredHostProfile(readHostProfiles(hosts), saved))
      return saved
    },
    deleteHostProfile: async (id) => {
      const values = readHostProfiles(hosts)
      writeBrowserList(hosts, values.filter((profile) => profile.id !== id))
      return values.some((profile) => profile.id === id)
    },
    listTranslationWords: async (keyword = '') => listStoredTranslationWords(readTranslationWords(words), keyword),
    saveTranslationWord: async (word) => {
      const saved = saveStoredTranslationWord(readTranslationWords(words), word)
      writeBrowserList(words, listStoredTranslationWords([saved, ...readTranslationWords(words).filter((item) => item.id !== saved.id)]))
      return saved
    },
    deleteTranslationWord: async (id) => {
      const values = readTranslationWords(words)
      writeBrowserList(words, values.filter((word) => word.id !== id))
      return values.some((word) => word.id === id)
    },
    listTranslationHistory: async (keyword = '') => listStoredTranslationHistory(readTranslationHistory(translations), keyword),
    deleteTranslationHistory: async (id) => {
      const values = readTranslationHistory(translations)
      writeBrowserList(translations, values.filter((item) => item.id !== id))
      return values.some((item) => item.id === id)
    },
    clearTranslationHistory: async () => {
      const count = readTranslationHistory(translations).length
      window.localStorage.removeItem(translations)
      return count
    }
  }
}

function clampNoteFontSize(value: number): number {
  return Number.isFinite(value) ? Math.min(48, Math.max(8, Math.round(value))) : 14
}

function normalizeLineSpacing(value: number, lineHeight: QuickNote['lineHeight']): number {
  if (Number.isFinite(value)) return Math.round(Math.min(2, Math.max(1, value)) * 10) / 10
  if (lineHeight === 'compact') return 1
  if (lineHeight === 'relaxed') return 1.6
  return 1.2
}

function browserNotePath(note: Pick<QuickNote, 'title' | 'folderPath' | 'syntax' | 'relativePath'>): string {
  const extension = note.syntax === 'text/markdown' ? 'md'
    : note.syntax === 'application/json' ? 'json'
      : note.syntax === 'text/java' ? 'java'
        : note.syntax === 'text/javascript' ? 'js'
          : note.syntax === 'text/typescript' ? 'ts'
            : note.syntax === 'text/python' ? 'py'
              : note.syntax === 'text/html' ? 'html'
                : note.syntax === 'text/xml' ? 'xml'
                  : note.syntax === 'text/yaml' ? 'yaml'
                    : note.syntax === 'text/sql' ? 'sql'
                      : 'txt'
  const current = note.relativePath.trim()
  const leaf = current ? current.split('/').pop() ?? current : `${note.title.trim().replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '').trim().slice(0, 180) || 'note'}.${extension}`
  const stem = leaf.replace(/\.[^.]+$/, '') || 'note'
  const nextLeaf = `${stem}.${extension}`
  return note.folderPath ? `${note.folderPath}/${nextLeaf}` : nextLeaf
}

function noteFontName(note: Pick<QuickNote, 'fontName' | 'editorFont'>): string {
  const name = typeof note.fontName === 'string' ? note.fontName.slice(0, 120) : ''
  if (name.trim()) return name
  if (note.editorFont === 'mono') return 'ui-monospace'
  if (note.editorFont === 'serif') return 'Georgia'
  return ''
}

function normalizeQuickNote(note: QuickNote): QuickNote {
  const syntax = normalizeNoteSyntax(note.syntax)
  const normalized = {
    ...note,
    tags: Array.isArray(note.tags) ? note.tags.filter((tag) => typeof tag === 'string') : [],
    color: ['default', 'coral', 'yellow', 'green', 'blue', 'purple', 'red'].includes(note.color) ? note.color : 'default',
    folderPath: typeof note.folderPath === 'string' ? note.folderPath : '',
    editorFont: ['default', 'mono', 'serif'].includes(note.editorFont) ? note.editorFont : 'default',
    lineHeight: ['compact', 'normal', 'relaxed'].includes(note.lineHeight) ? note.lineHeight : 'normal',
    fontSize: clampNoteFontSize(note.fontSize),
    fontName: noteFontName(note),
    lineSpacing: normalizeLineSpacing(note.lineSpacing, note.lineHeight),
    lineWrapping: typeof note.lineWrapping === 'boolean' ? note.lineWrapping : true,
    syntax
  }
  return {
    ...normalized,
    relativePath: typeof note.relativePath === 'string' && note.relativePath ? note.relativePath : browserNotePath(normalized)
  }
}

function readTranslationWords(key: string): TranslationWord[] {
  try {
    const raw = window.localStorage.getItem(key)
    const values = raw ? JSON.parse(raw) as TranslationWord[] : []
    return values.filter((word) => Number.isInteger(word.id) && typeof word.sourceText === 'string')
  } catch {
    return []
  }
}

function readTranslationHistory(key: string): TranslationHistory[] {
  try {
    const raw = window.localStorage.getItem(key)
    const values = raw ? JSON.parse(raw) as TranslationHistory[] : []
    return values.filter((item) => Number.isInteger(item.id) && typeof item.sourceText === 'string')
  } catch {
    return []
  }
}

function readFolderList(): QuickNoteFolder[] {
  try {
    const raw = window.localStorage.getItem(NOTE_FOLDERS_KEY)
    const values = raw ? JSON.parse(raw) as QuickNoteFolder[] : []
    return values.filter((folder) => folder && typeof folder.path === 'string').sort((left, right) => left.path.localeCompare(right.path))
  } catch {
    return []
  }
}

const NAMED_FAVORITES_KEY = 'mootool.named-favorites.v1'
const favoriteKinds = ['regex', 'cron', 'color'] as const

type StoredFavorite = NamedFavorite & { sortOrder: number }
type NamedFavoriteStore = { folders: FavoriteFolder[]; favorites: StoredFavorite[] }

function readNamedFavoriteStore(favorites: string): NamedFavoriteStore {
  try {
    const raw = window.localStorage.getItem(favorites)
    const parsed = raw ? JSON.parse(raw) as { folders?: unknown; favorites?: unknown } : {}
    return {
      folders: Array.isArray(parsed.folders) ? parsed.folders as FavoriteFolder[] : [],
      favorites: Array.isArray(parsed.favorites) ? (parsed.favorites as StoredFavorite[]).map((item) => ({ ...item, sortOrder: item.sortOrder ?? 0 })) : []
    }
  } catch {
    return { folders: [], favorites: [] }
  }
}

function writeNamedFavoriteStore(favorites: string, store: NamedFavoriteStore): void {
  window.localStorage.setItem(favorites, JSON.stringify(store))
}

function sqliteNow(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
}

function ensureBrowserFavoriteFolder(favorites: string, kind: NamedFavoriteKind) {
  const store = readNamedFavoriteStore(favorites)
  const existing = store.folders.find((folder) => folder.kind === kind)
  if (existing) return { store, folderId: existing.id }
  const folder = { id: Math.max(0, ...store.folders.map((item) => item.id)) + 1, kind, title: '默认收藏夹', createTime: sqliteNow() }
  store.folders.push(folder)
  writeNamedFavoriteStore(favorites, store)
  return { store, folderId: folder.id }
}

function listBrowserFavoriteFolders(favorites: string, kind: NamedFavoriteKind): FavoriteFolder[] {
  if (!favoriteKinds.includes(kind)) throw new Error('Invalid favorite kind')
  const { store } = ensureBrowserFavoriteFolder(favorites, kind)
  return store.folders.filter((folder) => folder.kind === kind).sort((left, right) => left.id - right.id)
}

function createBrowserFavoriteFolder(favorites: string, kind: NamedFavoriteKind, title: string): FavoriteFolder {
  const name = trimFavoriteField(title, 120)
  if (!favoriteKinds.includes(kind) || !name) throw new Error('Invalid favorite folder')
  const store = readNamedFavoriteStore(favorites)
  if (store.folders.some((folder) => folder.kind === kind && folder.title === name)) throw new Error('Favorite folder already exists')
  const folder: FavoriteFolder = { id: Math.max(0, ...store.folders.map((item) => item.id)) + 1, kind, title: name, createTime: sqliteNow() }
  store.folders.push(folder)
  writeNamedFavoriteStore(favorites, store)
  return folder
}

function renameBrowserFavoriteFolder(favorites: string, id: number, title: string): FavoriteFolder {
  const name = trimFavoriteField(title, 120)
  if (!name) throw new Error('Invalid favorite folder')
  const store = readNamedFavoriteStore(favorites)
  const folder = store.folders.find((item) => item.id === id)
  if (!folder) throw new Error('Favorite folder was not found')
  if (store.folders.some((item) => item.kind === folder.kind && item.title === name && item.id !== id)) throw new Error('Favorite folder already exists')
  folder.title = name
  writeNamedFavoriteStore(favorites, store)
  return folder
}

function deleteBrowserFavoriteFolder(favorites: string, id: number): void {
  const store = readNamedFavoriteStore(favorites)
  const folder = store.folders.find((item) => item.id === id)
  if (!folder) return
  store.folders = store.folders.filter((item) => item.id !== id)
  store.favorites = store.favorites.filter((item) => item.folderId !== id)
  writeNamedFavoriteStore(favorites, store)
  ensureBrowserFavoriteFolder(favorites, folder.kind)
}

function compareFavorites(left: StoredFavorite, right: StoredFavorite): number {
  return left.sortOrder - right.sortOrder || left.name.localeCompare(right.name, undefined, { sensitivity: 'accent' }) || left.id - right.id
}

function listBrowserNamedFavorites(favorites: string, kind: NamedFavoriteKind, folderId?: number): NamedFavorite[] {
  if (!favoriteKinds.includes(kind)) throw new Error('Invalid favorite kind')
  const { store } = ensureBrowserFavoriteFolder(favorites, kind)
  return store.favorites
    .filter((item) => item.kind === kind && (folderId === undefined || item.folderId === folderId))
    .sort(compareFavorites)
    .map(({ sortOrder: _sortOrder, ...item }) => item)
}

function saveBrowserNamedFavorite(favorites: string, input: SaveNamedFavoriteInput): NamedFavorite {
  const name = trimFavoriteField(input.name, 120)
  const value = trimFavoriteField(input.value, 100_000)
  const description = trimFavoriteField(input.description ?? '', 1000)
  if (!favoriteKinds.includes(input.kind) || !name || !value) throw new Error('Invalid favorite')
  const store = readNamedFavoriteStore(favorites)
  const folderId = input.folderId ?? ensureBrowserFavoriteFolder(favorites, input.kind).folderId
  const folder = store.folders.find((item) => item.id === folderId) ?? ensureBrowserFavoriteFolder(favorites, input.kind).store.folders.find((item) => item.id === folderId)
  if (!folder || folder.kind !== input.kind) throw new Error('Favorite folder does not match favorite kind')
  const currentStore = readNamedFavoriteStore(favorites)
  if (input.id != null) {
    const current = currentStore.favorites.find((item) => item.id === input.id && item.kind === input.kind)
    if (!current) throw new Error('Favorite was not found')
    const saved = { ...current, folderId, name, value, description }
    currentStore.favorites = currentStore.favorites.map((item) => item.id === saved.id ? saved : item)
    writeNamedFavoriteStore(favorites, currentStore)
    const { sortOrder: _sortOrder, ...record } = saved
    return record
  }
  const current = currentStore.favorites.find((item) => item.kind === input.kind && item.folderId === folderId && item.name === name)
  const saved: StoredFavorite = current
    ? { ...current, value, description, createTime: sqliteNow() }
    : { id: Math.max(0, ...currentStore.favorites.map((item) => item.id)) + 1, kind: input.kind, folderId, name, value, description, createTime: sqliteNow(), sortOrder: 0 }
  currentStore.favorites = [saved, ...currentStore.favorites.filter((item) => item.id !== saved.id)]
  writeNamedFavoriteStore(favorites, currentStore)
  const { sortOrder: _sortOrder, ...record } = saved
  return record
}

function trimFavoriteField(value: string, limit: number): string {
  const text = value.trim()
  if (text.length <= limit) return text
  const code = text.charCodeAt(limit - 1)
  return text.slice(0, code >= 0xD800 && code <= 0xDBFF ? limit - 1 : limit)
}

function moveBrowserNamedFavorite(favorites: string, id: number, direction: -1 | 1): void {
  const store = readNamedFavoriteStore(favorites)
  const current = store.favorites.find((item) => item.id === id)
  if (!current) throw new Error('Favorite was not found')
  const items = store.favorites.filter((item) => item.folderId === current.folderId).sort(compareFavorites)
  const index = items.findIndex((item) => item.id === id)
  const target = index + direction
  if (index < 0 || target < 0 || target >= items.length) return
  const [moved] = items.splice(index, 1)
  items.splice(target, 0, moved)
  items.forEach((item, position) => { item.sortOrder = position })
  writeNamedFavoriteStore(favorites, store)
}

function deleteBrowserNamedFavorite(favorites: string, id: number): boolean {
  const store = readNamedFavoriteStore(favorites)
  const next = store.favorites.filter((item) => item.id !== id)
  const removed = next.length !== store.favorites.length
  store.favorites = next
  if (removed) writeNamedFavoriteStore(favorites, store)
  return removed
}

function readToolFavorites(): ToolFavorite[] {
  try {
    const raw = window.localStorage.getItem(TOOL_FAVORITES_KEY)
    return raw ? JSON.parse(raw) as ToolFavorite[] : []
  } catch {
    return []
  }
}

function readHostProfiles(key: string): HostProfile[] {
  try {
    const raw = window.localStorage.getItem(key)
    const values = raw ? JSON.parse(raw) as HostProfile[] : []
    return values.filter((profile) => Number.isInteger(profile.id) && typeof profile.name === 'string')
  } catch {
    return []
  }
}

function readPlainBrowserList<T extends { id: string; updatedAt: number }>(key: string): T[] {
  try {
    const raw = window.localStorage.getItem(key)
    const values = raw ? JSON.parse(raw) as T[] : []
    return values.sort((left, right) => right.updatedAt - left.updatedAt)
  } catch {
    return []
  }
}

function deletePlainBrowserItem<T extends { id: string; updatedAt: number }>(key: string, id: string): boolean {
  const values = readPlainBrowserList<T>(key)
  const next = values.filter((item) => item.id !== id)
  writeBrowserList(key, next)
  return values.length !== next.length
}

function uniqueBrowserNotePath(notes: QuickNote[], path: string): string {
  const taken = new Set(notes.map((note) => note.relativePath))
  if (!taken.has(path)) return path
  const dot = path.lastIndexOf('.')
  const split = dot > path.lastIndexOf('/') ? dot : path.length
  for (let index = 2; index <= 10_000; index++) {
    const candidate = `${path.slice(0, split)} (${index})${path.slice(split)}`
    if (!taken.has(candidate)) return candidate
  }
  throw new Error('No free note name available')
}

function createBrowserNote(input: CreateQuickNoteInput): QuickNote {
  const title = input.title.trim()
  if (!title || title.length > 180 || /[\r\n\0]/.test(title)) throw new Error('Invalid title')
  const sanitized = title.replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '').trim().slice(0, 180)
  if (!sanitized) throw new Error('Invalid file name')
  const notes = readBrowserList<QuickNote>(NOTES_KEY).map(normalizeQuickNote)
  const syntax = input.syntax ?? 'text/plain'
  const path = uniqueBrowserNotePath(notes, browserNotePath({ title, folderPath: input.parentPath, relativePath: '', syntax }))
  const now = Date.now()
  const note: QuickNote = {
    id: path,
    title,
    content: input.content ?? '',
    tags: [],
    color: 'default',
    folderPath: input.parentPath,
    editorFont: 'default',
    lineHeight: 'normal',
    fontSize: input.fontSize,
    fontName: input.fontName.slice(0, 120),
    lineSpacing: 1,
    relativePath: path,
    lineWrapping: input.lineWrap,
    syntax,
    pinned: false,
    createdAt: now,
    updatedAt: now
  }
  writeBrowserList(NOTES_KEY, [note, ...notes])
  return note
}

function readBrowserList<T extends { id: string; pinned: boolean; updatedAt: number }>(key: string): T[] {
  try {
    const raw = window.localStorage.getItem(key)
    const values = raw ? JSON.parse(raw) as T[] : []
    return values.sort((left, right) => Number(right.pinned) - Number(left.pinned) || right.updatedAt - left.updatedAt)
  } catch {
    return []
  }
}

function writeBrowserList<T>(key: string, values: T[]): void {
  window.localStorage.setItem(key, JSON.stringify(values))
}

function upsert<T extends { id: string }>(values: T[], value: T): T[] {
  return [value, ...values.filter((item) => item.id !== value.id)]
}

function deleteBrowserItem<T extends { id: string; pinned: boolean; updatedAt: number }>(
  key: string,
  id: string
): boolean {
  const values = readBrowserList<T>(key)
  const next = values.filter((item) => item.id !== id)
  writeBrowserList(key, next)
  return next.length !== values.length
}

export const localDataApi: LocalDataApi = typeof window !== 'undefined' && window.__TAURI_INTERNALS__
  ? createLocalDataApi()
  : createBrowserLocalDataApi()

export function workspaceLocalData(key: string): LocalDataApi {
  if (!key) return localDataApi
  return window.__TAURI_INTERNALS__ ? createLocalDataApi(workspaceInvoke(key)) : createBrowserLocalDataApi(key)
}
