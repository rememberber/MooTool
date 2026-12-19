import {
  cacheVaultSelection, loadVaultSelection, quickNoteWorkspaceKey, readVaultSelection,
  relocateCachedSelection, rememberVaultSelection
} from '../../shared/vaultWorkspaceSelection'
import { useExternalFileImport } from '../../platform/api/externalFilesApi'
import {
  Bold,
  FilePenLine,
  Code2,
  Columns2,
  CopyPlus,
  Download,
  Eye,
  Info,
  Italic,
  List,
  ListOrdered,
  ListTree,
  FileInput,
  FolderOpen,
  ImagePlus,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  WrapText,
  Replace,
  Search,
  WandSparkles,
  X
} from 'lucide-react'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { open } from '@tauri-apps/plugin-dialog'
import { EditorState } from '@codemirror/state'
import { crosshairCursor, rectangularSelection, EditorView } from '@codemirror/view'
import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type MouseEvent, type ReactElement } from 'react'
import {
  defaultFindReplaceOptions,
  findAllMatches,
  findNextMatch,
  findNextMatchWithWrap,
  replaceAllMatches,
  replaceCurrentMatch,
  type FindReplaceOptions
} from '../../shared/findReplace'
import { FindReplaceBar, useFindBar } from '../../shared/FindReplaceBar'
import {
  useLocalizedMessages,
  type LocalizedMessageKey,
  type MessageValues
} from '../../app/localizedMessages'
import { localDataApi } from '../../platform/api/localDataApi'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { quickNoteGitApi } from '../../platform/api/quickNoteGitApi'
import { isQuickNoteImageFile, quickNoteAttachmentApi } from '../../platform/api/quickNoteAttachmentApi'
import { userFilesApi } from '../../platform/api/userFilesApi'
import { normalizeNoteSyntax, sameQuickNote, type QuickNote, type QuickNoteAttachment, type QuickNoteFolder } from '../../platform/contracts/localData'
import { codeFileLanguage, resolveTextCodeEditorLanguage } from '../../shared/codeEditorLanguage'
import { CodeEditor } from '../../shared/CodeEditor'
import type { CodeEditorViewState } from '../../shared/codeEditorViewState'
import { FontSelect } from '../../shared/components/FontSelect'
import { cssFontFamily } from '../../shared/fonts/systemFonts'
import { ResizableColumns } from '../../shared/ResizableColumns'
import { WorkspacePanes } from '../../shared/WorkspacePanes'
import { useDesktopDialog } from '../../shared/DesktopDialogProvider'
import { ToolDialog } from '../../shared/ToolDialog'
import { useToast } from '../../shared/ToastProvider'
import { contentFingerprint } from '../../shared/fingerprint'
import { toProductError } from '../../shared/errors'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { useOperationHistory } from '../history/useOperationHistory'
import { useOperationRestore } from '../history/operationRestore'
import { useSettings } from '../settings/SettingsProvider'
import { recordQuickNoteActivity, setQuickNoteEditorDirty } from '../settings/vaultCheckpoints'
import { formatNoteContent, prefixSelectedLines } from './quickNoteEditing'
import { renderQuickNoteMarkdown, sanitizeQuickNotePreview } from './quickNoteMarkdown'
import { quickReplaceActionIds, runQuickReplace, type QuickReplaceActionId } from './quickReplace'
import { quickNoteMessages } from './quickNoteMessages'
import { NoteColorPicker, NoteToolbarButton, NoteToolbarPopup } from './QuickNoteToolbar'
import { QuickNoteGitPanel } from './QuickNoteGitPanel'
import { VaultTreeActions } from '../../shared/VaultTreeActions'
import { useNoteTree, buildNoteTree, canMoveToDirectory, QuickNoteTree, type NoteSort, type NoteTreeAction, type NoteTreeNode } from './QuickNoteTree'

interface Draft {
  content: string
  title: string
  tags: string[]
  color: QuickNote['color']
  folderPath: string
  editorFont: QuickNote['editorFont']
  lineHeight: QuickNote['lineHeight']
  fontSize: number
  fontName: string
  lineSpacing: number
  lineWrapping: boolean
  syntax: QuickNote['syntax']
}
type ViewMode = 'editor' | 'split' | 'preview'
type AttachmentSource = (workspace: string) => Promise<QuickNoteAttachment | null>
type AttachmentSelection = { from: number; to: number }
type AttachmentInsertion = {
  session: number
  sourceContent: string
  selection: AttachmentSelection
  content: string
  caret: number
}
type QuickNoteMessageKey = LocalizedMessageKey<typeof quickNoteMessages>
type Notice = { key: QuickNoteMessageKey; values?: MessageValues }

const noteOnlyLayout = { sizes: [1], minimums: [320] }
const noteTreeLayout = { id: 'quick-note-tree-no-replace', legacyId: 'quick-note-list', sizes: [220, 780], minimums: [170, 320] }
const noteReplaceLayout = { id: 'quick-note-no-tree-replace', sizes: [780, 218], minimums: [320, 170] }
const noteTreeReplaceLayout = { id: 'quick-note-tree-replace', sizes: [220, 560, 218], minimums: [170, 320, 170] }

function QuickNoteWorkspace({ treeOpen, replaceOpen, replace, children: [tree, editor] }: {
  treeOpen: boolean
  replaceOpen: boolean
  replace: ReactElement
  children: [ReactElement, ReactElement]
}) {
  const editorLayout = treeOpen ? noteTreeLayout : noteOnlyLayout
  const replaceLayout = treeOpen ? noteTreeReplaceLayout : noteReplaceLayout
  return <WorkspacePanes className="quick-note-layout" layout={replaceOpen ? replaceLayout : editorLayout}
    compact={{ below: treeOpen ? 820 : 620, layout: editorLayout }} left={treeOpen ? tree : undefined} editor={editor}
    right={replaceOpen ? replace : undefined} />
}

export function QuickNoteSurface() {
  const dialog = useDesktopDialog()
  const showToast = useToast()
  const { settings, save, ready: settingsReady } = useSettings()
  const { t, locale } = useLocalizedMessages(quickNoteMessages)
  const [notes, setNotes] = useState<QuickNote[]>([])
  const [folders, setFolders] = useState<QuickNoteFolder[]>([])
  const [folderFilter, setFolderFilter] = useState('')
  const [activeId, setActiveId] = useState('')
  const [draft, setDraft] = useState<Draft>(() => emptyDraft())
  const [query, setQuery] = useState('')
  const [includeContent, setIncludeContent] = useState(true)
  const [noteSort, setNoteSort] = useState<NoteSort>('modified')
  const [gitChangeCount, setGitChangeCount] = useState(0)
  const [viewMode, setViewMode] = useState<ViewMode>('editor')
  const [outlineOpen, setOutlineOpen] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [mutating, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const busy = mutating || saving
  const findBar = useFindBar()
  const findVisible = findBar.visible
  const [find, setFind] = useState('')
  const [replace, setReplace] = useState('')
  const [findOptions, setFindOptions] = useState<FindReplaceOptions>(defaultFindReplaceOptions)
  const [replacedCount, setReplacedCount] = useState(0)
  const [transform, setTransform] = useState('uppercase')
  const [infoVisible, setInfoVisible] = useState(false)
  const [gitOpen, setGitOpen] = useState(false)
  const [treeOpen, setTreeOpen] = useState(true)
  const [quickReplaceOpen, setQuickReplaceOpen] = useState(false)
  const toolbar = useRef<HTMLDivElement>(null)
  const [toolbarSize, setToolbarSize] = useState<'full' | 'compact' | 'small' | 'tiny'>('full')
  const quickReplaceButton = useRef<HTMLButtonElement>(null)
  const [createMode, setCreateMode] = useState<'note' | 'folder' | null>(null)
  const [createName, setCreateName] = useState('')
  const [entryAction, setEntryAction] = useState<{ mode: 'rename' | 'move'; node: NoteTreeNode; session: number; value: string; error?: string } | null>(null)
  const [attachmentUrls, setAttachmentUrls] = useState<Record<string, string>>({})
  const [previousDrafts, setPreviousDrafts] = useState<string[]>([])
  const [diskConflict, setDiskConflict] = useState<QuickNote>()
  const [diskRevision, setDiskRevision] = useState(0)
  const lastView = useRef<{ session: number; state: CodeEditorViewState } | undefined>(undefined)
  const editorViewRef = useRef<EditorView | undefined>(undefined)
  const previewRef = useRef<HTMLElement>(null)
  const outlineId = useId()
  const loadedWorkspace = useRef<string | undefined>(undefined)
  const checkedDiskRevision = useRef(0)
  const importedSelection = useRef(false)
  const revisionRef = useRef(0)
  const noteSession = useRef(0)
  // An autosave can change the path-based note ID without opening a new document.
  const editorSession = noteSession.current
  const attachmentQueue = useRef<Promise<AttachmentInsertion | undefined>>(Promise.resolve(undefined))
  const saveInFlight = useRef<{ revision: number; promise: Promise<string | false> } | undefined>(undefined)
  const findIndexRef = useRef(0)
  const activeNote = diskConflict?.id === activeId ? diskConflict : notes.find((note) => note.id === activeId)
  const workspace = quickNoteWorkspaceKey(settings)
  const workspaceLoaded = loadedWorkspace.current === workspace
  const editorSnapshot = useRef({ activeNote, diskConflict, draft, dirty, gitOpen, mutating, workspace })
  editorSnapshot.current = { activeNote, diskConflict, draft, dirty, gitOpen, mutating, workspace }
  const activeTreePath = activeNote
    ? activeNote.relativePath || (activeNote.folderPath ? `${activeNote.folderPath}/${activeNote.id}` : activeNote.id)
    : folderFilter === '*' ? '' : folderFilter
  const isMarkdown = Boolean(activeNote) && draft.syntax === 'text/markdown'
  const editorLanguage = resolveTextCodeEditorLanguage(draft.syntax)
  const outlineVisible = isMarkdown && outlineOpen
  const previewVisible = Boolean(activeNote) && viewMode !== 'editor'
  const markdown = useMemo(
    () => isMarkdown && (outlineVisible || previewVisible)
      ? renderQuickNoteMarkdown(draft.content, outlineVisible)
      : null,
    [draft.content, isMarkdown, outlineVisible, previewVisible]
  )
  const previewHtml = useMemo(
    () => markdown && previewVisible ? sanitizeQuickNotePreview(markdown.html, attachmentUrls) : undefined,
    [attachmentUrls, markdown, previewVisible]
  )

  function openPreviewLink(href: string): void {
    void localDataApi.openNoteLink(href).catch(() => showToast({ tone: 'error', message: t('preview.linkFailed') }))
  }

  function jumpToHeading(offset: number): void {
    const editor = editorViewRef.current
    if (viewMode !== 'preview' && editor && offset <= editor.state.doc.length) {
      editor.dispatch({ selection: { anchor: offset }, effects: EditorView.scrollIntoView(offset, { y: 'start' }) })
      editor.focus()
    }
    const preview = previewRef.current
    const heading = preview?.querySelector(`:scope > [data-quick-note-heading="${offset}"]`)
    if (preview && heading) {
      preview.scrollTop += heading.getBoundingClientRect().top - preview.getBoundingClientRect().top
    }
  }

  const treeExpanded = settings.vault.quickNoteTreeExpandMode === 'collapseAll' ? 'collapseAll' : 'expandAll'
  const noteTree = useMemo(
    () => buildNoteTree(notes, folders, query, '', { includeContent, sort: noteSort }),
    [folders, includeContent, noteSort, notes, query]
  )
  const tree = useNoteTree(noteTree, treeExpanded, activeTreePath)
  const selectedNode = tree.paths.length === 1 ? tree.byPath.get(tree.paths[0]) : undefined
  const matchCount = useMemo(() => findVisible ? findAllMatches(draft.content, find, findOptions).length : 0, [draft.content, find, findOptions, findVisible])
  const stats = useMemo(() => documentStats(draft.content), [draft.content])
  const session = useMemo(() => ({
    digest: JSON.stringify({ count: notes.length, activeId, titleHash: contentFingerprint(draft.title), contentHash: contentFingerprint(draft.content), dirty }),
    summary: t('session.summary', { count: notes.length, state: t(dirty ? 'session.unsaved' : 'session.saved') })
  }), [activeId, dirty, draft.content, draft.title, notes.length, t])
  const { reportError } = useToolSessionReport('quick-note', session.digest, session.summary)
  const recordOperation = useOperationHistory('quick-note')

  useExternalFileImport('quick-note', settingsReady, async ({ rootDirectory, relativePath: path }) => {
    const current = () => {
      if (editorSnapshot.current.workspace === rootDirectory) return true
      cacheVaultSelection('quickNote', rootDirectory, path)
      return false
    }
    if (!current()) return
    const [loaded, loadedFolders] = await Promise.all([localDataApi.listNotes(), localDataApi.listNoteFolders()])
    if (!current()) return
    const imported = loaded.find((note) => note.relativePath === path)
    if (!imported) return
    recordQuickNoteActivity('Import external file')
    setNotes(loaded)
    setFolders(loadedFolders)
    setQuery('')
    if (!await selectNote(imported)) return
    importedSelection.current = loadedWorkspace.current !== workspace
    rememberVaultSelection('quickNote', workspace, path)
    tree.locate(path)
  }, fail)

  useOperationRestore('quick-note', (entry) => {
    try {
      const restored = JSON.parse(entry.outputText || entry.inputText) as Partial<QuickNote>
      if (editorSnapshot.current.diskConflict) {
        preserveDraft(editorSnapshot.current)
        setDiskConflict(undefined)
      }
      revisionRef.current += 1
      noteSession.current += 1
      setActiveId('')
      setDraft({
        title: restored.title ?? '', content: restored.content ?? '', tags: restored.tags ?? [],
        color: restored.color ?? 'default', folderPath: restored.folderPath ?? '',
        editorFont: restored.editorFont ?? 'default', lineHeight: restored.lineHeight ?? 'normal',
        fontSize: restored.fontSize ?? settings.editor.quickNoteFontSize, fontName: restored.fontName ?? '',
        lineSpacing: restored.lineSpacing ?? 1, lineWrapping: restored.lineWrapping ?? true,         syntax: normalizeNoteSyntax(restored.syntax)
      })
      setFolderFilter(restored.folderPath ?? '')
      setDirty(true)
      setViewMode('split')
    } catch { /* Ignore legacy records without a note snapshot. */ }
  })

  useLayoutEffect(() => {
    const element = toolbar.current
    if (!element) return
    const measure = () => {
      const width = element.clientWidth
      if (width) setToolbarSize(width >= 910 ? 'full' : width >= 560 ? 'compact' : width >= 380 ? 'small' : 'tiny')
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => { setQuickNoteEditorDirty(dirty) }, [dirty])

  const preserveWorkspaceDraft = useEffectEvent(() => {
    preserveDraft(editorSnapshot.current)
  })
  useEffect(() => {
    if (!settingsReady) return
    if (loadedWorkspace.current !== undefined && loadedWorkspace.current !== workspace) {
      preserveWorkspaceDraft()
      setEntryAction(null)
      setCreateMode(null)
      setAttachmentUrls({})
    }
    let cancelled = false
    const current = () => !cancelled && editorSnapshot.current.workspace === workspace
    void Promise.all([
      loadWorkspaceNotes(current), loadVaultSelection('quickNote', workspace)
    ]).then(([{ notes: loaded, folders: loadedFolders }, previous]) => {
      if (!current()) return
      setNotes(loaded)
      setFolders(loadedFolders)
      if (loadedWorkspace.current === workspace) return
      loadedWorkspace.current = workspace
      if (!importedSelection.current) {
        openWorkspaceNote(loaded, loadedFolders, previous)
      }
      importedSelection.current = false
    }).catch((cause: unknown) => { if (current()) fail(cause) })
    return () => { cancelled = true }
  }, [settingsReady, workspace])

  useEffect(() => {
    setDiskRevision((revision) => revision + 1)
  }, [settings.vault.hideGitignoredFiles])

  useEffect(() => {
    if (!settingsReady) return
    let disposed = false
    let unlisten: (() => void) | undefined
    const onChange = () => { if (!disposed) setDiskRevision((revision) => revision + 1) }
    void localDataApi.watchNotes(onChange).then((dispose) => {
      if (disposed) dispose()
      else {
        unlisten = dispose
        onChange()
      }
    }).catch((cause: unknown) => { if (!disposed) fail(cause) })
    return () => { disposed = true; unlisten?.() }
  }, [settingsReady, workspace])

  useEffect(() => {
    if (!workspaceLoaded || !treeOpen || gitOpen) return
    let cancelled = false
    const refresh = () => {
      void quickNoteGitApi.status().then((status) => {
        if (!cancelled) setGitChangeCount(status.changes.length)
      }).catch(() => { if (!cancelled) setGitChangeCount(0) })
    }
    const timer = window.setTimeout(refresh, 200)
    window.addEventListener('focus', refresh)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [workspace, workspaceLoaded, treeOpen, gitOpen, diskRevision, notes, folders])

  const applyDiskUpdate = useEffectEvent(reconcileNotes)
  useEffect(() => {
    if (!workspaceLoaded || busy || gitOpen || checkedDiskRevision.current === diskRevision) return
    let cancelled = false
    void Promise.all([localDataApi.listNotes(), localDataApi.listNoteFolders()]).then(([loaded, loadedFolders]) => {
      const current = editorSnapshot.current
      if (cancelled || current.workspace !== workspace || current.gitOpen || current.mutating || saveInFlight.current) return
      checkedDiskRevision.current = diskRevision
      applyDiskUpdate(loaded, loadedFolders)
    }).catch((cause: unknown) => { if (!cancelled) fail(cause) })
    return () => { cancelled = true }
  }, [busy, diskRevision, gitOpen, workspace, workspaceLoaded])

  useEffect(() => {
    if (settingsReady && workspaceLoaded && activeNote?.relativePath) {
      rememberVaultSelection('quickNote', workspace, activeNote.relativePath)
    }
  }, [activeNote?.relativePath, settingsReady, workspace, workspaceLoaded])

  const attachmentKey = useMemo(() => attachmentPaths(draft.content).join('\n'), [draft.content])
  useEffect(() => {
    const missing = (attachmentKey ? attachmentKey.split('\n') : []).filter((path) => path && !attachmentUrls[path])
    if (!previewVisible || !missing.length || !window.__TAURI_INTERNALS__ || loadedWorkspace.current !== workspace) return
    let cancelled = false
    void Promise.all(missing.map(async (path) => [path, await quickNoteAttachmentApi.read(workspace, path).catch(() => '')] as const)).then((entries) => {
      if (cancelled) return
      const sources = entries.filter(([, url]) => url)
      if (sources.length) setAttachmentUrls((current) => ({ ...current, ...Object.fromEntries(sources) }))
    })
    return () => { cancelled = true }
  }, [attachmentKey, attachmentUrls, previewVisible, workspace])

  useEffect(() => {
    if (!dirty || busy || gitOpen || diskConflict || !activeNote || loadedWorkspace.current !== workspace) return
    const timer = window.setTimeout(() => {
      if (!editorSnapshot.current.gitOpen) void persistDraft(false)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [activeNote, busy, dirty, diskConflict, draft, gitOpen, workspace])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.isComposing || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return
      const key = event.key.toLowerCase()
      if (key === 's') {
        event.preventDefault()
        void persistDraft(true)
      } else if (key === 'f' || key === 'r') {
        event.preventDefault()
        openFind()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  })

  function applyNote(note: QuickNote): void {
    noteSession.current += 1
    revisionRef.current += 1
    const nextDraft = noteDraft(note)
    editorSnapshot.current = { ...editorSnapshot.current, activeNote: note, diskConflict: undefined, draft: nextDraft, dirty: false }
    setDiskConflict(undefined)
    setActiveId(note.id)
    setFolderFilter(note.folderPath)
    setDraft(nextDraft)
    setDirty(false)
  }

  function applyEmptyDraft(): void {
    noteSession.current += 1
    revisionRef.current += 1
    const nextDraft = emptyDraft()
    editorSnapshot.current = { ...editorSnapshot.current, activeNote: undefined, diskConflict: undefined, draft: nextDraft, dirty: false }
    setDiskConflict(undefined)
    setActiveId('')
    setFolderFilter('')
    setDraft(nextDraft)
    setDirty(false)
    setViewMode('editor')
  }

  async function loadWorkspaceNotes(current: () => boolean) {
    const [notes, folders] = await Promise.all([localDataApi.listNotes(), localDataApi.listNoteFolders()])
    if (notes.length || !current() || importedSelection.current) return { notes, folders }
    const starter = await localDataApi.ensureNoteWorkspaceDocument(workspace)
    if (starter && current()) {
      recordQuickNoteActivity('Open Quick Note workspace')
      const [notes, folders] = await Promise.all([localDataApi.listNotes(), localDataApi.listNoteFolders()])
      return { notes, folders }
    }
    return { notes, folders }
  }

  function openWorkspaceNote(
    loaded: QuickNote[], loadedFolders: QuickNoteFolder[], previous = readVaultSelection('quickNote', workspace)
  ): void {
    const next = loaded.find((note) => note.relativePath === previous)
      ?? firstNoteInTree(buildNoteTree(loaded, loadedFolders, '', ''))
    if (next) applyNote(next)
    else applyEmptyDraft()
  }

  async function saveBeforeSwitch(): Promise<boolean> {
    const snapshot = editorSnapshot.current
    if (snapshot.workspace !== workspace) return false
    if (!snapshot.dirty || !snapshot.activeNote) return true
    const saved = await persistDraft(false)
    if (editorSnapshot.current.workspace !== workspace) return false
    if (saved && !editorSnapshot.current.dirty) return true
    tree.selectOnly(activeTreePath)
    return false
  }

  async function selectNote(note: QuickNote): Promise<boolean> {
    if (!await saveBeforeSwitch()) return false
    applyNote(note)
    return true
  }

  async function selectFolder(path: string): Promise<boolean> {
    if (!await saveBeforeSwitch()) return false
    noteSession.current += 1
    revisionRef.current += 1
    setActiveId('')
    setFolderFilter(path)
    setDraft(emptyDraft(path === '*' ? '' : path))
    setDirty(false)
    setInfoVisible(false)
    findBar.close()
    setReplacedCount(0)
    return true
  }

  function openCreateNote(): void {
    setCreateName('')
    setCreateMode('note')
  }

  function openCreateFolder(): void {
    setCreateName('')
    setCreateMode('folder')
  }

  async function submitCreateNote(): Promise<void> {
    const title = createName.trim()
    if (!title || busy) return
    if (dirty && activeNote && !await persistDraft(false)) return
    setBusy(true)
    try {
      const created = await localDataApi.createNote({
        title,
        parentPath: folderFilter === '*' ? '' : folderFilter,
        fontName: settings.editor.quickNoteFontName,
        fontSize: settings.editor.quickNoteFontSize,
        lineWrap: settings.editor.softWrap
      })
      setNotes((items) => sortNotes([created, ...items.filter((note) => note.id !== created.id)]))
      setFolderFilter(created.folderPath)
      applyNote(created)
      setCreateMode(null)
      recordQuickNoteActivity('Create Quick Note')
      succeed('notice.created')
    } catch (cause) {
      fail(cause)
    } finally {
      setBusy(false)
    }
  }

  function patchDraft(patch: Partial<Draft>): void {
    revisionRef.current += 1
    editorSnapshot.current = {
      ...editorSnapshot.current,
      draft: { ...editorSnapshot.current.draft, ...patch },
      dirty: true
    }
    setDraft((current) => ({ ...current, ...patch }))
    setDirty(true)
  }

  async function persistDraft(announce: boolean): Promise<string | false> {
    const { activeNote, diskConflict, draft: snapshot, mutating, workspace: root } = editorSnapshot.current
    if (loadedWorkspace.current !== root || mutating || diskConflict) return false
    const inFlight = saveInFlight.current
    if (inFlight) {
      const saved = await inFlight.promise
      const current = editorSnapshot.current
      if (!saved || current.workspace !== root || (current.activeNote?.id !== activeNote?.id && current.activeNote?.id !== saved)) return false
      return inFlight.revision === revisionRef.current ? saved : persistDraft(announce)
    }
    if (!snapshot.title.trim() && !snapshot.content.trim()) {
      if (announce) failMessage('notice.empty')
      return false
    }
    const revision = revisionRef.current
    setSaving(true)
    const promise = saveNoteSnapshot(snapshot, activeNote, root, revision, announce)
    saveInFlight.current = { revision, promise }
    try {
      return await promise
    } finally {
      saveInFlight.current = undefined
      setSaving(false)
    }
  }

  async function saveNoteSnapshot(snapshot: Draft, activeNote: QuickNote | undefined, root: string, revision: number, announce: boolean): Promise<string | false> {
    try {
      const now = Date.now()
      const note: QuickNote = {
        id: activeNote?.id ?? crypto.randomUUID(),
        title: snapshot.title.trim() || firstContentLine(snapshot.content) || t('note.untitled'),
        content: snapshot.content,
        style: activeNote?.style ?? '',
        tags: snapshot.tags,
        color: snapshot.color,
        folderPath: snapshot.folderPath,
        editorFont: snapshot.editorFont,
        lineHeight: snapshot.lineHeight,
        fontSize: snapshot.fontSize,
        fontName: snapshot.fontName,
        lineSpacing: snapshot.lineSpacing,
        relativePath: activeNote?.relativePath ?? '',
        lineWrapping: snapshot.lineWrapping,
        syntax: snapshot.syntax,
        pinned: activeNote?.pinned ?? false,
        createdAt: activeNote?.createdAt ?? now,
        updatedAt: now
      }
      const saved = await localDataApi.saveNote(note, root, activeNote)
      if (loadedWorkspace.current !== root || editorSnapshot.current.workspace !== root) return false
      setNotes((items) => sortNotes([saved, ...items.filter((item) => item.id !== saved.id && item.id !== activeNote?.id)]))
      const current = editorSnapshot.current
      const stillSelected = current.activeNote?.id === activeNote?.id
      const unchanged = stillSelected && revisionRef.current === revision
      if (stillSelected) {
        editorSnapshot.current = { ...current, activeNote: saved }
        setActiveId(saved.id)
        if (unchanged) {
          const savedDraft = noteDraft(saved)
          editorSnapshot.current = { ...editorSnapshot.current, draft: savedDraft, dirty: false }
          setDraft(savedDraft)
          setDirty(false)
        }
      }
      recordQuickNoteActivity(activeNote ? 'Update Quick Note' : 'Create Quick Note')
      if (announce) {
        succeed(unchanged ? 'notice.saved' : 'notice.savedPending')
        recordOperation(t('operation.save'), saved.title, 'success', {
          inputText: JSON.stringify({ ...saved, content: snapshot.content }), outputText: JSON.stringify(saved),
          metadata: { operation: 'save', folderPath: saved.folderPath }
        })
      }
      return saved.id
    } catch (cause) {
      const current = editorSnapshot.current
      if (activeNote && current.workspace === root && current.activeNote?.id === activeNote.id && toProductError(cause).code === 'conflict') {
        markDiskConflict(activeNote)
      } else {
        fail(cause)
      }
      return false
    }
  }

  async function prepareGitAction(): Promise<boolean> {
    const current = editorSnapshot.current
    if (current.workspace !== workspace || loadedWorkspace.current !== workspace || current.mutating) return false
    if (!current.activeNote || (!current.dirty && !saveInFlight.current)) return true
    return Boolean(await persistDraft(false))
  }

  async function reloadAfterGitChange(): Promise<void> {
    const [loaded, loadedFolders] = await Promise.all([localDataApi.listNotes(), localDataApi.listNoteFolders()])
    if (editorSnapshot.current.workspace === workspace && loadedWorkspace.current === workspace) {
      reconcileNotes(loaded, loadedFolders)
    }
  }

  function reconcileNotes(loaded: QuickNote[], loadedFolders: QuickNoteFolder[], loadDiskVersion = false): void {
    const current = editorSnapshot.current
    const baseline = current.activeNote
    const refreshed = baseline && (
      loaded.find((note) => note.id === baseline.id)
      ?? (baseline.relativePath ? loaded.find((note) => note.relativePath === baseline.relativePath) : undefined)
    )
    const unchanged = baseline && sameQuickNote(baseline, refreshed)
    setNotes(unchanged ? loaded.map((note) => note === refreshed ? baseline : note) : loaded)
    setFolders(loadedFolders)
    if (!baseline) return
    if (loadDiskVersion) {
      preserveDraft(current)
    } else {
      if (unchanged || current.diskConflict) return
      if (current.dirty) {
        markDiskConflict(baseline)
        return
      }
    }
    if (refreshed) {
      applyNote(refreshed)
    } else {
      openWorkspaceNote(loaded, loadedFolders)
    }
  }

  function markDiskConflict(note: QuickNote): void {
    editorSnapshot.current = { ...editorSnapshot.current, diskConflict: note }
    setDiskConflict(note)
  }

  function preserveDraft({ dirty, draft }: { dirty: boolean; draft: Draft }): void {
    if (dirty && draft.content) {
      setPreviousDrafts((drafts) => drafts.includes(draft.content) ? drafts : [...drafts, draft.content])
    }
  }

  async function loadDiskVersion(): Promise<void> {
    setBusy(true)
    try {
      const [loaded, loadedFolders] = await Promise.all([localDataApi.listNotes(), localDataApi.listNoteFolders()])
      if (editorSnapshot.current.workspace === workspace && loadedWorkspace.current === workspace) {
        reconcileNotes(loaded, loadedFolders, true)
      }
    } catch (cause) {
      fail(cause)
    } finally {
      setBusy(false)
    }
  }

  async function copyPreviousDraft(): Promise<void> {
    const previous = previousDrafts[0]
    if (!previous) return
    try {
      await clipboardApi.writeText(previous)
      setPreviousDrafts((drafts) => drafts.filter((item) => item !== previous))
      succeed('notice.previousDraftCopied')
    } catch (cause) { fail(cause) }
  }

  function updateNoteContent(content: string): void {
    if (content !== editorSnapshot.current.draft.content && loadedWorkspace.current === workspace) patchDraft({ content })
  }

  async function duplicate(): Promise<void> {
    if (activeNote) return duplicateSavedNotes([activeNote])
    const saved = await persistDraft(false)
    if (!saved) return
    const current = (await localDataApi.listNotes()).find((note) => note.id === saved)
    if (current) await duplicateSavedNotes([current])
  }

  async function remove(): Promise<void> {
    if (!activeNote || diskConflict || !await dialog.confirm(t('confirm.delete', { title: activeNote.title }), { dangerous: true })) return
    setBusy(true)
    try {
      await localDataApi.deleteNote(activeNote.id)
      recordQuickNoteActivity('Delete Quick Note entry')
      await reloadWorkspaceAfterDelete()
    } catch (cause) { fail(cause) } finally { setBusy(false) }
  }

  async function reloadWorkspaceAfterDelete(message: Notice = { key: 'notice.deleted' }): Promise<void> {
    const current = () => editorSnapshot.current.workspace === workspace && loadedWorkspace.current === workspace
    const { notes, folders } = await loadWorkspaceNotes(current)
    if (!current()) return
    setNotes(notes)
    setFolders(folders)
    setQuery('')
    openWorkspaceNote(notes, folders)
    succeed(message.key, message.values)
  }

  async function importNote(): Promise<void> {
    if (!await saveBeforeSwitch()) return
    const revision = revisionRef.current
    const current = () => editorSnapshot.current.workspace === workspace && revision === revisionRef.current
    try {
      const file = await userFilesApi.pickText('note')
      if (!file) return
      if (!current()) return failMessage('notice.importChanged')
      const now = Date.now()
      const folderPath = folderFilter === '*' ? '' : folderFilter
      const saved = await localDataApi.saveNote({
        id: crypto.randomUUID(),
        title: file.name.replace(/\.[^.]+$/, '') || t('import.title'),
        content: file.content,
        tags: [],
        color: 'default',
        folderPath,
        editorFont: 'default',
        lineHeight: 'normal',
        fontSize: settings.editor.quickNoteFontSize,
        fontName: settings.editor.quickNoteFontName,
        lineSpacing: 1,
        relativePath: '',
        lineWrapping: settings.editor.softWrap,
        syntax: normalizeNoteSyntax(codeFileLanguage(file.name)),
        pinned: false,
        createdAt: now,
        updatedAt: now
      }, workspace)
      if (editorSnapshot.current.workspace !== workspace) return
      setNotes((items) => sortNotes([saved, ...items.filter((note) => note.id !== saved.id)]))
      if (current()) applyNote(saved)
      recordQuickNoteActivity('Create Quick Note')
      succeed('notice.imported', { file: file.name })
    } catch (cause) { fail(cause) }
  }

  async function submitCreateFolder(): Promise<void> {
    const name = createName.trim()
    if (!name || busy) return
    if (dirty && activeNote && !await persistDraft(false)) return
    setBusy(true)
    try {
      const parent = folderFilter === '*' ? '' : folderFilter
      const path = [parent, name].filter(Boolean).join('/')
      const now = Date.now()
      const saved = await localDataApi.saveNoteFolder({ path, createdAt: now, updatedAt: now })
      setFolders((current) => sortFolders([saved, ...current.filter((folder) => folder.path !== saved.path)]))
      setCreateMode(null)
      revisionRef.current += 1
      noteSession.current += 1
      setActiveId('')
      tree.expand(saved.path)
      setFolderFilter(saved.path)
      setDraft(emptyDraft(saved.path))
      setDirty(false)
      recordQuickNoteActivity('Create Quick Note folder')
      succeed('notice.folderCreated', { path: saved.path })
    } catch (cause) {
      fail(cause)
    } finally {
      setBusy(false)
    }
  }

  async function duplicateSavedNotes(targets: QuickNote[]): Promise<void> {
    if (!targets.length || mutating || (dirty && !await persistDraft(false))) return
    const copies: QuickNote[] = []
    const failures: string[] = []
    const revision = revisionRef.current
    const saved = editorSnapshot.current.activeNote
    setBusy(true)
    try {
      for (const note of targets) {
        if (editorSnapshot.current.workspace !== workspace) return
        const source = note.id === activeId && saved ? saved : note
        const path = source.relativePath || source.id
        try { copies.push(await localDataApi.duplicateNote(path, workspace)) }
        catch (cause) { failures.push(`${path}: ${toProductError(cause).message}`) }
      }
      if (editorSnapshot.current.workspace !== workspace) return
      const last = copies.at(-1)
      if (last) {
        setNotes((items) => sortNotes([...copies, ...items]))
        if (revisionRef.current === revision && !editorSnapshot.current.dirty) {
          setQuery('')
          applyNote(last)
        }
        recordQuickNoteActivity('Duplicate Quick Note')
        succeed('notice.duplicated')
      }
      if (failures.length) fail(new Error(failures.join('\n')))
    } finally { setBusy(false) }
  }

  async function runTreeAction(node: NoteTreeNode, action: NoteTreeAction, files?: NoteTreeNode[]): Promise<void> {
    const targets = (files ?? []).flatMap((item) => item.note ? [item.note] : [])
    if (action === 'duplicate') return duplicateSavedNotes(targets.length ? targets : node.note ? [node.note] : [])
    if (action === 'export') return exportTreeNotes(targets.length ? targets : node.note ? [node.note] : [])
    if (node.kind === 'directory') {
      if (!await selectFolder(node.path)) return
    } else if (node.note && node.note.id !== activeId && !await selectNote(node.note)) return
    if (action === 'rename') { openRename(node); return }
    if (action === 'move') { openMove(node); return }
    if (action === 'info' && node.note) { setInfoVisible(true); return }
    if (action === 'delete') return deleteTreeNode(node)
    if (action === 'reveal') {
      try { await localDataApi.revealNoteEntry(node.path) }
      catch (cause) { fail(cause) }
    }
  }

  function openRename(node: NoteTreeNode): void {
    const currentName = node.kind === 'file' ? (node.note?.id === activeId ? draft.title : node.note?.title ?? node.name) : node.name
    setEntryAction({ mode: 'rename', node, session: noteSession.current, value: currentName })
  }

  function openMove(node: NoteTreeNode): void {
    const current = node.kind === 'file' ? node.note?.folderPath ?? '' : (node.path.includes('/') ? node.path.slice(0, node.path.lastIndexOf('/')) : '')
    setEntryAction({ mode: 'move', node, session: noteSession.current, value: current })
  }

  async function submitEntryAction(): Promise<void> {
    if (!entryAction || busy) return
    const { mode, node, value, session } = entryAction
    // Autosave can change the file extension while the dialog is open.
    const target = node.note && activeNote && session === noteSession.current
      ? { ...node, note: activeNote, path: activeTreePath }
      : node
    try {
      if (await changeTreeEntry(target, mode, value)) setEntryAction(null)
    } catch (cause) {
      setEntryAction((current) => current === entryAction ? { ...current, error: toProductError(cause).message } : current)
    }
  }

  async function changeTreeEntry(node: NoteTreeNode, mode: 'move' | 'rename', value: string): Promise<boolean> {
    if (mutating || loadedWorkspace.current !== workspace) return false
    const moving = mode === 'move'
    if (moving && !canMoveToDirectory(node.path, value)) return true
    const affectsSelection = node.path === activeTreePath || (node.kind === 'directory' && activeTreePath.startsWith(`${node.path}/`))
    if (affectsSelection && dirty && !await persistDraft(false)) return false
    const current = editorSnapshot.current
    if (current.workspace !== workspace || (affectsSelection && (current.dirty || current.diskConflict))) return false
    const session = noteSession.current
    const name = value.trim()
    setBusy(true)
    try {
      if (node.note) {
        const source = affectsSelection && current.activeNote ? current.activeNote : node.note
        if (!moving && (!name || name === source.title)) return true
        const path = source.relativePath || node.path
        const saved = moving
          ? await localDataApi.moveNoteEntry(path, value, workspace)
          : await localDataApi.renameNoteEntry(path, name, workspace)
        relocateCachedSelection('quickNote', workspace, path, saved.relativePath)
        if (editorSnapshot.current.workspace !== workspace) return false
        setNotes((items) => sortNotes([saved, ...items.filter((item) => item.id !== saved.id && item.id !== source.id)]))
        if (editorSnapshot.current.activeNote?.id === source.id) {
          setQuery('')
          followMovedNote(saved)
        }
        if (moving) succeed('notice.moved', { path: saved.folderPath || t('folder.root') })
        else succeed('notice.renamed', { name: saved.title })
      } else {
        const parent = moving ? value : node.path.slice(0, Math.max(0, node.path.lastIndexOf('/')))
        const leaf = moving ? node.name : sanitizeFolderName(name)
        const nextPath = parent ? `${parent}/${leaf}` : leaf
        if (nextPath === node.path) return true
        const loadedFolders = await localDataApi.renameNoteFolder(node.path, nextPath, Date.now(), workspace)
        relocateCachedSelection('quickNote', workspace, node.path, nextPath)
        if (editorSnapshot.current.workspace !== workspace) return false
        const loadedNotes = await localDataApi.listNotes()
        if (editorSnapshot.current.workspace !== workspace) return false
        setNotes(loadedNotes)
        setFolders(loadedFolders)
        tree.moveFolder(node.path, nextPath)
        const active = editorSnapshot.current.activeNote
        if (active?.relativePath.startsWith(`${node.path}/`)) {
          const path = nextPath + active.relativePath.slice(node.path.length)
          const moved = loadedNotes.find((note) => note.relativePath === path)
          if (moved) followMovedNote(moved)
          setQuery('')
        } else if (!active && affectsSelection && session === noteSession.current) {
          const path = nextPath + activeTreePath.slice(node.path.length)
          setQuery('')
          setFolderFilter(path)
          setDraft(emptyDraft(path))
        }
        if (moving) succeed('notice.moved', { path: nextPath })
        else succeed('notice.renamed', { name: nextPath })
      }
      recordQuickNoteActivity(moving ? 'Move Quick Note entry' : 'Rename Quick Note entry')
      return true
    } finally { setBusy(false) }
  }

  function followMovedNote(note: QuickNote): void {
    const current = editorSnapshot.current
    if (!current.dirty) return applyNote(note)
    // Edits made while the filesystem operation was in flight belong to the new path.
    const next = { ...current.draft, folderPath: note.folderPath }
    editorSnapshot.current = { ...current, activeNote: note, draft: next }
    setActiveId(note.id)
    setFolderFilter(note.folderPath)
    setDraft(next)
  }

  async function exportTreeNotes(targets: QuickNote[]): Promise<void> {
    if (!targets.length) return
    if (dirty && targets.some((note) => note.id === activeId) && !await persistDraft(false)) return
    try {
      const listed = await localDataApi.listNotes()
      const relativePaths = targets.map((note) => {
        const current = listed.find((item) => item.id === note.id) ?? note
        return current.relativePath || (current.folderPath ? `${current.folderPath}/${current.id}` : current.id)
      })
      const selected = await open({ directory: true, multiple: false, title: t('tree.export') })
      const directory = Array.isArray(selected) ? selected[0] : selected
      if (!directory) return
      const count = await localDataApi.exportNotes(directory, relativePaths)
      succeed('notice.exportedFiles', { count })
    } catch (cause) { fail(cause) }
  }

  async function deleteTreeNode(node: NoteTreeNode): Promise<void> {
    if (node.kind === 'file') {
      if (node.note?.id === activeId) return remove()
      if (!node.note || !await dialog.confirm(t('confirm.delete', { title: node.note.title }), { dangerous: true })) return
      try {
        await localDataApi.deleteNote(node.note.id)
        recordQuickNoteActivity('Delete Quick Note entry')
        setNotes((items) => items.filter((item) => item.id !== node.note?.id))
        succeed('notice.deleted')
      } catch (cause) { fail(cause) }
      return
    }
    if (diskConflict?.relativePath.startsWith(`${node.path}/`)) return
    if (!await dialog.confirm(t('confirm.deleteFolder', { path: node.path }), { dangerous: true })) return
    try {
      const moved = await localDataApi.deleteNoteFolder(node.path)
      recordQuickNoteActivity('Delete Quick Note entry')
      if (folderFilter === node.path || folderFilter.startsWith(`${node.path}/`)) {
        await reloadWorkspaceAfterDelete({ key: 'notice.folderDeleted', values: { count: moved } })
        return
      }
      const [loadedNotes, loadedFolders] = await Promise.all([localDataApi.listNotes(), localDataApi.listNoteFolders()])
      setNotes(loadedNotes)
      setFolders(loadedFolders)
      if (draft.folderPath === node.path || draft.folderPath.startsWith(`${node.path}/`)) setDraft((current) => ({ ...current, folderPath: '' }))
      succeed('notice.folderDeleted', { count: moved })
    } catch (cause) { fail(cause) }
  }

  function editorSelection(): { start: number; end: number } | null {
    const selection = editorViewRef.current?.state.selection.main
    if (!selection) return null
    return { start: selection.from, end: selection.to }
  }

  function selectEditorRange(start: number, end: number): void {
    const editor = editorViewRef.current
    if (!editor) return
    editor.dispatch({ selection: { anchor: start, head: end }, scrollIntoView: true })
  }

  function closeFind(): void {
    findBar.close()
    setReplacedCount(0)
    editorViewRef.current?.focus()
  }

  function openFind(): void {
    if (!activeNote) return
    const selection = editorSelection()
    const selected = selection && selection.end > selection.start ? draft.content.slice(selection.start, selection.end) : undefined
    findIndexRef.current = 0
    setReplacedCount(0)
    if (selected !== undefined) setFind(selected)
    findBar.open()
  }

  function findAround(forward: boolean): void {
    if (!find) return
    const selection = editorSelection()
    const fromIndex = forward ? selection?.end ?? findIndexRef.current : selection?.start ?? findIndexRef.current
    const result = findNextMatchWithWrap(draft.content, find, findOptions, fromIndex, forward)
    if (!result) {
      findBar.notify('noMatches')
      return
    }
    if (result.wrapped) findBar.notify(forward ? 'wrappedStart' : 'wrappedEnd')
    findIndexRef.current = forward ? result.match.end : result.match.start
    selectEditorRange(result.match.start, result.match.end)
  }

  function replaceCurrent(all: boolean): void {
    if (!find) return
    if (all) {
      const result = replaceAllMatches(draft.content, find, replace, findOptions)
      if (result.count === 0) findBar.notify('noMatches')
      else {
        patchDraft({ content: result.content })
        setReplacedCount(result.count)
        succeed('notice.replaced', { count: result.count })
      }
      return
    }
    const result = replaceCurrentMatch(draft.content, find, replace, findOptions, editorSelection())
    if (!result.replaced) {
      findBar.notify('noMatches')
      return
    }
    patchDraft({ content: result.content })
    setReplacedCount((count) => count + 1)
    findIndexRef.current = result.nextFrom
    const query = find
    const options = findOptions
    window.requestAnimationFrame(() => {
      const match = findNextMatch(result.content, query, options, result.nextFrom, true)
      if (match) {
        findIndexRef.current = match.end
        selectEditorRange(match.start, match.end)
      }
    })
  }

  function applyQuickTransform(): void {
    const view = editorViewRef.current
    const selection = view?.state.selection.main
    const from = selection?.from ?? 0
    const to = selection && !selection.empty ? selection.to : draft.content.length
    try {
      const selected = draft.content.slice(from, to)
      const replacement = transformNoteText(selected, transform)
      patchDraft({ content: `${draft.content.slice(0, from)}${replacement}${draft.content.slice(to)}` })
      window.requestAnimationFrame(() => {
        const editor = editorViewRef.current
        editor?.dispatch({ selection: { anchor: from, head: from + replacement.length }, scrollIntoView: true })
        editor?.focus()
      })
      succeed('notice.transformed')
    } catch (cause) { fail(cause) }
  }

  function closeQuickReplace(): void {
    setQuickReplaceOpen(false)
    const trigger = quickReplaceButton.current ?? toolbar.current?.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')
    trigger?.focus({ preventScroll: true })
  }

  function applyQuickReplace(action: QuickReplaceActionId): void {
    const selection = editorViewRef.current?.state.selection.main
    const start = selection?.from ?? 0
    const end = selection?.to ?? start
    const hasSelection = end > start
    const source = hasSelection ? draft.content.slice(start, end) : draft.content
    try {
      const transformed = runQuickReplace(source, action)
      patchDraft({ content: hasSelection ? `${draft.content.slice(0, start)}${transformed}${draft.content.slice(end)}` : transformed })
    } catch (cause) { fail(cause) }
  }

  async function openVault(): Promise<void> {
    try { await localDataApi.openNoteVault() } catch (cause) { fail(cause) }
  }

  function prefixLines(prefix: 'bullet' | 'numbered'): void {
    const selection = editorViewRef.current?.state.selection.main
    const start = selection?.from ?? 0
    const end = selection?.to ?? draft.content.length
    patchDraft({ content: prefixSelectedLines(draft.content, start, end, prefix) })
  }

  async function formatCurrent(): Promise<void> {
    if (!draft.content.trim() || busy) return
    const revision = revisionRef.current
    setBusy(true)
    try {
      const content = await formatNoteContent(draft.content, draft.syntax, settings.editor.sqlDialect)
      if (revision !== revisionRef.current) return
      patchDraft({ content })
      succeed('notice.formatted')
    } catch (cause) { fail(cause) } finally { setBusy(false) }
  }

  function insertMarkdown(prefix: string, suffix: string, placeholder: string): void {
    const view = editorViewRef.current
    const selection = view?.state.selection.main
    const from = selection?.from ?? draft.content.length
    const to = selection?.to ?? from
    const selected = draft.content.slice(from, to) || placeholder
    const insertion = `${prefix}${selected}${suffix}`
    patchDraft({ content: `${draft.content.slice(0, from)}${insertion}${draft.content.slice(to)}` })
    window.requestAnimationFrame(() => {
      const editor = editorViewRef.current
      if (!editor) return
      const anchor = from + prefix.length
      editor.dispatch({ selection: { anchor, head: anchor + selected.length }, scrollIntoView: true })
      editor.focus()
    })
  }

  function attachmentEditor(): EditorView | undefined {
    const editor = editorViewRef.current
    return editor?.dom.isConnected ? editor : undefined
  }

  function enqueueAttachments(sources: AttachmentSource[], requestedSelection?: AttachmentSelection): void {
    const { activeNote, diskConflict, draft, mutating, workspace: root } = editorSnapshot.current
    if (!sources.length || !activeNote || diskConflict || mutating || loadedWorkspace.current !== root) return
    const session = noteSession.current
    const sourceContent = draft.content
    const selection = requestedSelection ?? attachmentEditor()?.state.selection.main
      ?? { from: sourceContent.length, to: sourceContent.length }
    const stillSelected = () => editorSnapshot.current.workspace === root && noteSession.current === session && Boolean(editorSnapshot.current.activeNote)

    attachmentQueue.current = attachmentQueue.current.then(async (previous) => {
      if (!stillSelected()) return
      const imported: QuickNoteAttachment[] = []
      let failure: unknown
      for (const source of sources) {
        try {
          const attachment = await source(root)
          if (!stillSelected()) return
          if (attachment) imported.push(attachment)
        } catch (cause) {
          if (!stillSelected()) return
          failure ??= cause
        }
      }
      if (failure) fail(failure)
      if (!imported.length) return previous
      const editor = attachmentEditor()
      const current = editorSnapshot.current.draft
      const offset = previous?.session === session && previous.content === current.content
        && previous.sourceContent === sourceContent && previous.selection.from === selection.from
        && previous.selection.to === selection.to ? previous.caret : undefined
      const fallback = editor?.state.selection.main.head ?? current.content.length
      const target = offset !== undefined ? { from: offset, to: offset }
        : current.content === sourceContent ? selection : { from: fallback, to: fallback }
      const from = Math.min(target.from, current.content.length)
      const to = Math.min(target.to, current.content.length)
      const before = from > 0 && current.content[from - 1] !== '\n' ? '\n' : ''
      const after = to < current.content.length && current.content[to] !== '\n' ? '\n' : ''
      const insertion = before + imported.map((attachment) => attachment.markdown).join('\n') + after
      const content = current.content.slice(0, from) + insertion + current.content.slice(to)
      const caret = from + insertion.length
      if (editor?.state.doc.toString() === current.content) {
        editor.dispatch({ changes: { from, to, insert: insertion }, selection: { anchor: caret }, scrollIntoView: true })
        editor.focus()
      }
      if (editorSnapshot.current.draft.content !== content || current.syntax !== 'text/markdown') {
        patchDraft({ content, syntax: 'text/markdown' })
      }
      setAttachmentUrls((urls) => {
        const next = { ...urls }
        for (const { relativePath, dataUrl } of imported) {
          if (relativePath) next[relativePath] = dataUrl
        }
        return next
      })
      recordQuickNoteActivity('Add Quick Note attachment')
      if (!failure) succeed('notice.imagesAttached', { count: imported.length })
      recordOperation(t('operation.attach'), imported.map(({ name }) => name).join(', '), 'success')
      return { session, sourceContent, selection, content, caret }
    }).catch((cause: unknown) => { if (stillSelected()) fail(cause); return undefined })
  }

  function handleImagePaste(event: ClipboardEvent): void {
    if (!attachmentEditor()?.dom.contains(event.target as Node)) return
    const { clipboardData } = event
    const file = transferredImages(clipboardData)[0]
    if (!file && !Array.from(clipboardData.types).some((type) => type.startsWith('image/'))
      && !Array.from(clipboardData.items).some((item) => item.type.startsWith('image/'))) return
    event.preventDefault()
    enqueueAttachments([async (root) => {
      const image = file ?? await clipboardApi.readImageFile()
      if (!image) throw new Error(t('notice.clipboardImageEmpty'))
      return quickNoteAttachmentApi.importImageFile(root, image)
    }])
  }

  function handleImageDrop(event: DragEvent): void {
    if (!hasTransferredFiles(event.dataTransfer)) return
    event.preventDefault()
    const editor = attachmentEditor()
    if (!editor?.dom.contains(event.target as Node)) return
    const offset = editor.posAtCoords({ x: event.clientX, y: event.clientY })
    const sources = transferredImages(event.dataTransfer).slice(0, 20)
      .map((file): AttachmentSource => (root) => quickNoteAttachmentApi.importImageFile(root, file))
    enqueueAttachments(sources, offset === null ? undefined : { from: offset, to: offset })
  }

  function succeed(key: QuickNoteMessageKey, values?: MessageValues): void { showToast({ tone: 'success', message: t(key, values) }) }
  function failMessage(key: QuickNoteMessageKey, values?: MessageValues): void { showToast({ tone: 'error', message: t(key, values) }) }
  function fail(cause: unknown): void { showToast({ tone: 'error', message: toProductError(cause).message }) }

  const fontSelect = (
    <FontSelect className="quick-note-font-select" ariaLabel={t('editor.font')} disabled={!activeNote}
      value={draft.fontName} emptyLabel={t('editor.fontDefault')} labels={{ 'ui-monospace': t('editor.fontMono') }}
      onChange={(fontName) => {
        patchDraft({ fontName })
        if (fontName) void save((current) => ({ ...current, editor: { ...current.editor, quickNoteFontName: fontName } }))
      }} />
  )
  const fontSize = (
    <input className="quick-note-font-size" aria-label={t('editor.fontSize')} type="number" min={8} max={48}
      disabled={!activeNote} value={activeNote ? draft.fontSize : settings.editor.quickNoteFontSize}
      onChange={(event) => { const next = event.target.valueAsNumber; if (Number.isFinite(next)) patchDraft({ fontSize: Math.min(48, Math.max(8, Math.round(next))) }) }} />
  )
  const spacingOptions = [1, 1.2, 1.4, 1.6, 1.8, 2]
  if (!spacingOptions.includes(draft.lineSpacing)) {
    spacingOptions.push(draft.lineSpacing)
    spacingOptions.sort((a, b) => a - b)
  }
  const spacingSelect = (
    <select className="quick-note-line-spacing" aria-label={t('editor.lineHeight')} title={t('editor.lineHeight')}
      value={draft.lineSpacing} disabled={!activeNote} onChange={(event) => {
        const lineSpacing = Number(event.target.value)
        patchDraft({ lineSpacing, lineHeight: lineSpacing <= 1.05 ? 'compact' : lineSpacing <= 1.45 ? 'normal' : 'relaxed' })
      }}>
      {spacingOptions.map((value) => <option key={value} value={value}>{value.toFixed(1)}×</option>)}
    </select>
  )

  const fullToolbar = toolbarSize === 'full'
  const tinyToolbar = toolbarSize === 'tiny'
  const showSyntax = fullToolbar || toolbarSize === 'compact'
  const syntaxSelect = (
    <select className="quick-note-syntax" aria-label={t('editor.syntax')} disabled={!activeNote} value={draft.syntax}
      onChange={(event) => patchDraft({ syntax: event.target.value as QuickNote['syntax'] })}>
      {NOTE_SYNTAX.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
  )
  const wrapButton = (
    <NoteToolbarButton icon={WrapText} label={t(activeNote && draft.lineWrapping ? 'editor.nowrap' : 'editor.wrap')}
      pressed={Boolean(activeNote && draft.lineWrapping)} disabled={!activeNote} onClick={() => patchDraft({ lineWrapping: !draft.lineWrapping })} />
  )
  const formatButton = (
    <NoteToolbarButton icon={WandSparkles} label={t('format.document')} disabled={!activeNote || !draft.content.trim() || busy} onClick={() => void formatCurrent()} />
  )
  const attachmentButton = (
    <NoteToolbarButton icon={ImagePlus} label={t('attachment.add')} disabled={!activeNote || busy}
      onClick={() => enqueueAttachments([quickNoteAttachmentApi.chooseAndImport])} />
  )
  const replaceButton = (
    <NoteToolbarButton icon={Replace} ref={quickReplaceButton} label={t('replace.title')} pressed={quickReplaceOpen}
      onClick={() => setQuickReplaceOpen((value) => !value)} />
  )
  const vaultButton = (
    <NoteToolbarButton icon={FolderOpen} label={t('replace.openVault')} onClick={() => void openVault()} />
  )
  const lists = <>
    <NoteToolbarButton icon={List} label={t('format.list')} disabled={!activeNote} onClick={() => prefixLines('bullet')} />
    <NoteToolbarButton icon={ListOrdered} label={t('format.numbered')} disabled={!activeNote} onClick={() => prefixLines('numbered')} />
  </>

  return (
    <main
      className="utility-workbench quick-note-workbench"
      onDragOverCapture={(event) => {
        if (!hasTransferredFiles(event.dataTransfer)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = attachmentEditor()?.dom.contains(event.target as Node) ? 'copy' : 'none'
      }}
      onDropCapture={handleImageDrop}
    >
      <h1 className="visually-hidden">{t('title')}</h1>
      {(diskConflict || previousDrafts.length > 0) && <section className="quick-note-recovery">
        {diskConflict && (
          <div className="quick-note-disk-conflict">
            <span role="alert">{t('notice.diskConflict')}</span>
            <button type="button" disabled={busy} onClick={() => void loadDiskVersion()}>{t('action.loadDiskVersion')}</button>
          </div>
        )}
        {previousDrafts.length > 0 && <button type="button" onClick={() => void copyPreviousDraft()}><CopyPlus />{t('toolbar.copyPreviousDraft')}</button>}
      </section>}
      <QuickNoteWorkspace treeOpen={treeOpen} replaceOpen={quickReplaceOpen} replace={(
        <aside className="quick-replace-panel" onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.defaultPrevented) return
          event.preventDefault()
          closeQuickReplace()
        }}>
          <header><strong>{t('replace.title')}</strong><button type="button" aria-label={t('action.closeFind')} onClick={closeQuickReplace}><X /></button></header>
          <div>
            {quickReplaceActionIds.map((action) => <button type="button" key={action} disabled={!activeNote} onClick={() => applyQuickReplace(action)}>{t(`replace.${action}` as QuickNoteMessageKey)}</button>)}
          </div>
        </aside>
      )}>
        <aside className="quick-note-sidebar">
          <div className="quick-note-search">
            <Search />
            <input aria-label={t('search.placeholder')} value={query} placeholder={t('search.placeholder')} onChange={(event) => setQuery(event.target.value)} />
          </div>
          <div className="quick-note-list-controls">
            <label><input type="checkbox" checked={includeContent} onChange={(event) => setIncludeContent(event.target.checked)} />{t('search.content')}</label>
            <select aria-label={t('search.sort')} value={noteSort} onChange={(event) => setNoteSort(event.target.value as NoteSort)}>
              <option value="modified">{t('search.sort.modified')}</option>
              <option value="created">{t('search.sort.created')}</option>
              <option value="name">{t('search.sort.name')}</option>
            </select>
          </div>
          <VaultTreeActions className="quick-note-tree-actions" tooltipSide="bottom"
            create={{ label: t('search.new'), onClick: openCreateNote }}
            folder={{ label: t('folder.create'), onClick: openCreateFolder }}
            save={{ label: t('action.save'), active: dirty, disabled: !activeNote || busy || Boolean(diskConflict), onClick: () => void persistDraft(true) }}
            remove={{ label: t('action.delete'), disabled: !selectedNode || busy || Boolean(diskConflict),
              onClick: () => { if (selectedNode) void deleteTreeNode(selectedNode) } }}
            git={{ label: t('tree.git'), badge: gitChangeCount, onClick: (event) => {
              event.currentTarget.focus()
              setGitOpen(true)
            } }}
            expanded={treeExpanded === 'expandAll'}
            toggle={{ label: t(treeExpanded === 'expandAll' ? 'tree.collapseAll' : 'tree.expandAll'),
              onClick: () => void save((current) => ({ ...current, vault: { ...current.vault, quickNoteTreeExpandMode: treeExpanded === 'expandAll' ? 'collapseAll' : 'expandAll' } })) }}
            locate={{ label: t('tree.locate'), disabled: !activeNote, onClick: () => {
              setQuery('')
              if (activeNote) setFolderFilter(activeNote.folderPath)
              tree.locate(activeTreePath)
            } }}
          />
          {tree.paths.length > 1 && <div className="quick-note-tree__selection">{t('tree.selected', { count: tree.paths.length })}</div>}
          <div className="quick-note-tree-scroll">
            <QuickNoteTree
              nodes={noteTree}
              tree={tree}
              onOpenNote={(note) => { if (note.id !== activeId) void selectNote(note) }}
              onSelectFolder={(path) => { void selectFolder(path) }}
              onMove={(node, targetDirectory) => { void changeTreeEntry(node, 'move', targetDirectory).catch(fail) }}
              onAction={(node, action, files) => { void runTreeAction(node, action, files) }}
              labels={{
                rename: t('tree.rename'),
                move: t('tree.move'),
                duplicate: t('tree.duplicate'),
                export: t('tree.export'),
                info: t('tree.info'),
                delete: t('tree.delete'),
                reveal: t('tree.reveal')
              }}
              onGit={() => setGitOpen(true)}
              gitLabel={t('tree.git')}
            />
            {!noteTree.length && <div className="quick-note-empty"><NotebookPen /><span>{t(query ? 'note.noMatches' : 'note.none')}</span></div>}
          </div>
        </aside>
        <section className="quick-note-editor quick-note-editor-shell">
          <div ref={toolbar} className="quick-note-toolbar" data-size={toolbarSize}>
            <NoteToolbarButton icon={treeOpen ? PanelLeftClose : PanelLeftOpen} label={t(treeOpen ? 'sidebar.hide' : 'sidebar.show')}
              onClick={() => setTreeOpen((value) => !value)} />
            <div className="quick-note-view-switch segmented glass-control" role="tablist" aria-label={t('title')}>
              {([['editor', FilePenLine], ['split', Columns2], ['preview', Eye]] as const).map(([mode, Icon]) => (
                <button key={mode} className={viewMode === mode ? 'segmented__item segmented__item--active' : 'segmented__item'}
                  type="button" role="tab" aria-selected={viewMode === mode} aria-label={t(`view.${mode}`)} title={t(`view.${mode}`)}
                  onClick={() => setViewMode(mode)}><Icon size={15} /></button>
              ))}
            </div>
            {isMarkdown && <NoteToolbarButton icon={ListTree} label={t('outline.title')} pressed={outlineVisible}
              controls={outlineVisible ? outlineId : undefined} onClick={() => setOutlineOpen((open) => !open)} />}
            <span className="quick-note-toolbar__divider" aria-hidden="true" />
            <NoteColorPicker key={activeId} value={draft.color} disabled={!activeNote} onChange={(color) => patchDraft({ color })} />
            {showSyntax && syntaxSelect}
            {fullToolbar && <>{fontSelect}{fontSize}{spacingSelect}</>}
            {showSyntax && wrapButton}
            {!tinyToolbar && formatButton}
            {fullToolbar && lists}
            <span className="quick-note-toolbar__drag-zone" data-tauri-drag-region aria-hidden="true" />
            <NoteToolbarButton icon={Search} label={t('toolbar.findReplace')} disabled={!activeNote} pressed={findVisible}
              onClick={findVisible ? closeFind : openFind} />
            {fullToolbar && attachmentButton}
            {!tinyToolbar && replaceButton}
            {fullToolbar && vaultButton}
            <NoteToolbarPopup label={t('toolbar.more')} key={workspace}>
              {(close) => <>
                <label>{t('editor.title')}<input disabled={!activeNote} value={activeNote ? draft.title : ''} placeholder={t('note.untitled')}
                  onChange={(event) => patchDraft({ title: event.target.value })} onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); close() }
                  }} /></label>
                <label>{t('folder.move')}<select value={draft.folderPath} disabled={!activeNote}
                  onChange={(event) => patchDraft({ folderPath: event.target.value })}>
                  <option value="">{t('folder.root')}</option>
                  {draft.folderPath && !folders.some((folder) => folder.path === draft.folderPath) && <option value={draft.folderPath}>{draft.folderPath}</option>}
                  {folders.map((folder) => <option key={folder.path} value={folder.path}>{folder.path}</option>)}
                </select></label>
                {!showSyntax && <label>{t('editor.syntax')}{syntaxSelect}</label>}
                {!fullToolbar && <>
                  <label>{t('editor.font')}{fontSelect}</label>
                  <label>{t('editor.fontSize')}{fontSize}</label>
                  <label>{t('editor.lineHeight')}{spacingSelect}</label>
                  <div className="quick-note-more__actions" onClick={(event) => {
                    if ((event.target as Element).closest('button')) close()
                  }}>
                    {!showSyntax && wrapButton}
                    {tinyToolbar && formatButton}
                    {lists}
                    {attachmentButton}
                    {tinyToolbar && replaceButton}
                    {vaultButton}
                  </div>
                </>}
                <div className="quick-note-more__commands">
                  <button type="button" onClick={() => { close(); void importNote() }}><FileInput />{t('toolbar.import')}</button>
                  <button type="button" disabled={!activeNote} onClick={() => { close(); if (activeNote) void exportTreeNotes([activeNote]) }}><Download />{t('toolbar.export')}</button>
                  <button type="button" disabled={!activeNote} onClick={() => { close(); void duplicate() }}><CopyPlus />{t('toolbar.duplicate')}</button>
                  <button type="button" disabled={!activeNote} onClick={() => { close(); setInfoVisible(true) }}><Info />{t('tree.info')}</button>
                </div>
                <div className="quick-note-more__format">
                  <NoteToolbarButton icon={Bold} label={t('format.bold')} disabled={!activeNote} onClick={() => { close(); insertMarkdown('**', '**', t('format.text')) }} />
                  <NoteToolbarButton icon={Italic} label={t('format.italic')} disabled={!activeNote} onClick={() => { close(); insertMarkdown('_', '_', t('format.text')) }} />
                  <NoteToolbarButton icon={Code2} label={t('format.code')} disabled={!activeNote} onClick={() => { close(); insertMarkdown('`', '`', t('format.codeText')) }} />
                  <select aria-label={t('transform.label')} disabled={!activeNote} value={transform} onChange={(event) => setTransform(event.target.value)}>
                    {(['uppercase', 'lowercase', 'trimLines', 'sortLines', 'uniqueLines', 'jsonPretty'] as const).map((id) => (
                      <option key={id} value={id}>{t(`transform.${id}`)}</option>
                    ))}
                  </select>
                  <button type="button" disabled={!activeNote} onClick={() => { close(); applyQuickTransform() }}>{t('transform.apply')}</button>
                </div>
              </>}
            </NoteToolbarPopup>
          </div>
          {findVisible && activeNote && (
            <FindReplaceBar className="quick-note-find" focusRequest={findBar.focusRequest}
              findText={find} options={findOptions} matchCount={matchCount}
              onFindTextChange={(value) => { findIndexRef.current = 0; setReplacedCount(0); setFind(value) }}
              onOptionsChange={(options) => { findIndexRef.current = 0; setReplacedCount(0); setFindOptions(options) }}
              onFind={findAround} onClose={closeFind}
              replace={{ text: replace, count: replacedCount, onChange: setReplace, onReplace: replaceCurrent }} />
          )}
          {infoVisible && (
            <ToolDialog title={t('tree.info')} closeLabel={t('info.close')} width={440} onClose={() => setInfoVisible(false)}
              footer={<button className="tool-dialog-command" type="button" onClick={() => setInfoVisible(false)}>{t('info.close')}</button>}>
              <dl className="quick-note-info">
                <div><dt>{t('info.row.path')}</dt><dd>{activeNote?.relativePath || '—'}</dd></div>
                <div><dt>{t('info.created')}</dt><dd>{formatNoteDate(activeNote?.createdAt, locale)}</dd></div>
                <div><dt>{t('info.row.modified')}</dt><dd>{formatNoteDate(activeNote?.updatedAt, locale)}</dd></div>
                <div><dt>{t('info.row.lines')}</dt><dd>{String(stats.lines)}</dd></div>
                <div><dt>{t('info.row.words')}</dt><dd>{String(stats.words)}</dd></div>
                <div><dt>{t('info.row.characters')}</dt><dd>{String(stats.characters)}</dd></div>
              </dl>
            </ToolDialog>
          )}
          <div
            className={`quick-note-content quick-note-content--${viewMode}${outlineVisible ? ' quick-note-content--outline' : ''}`}
            style={{ ['--quick-note-note-font-size' as string]: `${draft.fontSize}px`, ['--quick-note-note-font-family' as string]: cssFontFamily(draft.fontName), ['--quick-note-note-line-spacing' as string]: String(draft.lineSpacing) }}
            onPasteCapture={handleImagePaste}
          >
            {activeNote ? (
              <>
                <ResizableColumns id="quick-note-editor-preview" className="quick-note-editor-preview"
                  defaultSizes={[1, 1]} minPaneWidths={[260, 260]}
                  primaryCollapsed={viewMode === 'preview'} secondaryCollapsed={viewMode === 'editor'}>
                  <CodeEditor key={editorSession} ariaLabel={t('editor.content')} value={draft.content} onChange={updateNoteContent}
                    initialViewState={lastView.current?.session === editorSession ? lastView.current.state : undefined}
                    onViewStateChange={(state) => { lastView.current = { session: editorSession, state } }}
                    onReady={(view) => {
                      editorViewRef.current = view
                      return () => { editorViewRef.current = undefined }
                    }} className="utility-code-editor text-code-editor quick-note-code-editor"
                    lineWrapping={draft.lineWrapping} language={editorLanguage} extensions={QUICK_NOTE_EDITOR_EXTENSIONS}
                    searchQuery={findVisible ? find : ''} searchOptions={findOptions} />
                  <NotePreview previewRef={previewRef} value={draft.content} html={previewHtml} onOpenLink={openPreviewLink} />
                </ResizableColumns>
                {outlineVisible && markdown && (
                  <nav id={outlineId} className="quick-note-outline" aria-label={t('outline.title')}>
                    <h2>{t('outline.title')}</h2>
                    {markdown.headings.length ? (
                      <ul>
                        {markdown.headings.map(({ offset, level, label }) => (
                          <li key={offset}>
                            <button type="button" style={{ paddingInlineStart: 8 + (level - 1) * 10 }}
                              title={label || t('outline.untitled')} onClick={() => jumpToHeading(offset)}>
                              {label || t('outline.untitled')}
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : <p>{t('outline.empty')}</p>}
                  </nav>
                )}
              </>
            ) : <div className="quick-note-select-empty">{t('status.empty')}</div>}
          </div>
          <footer className="quick-note-statusbar">
            <span>{activeTreePath || t('status.empty')}</span>
            <span>{activeNote ? t(dirty ? 'status.unsaved' : 'status.saved') : ''}</span>
            <span>{t('status.summary', { lines: stats.lines, characters: stats.characters })}</span>
          </footer>
        </section>
      </QuickNoteWorkspace>
      {reportError && <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>}
      {gitOpen && <QuickNoteGitPanel
        key={workspace}
        onClose={() => setGitOpen(false)}
        prepareWorkspace={prepareGitAction}
        onWorkingTreeChange={reloadAfterGitChange}
      />}
      {entryAction && (
        <ToolDialog title={t(entryAction.mode === 'move' ? 'tree.moveTitle' : 'tree.renameTitle')} closeLabel={t('info.close')}
          width={440} onClose={() => { if (!busy) setEntryAction(null) }} onSubmit={() => void submitEntryAction()} footer={<>
            <button className="tool-dialog-command" type="button" disabled={busy} onClick={() => setEntryAction(null)}>{t('note.createCancel')}</button>
            <button className="tool-dialog-command tool-dialog-command--primary" type="submit"
              disabled={busy || (entryAction.mode === 'rename' && !entryAction.value.trim())}>{t('tree.moveApply')}</button>
          </>}>
          <p className="tool-dialog-message">{t(entryAction.mode === 'move' ? 'tree.moveTarget' : 'note.createName')}</p>
          {entryAction.mode === 'move' ? (
            <select className="tool-dialog-field" aria-label={t('tree.moveTarget')} disabled={mutating} value={entryAction.value}
              onChange={(event) => setEntryAction({ ...entryAction, value: event.target.value, error: undefined })}>
              <option value="">{t('tree.moveRoot')}</option>
              {moveDestinations(entryAction.node, notes, folders).map((path) => <option key={path} value={path}>{path}</option>)}
            </select>
          ) : (
            <input className="tool-dialog-field" aria-label={t('note.createName')} readOnly={mutating} value={entryAction.value}
              onChange={(event) => setEntryAction({ ...entryAction, value: event.target.value, error: undefined })} />
          )}
          {entryAction.error && <p className="tool-dialog-error" role="alert">{entryAction.error}</p>}
        </ToolDialog>
      )}
      {createMode && (
        <ToolDialog title={t(createMode === 'folder' ? 'folder.createTitle' : 'note.createTitle')} closeLabel={t('info.close')}
          width={440} onClose={() => setCreateMode(null)} onSubmit={() => void (createMode === 'folder' ? submitCreateFolder() : submitCreateNote())} footer={<>
            <button className="tool-dialog-command" type="button" onClick={() => setCreateMode(null)}>{t('note.createCancel')}</button>
            <button className="tool-dialog-command tool-dialog-command--primary" type="submit" disabled={busy || !createName.trim()}>{t('note.createAction')}</button>
          </>}>
          <p className="tool-dialog-message">{t('note.createName')}</p>
          <input className="tool-dialog-field" aria-label={t('note.createName')} value={createName} onChange={(event) => setCreateName(event.target.value)} />
        </ToolDialog>
      )}
    </main>
  )
}

function NotePreview({ previewRef, value, html, onOpenLink }: {
  previewRef: React.Ref<HTMLElement>
  value: string
  html?: string
  onOpenLink: (href: string) => void
}) {
  function handleLink(event: MouseEvent<HTMLElement>): void {
    if (event.button !== (event.type === 'auxclick' ? 1 : 0) || !(event.target instanceof Element)) return
    const href = event.target.closest('a[href]')?.getAttribute('href')?.trim()
    if (href === undefined) return
    if (href.startsWith('#')) {
      if (event.button === 1 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) event.preventDefault()
      return
    }
    event.preventDefault()
    onOpenLink(href)
  }

  return html === undefined
    ? <article ref={previewRef} className="quick-note-preview"><pre>{value}</pre></article>
    : <article ref={previewRef} className="quick-note-preview" onClick={handleLink} onAuxClick={handleLink}
        dangerouslySetInnerHTML={{ __html: html }} />
}

function transferredImages(data: DataTransfer): File[] {
  const files = Array.from(data.files).filter(isQuickNoteImageFile)
  if (files.length) return files
  return Array.from(data.items).flatMap((item) => {
    const file = item.kind === 'file' ? item.getAsFile() : null
    return file && isQuickNoteImageFile(file) ? [file] : []
  })
}

function hasTransferredFiles(data: DataTransfer): boolean {
  return data.files.length > 0 || data.types.includes('Files') || Array.from(data.items).some((item) => item.kind === 'file')
}

function attachmentPaths(content: string): string[] {
  return [...new Set([...content.matchAll(/(?:\(|["'])(attachments\/[A-Za-z0-9_.-]+)(?:\)|["'])/g)].map((match) => match[1]))]
}

const QUICK_NOTE_EDITOR_EXTENSIONS = [EditorState.allowMultipleSelections.of(true), rectangularSelection(), crosshairCursor()]

function emptyDraft(folderPath = ''): Draft {
  return {
    title: '',
    content: '',
    tags: [],
    color: 'default',
    folderPath,
    editorFont: 'default',
    lineHeight: 'normal',
    fontSize: 14,
    fontName: '',
    lineSpacing: 1,
    lineWrapping: true,
    syntax: 'text/plain'
  }
}

function noteDraft(note: QuickNote): Draft {
  return {
    title: note.title,
    content: note.content,
    tags: note.tags,
    color: note.color,
    folderPath: note.folderPath,
    editorFont: note.editorFont,
    lineHeight: note.lineHeight,
    fontSize: note.fontSize,
    fontName: note.fontName,
    lineSpacing: note.lineSpacing,
    lineWrapping: note.lineWrapping,
    syntax: normalizeNoteSyntax(note.syntax)
  }
}

const NOTE_SYNTAX: Array<[QuickNote['syntax'], string]> = [
  ['text/plain', 'Text'],
  ['text/markdown', 'Markdown'],
  ['application/json', 'JSON'],
  ['text/java', 'Java'],
  ['text/javascript', 'JavaScript'],
  ['text/typescript', 'TypeScript'],
  ['text/python', 'Python'],
  ['text/html', 'HTML'],
  ['text/xml', 'XML'],
  ['text/yaml', 'YAML'],
  ['text/sql', 'SQL']
]

export function transformNoteText(value: string, operation: string): string {
  if (operation === 'uppercase') return value.toLocaleUpperCase()
  if (operation === 'lowercase') return value.toLocaleLowerCase()
  if (operation === 'trimLines') return value.split(/\r?\n/).map((line) => line.trim()).join('\n')
  if (operation === 'sortLines') return value.split(/\r?\n/).sort((left, right) => left.localeCompare(right)).join('\n')
  if (operation === 'uniqueLines') return [...new Set(value.split(/\r?\n/))].join('\n')
  if (operation === 'jsonPretty') return JSON.stringify(JSON.parse(value), null, 2)
  return value
}

function firstNoteInTree(nodes: NoteTreeNode[]): QuickNote | undefined {
  for (const node of nodes) {
    const note = node.note ?? firstNoteInTree(node.children)
    if (note) return note
  }
}

function sortNotes(notes: QuickNote[]): QuickNote[] { return notes.sort((left, right) => right.updatedAt - left.updatedAt) }
function sortFolders(folders: QuickNoteFolder[]): QuickNoteFolder[] { return folders.sort((left, right) => left.path.localeCompare(right.path)) }
function sanitizeFolderName(value: string): string {
  const title = value.trim()
  if (!title || title.length > 180 || /[\r\n\0]/.test(title)) throw new Error('Invalid title')
  const sanitized = title.replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '').trim().slice(0, 180)
  if (!sanitized) throw new Error('Invalid file name')
  return sanitized
}

function moveDestinations(node: NoteTreeNode, notes: QuickNote[], folders: QuickNoteFolder[]): string[] {
  const paths = new Set(folders.map((folder) => folder.path))
  for (const note of notes) {
    if (!note.folderPath) continue
    const parts = note.folderPath.split('/')
    for (let index = 1; index <= parts.length; index += 1) paths.add(parts.slice(0, index).join('/'))
  }
  return [...paths].filter((path) => path !== node.path && !path.startsWith(`${node.path}/`)).sort((left, right) => left.localeCompare(right))
}

function normalizeFolderPath(value: string): string { return value.trim().replace(/\\/g, '/').split('/').map((part) => part.trim()).filter((part) => part && part !== '.' && part !== '..').join('/').slice(0, 512) }
function firstContentLine(content: string): string { return content.split(/\r?\n/).find((line) => line.trim())?.replace(/^#+\s*/, '').slice(0, 80) ?? '' }
function formatTime(value: number, locale: string): string { return new Intl.DateTimeFormat(locale, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(value) }
function documentStats(value: string) { return { lines: value ? value.split(/\r?\n/).length : 0, words: value.trim() ? value.trim().split(/\s+/).length : 0, characters: value.length } }

function formatNoteDate(value: number | undefined, locale: string): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString(locale)
}
