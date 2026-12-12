import { readVaultSelection, rememberVaultSelection } from '../../shared/vaultWorkspaceSelection'
import { useExternalFileImport } from '../../platform/api/externalFilesApi'
import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory } from '@codemirror/commands'
import { json } from '@codemirror/lang-json'
import { bracketMatching } from '@codemirror/language'
import { Compartment, EditorState } from '@codemirror/state'
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers
} from '@codemirror/view'
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CloudDownload,
  CloudUpload,
  Copy,
  Download,
  Eraser,
  FileJson,
  FilePlus2,
  FolderOpen,
  History,
  GitBranch,
  GitCommitHorizontal,
  ListTree,
  LoaderCircle,
  Minimize2,
  MoreHorizontal,
  Move,
  Pencil,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Undo2,
  Unplug,
  WrapText,
  X,
  XCircle
} from 'lucide-react'
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ComponentProps, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { useLocalizedMessages, type LocalizedMessageKey, type MessageValues } from '../../app/localizedMessages'
import { useI18n } from '../../app/i18n'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { localDataApi } from '../../platform/api/localDataApi'
import { userFilesApi } from '../../platform/api/userFilesApi'
import { vaultApi } from '../../platform/api/vaultApi'
import type {
  VaultDocument,
  VaultGitDetails,
  VaultGitDiffResult,
  VaultGitOperation,
  VaultSnapshot
} from '../../platform/contracts/vault'
import { electronCodeHighlighting } from '../../shared/codeHighlight'
import { codeEditorSearchHighlight } from '../../shared/codeEditorSearchHighlight'
import { transformPastedDocument } from '../../shared/transformPastedDocument'
import { errorMessage } from '../../shared/errors'
import {
  defaultFindReplaceOptions,
  findAllMatches,
  findNextMatch,
  findNextMatchWithWrap,
  replaceAllMatches,
  replaceCurrentMatch,
  type FindReplaceOptions
} from '../../shared/findReplace'
import { ancestorDirectoryPaths } from '../../shared/vaultTreeExpand'
import { VaultTreeActions } from '../../shared/VaultTreeActions'
import { useVaultTree } from '../../shared/useVaultTree'
import type { SelectionGesture } from '../../shared/vaultSelection'
import { collectVaultFolders, selectVaultRows, type VaultListRow, type VaultListSort } from './jsonVaultList'
import { open } from '@tauri-apps/plugin-dialog'
import { useDesktopDialog } from '../../shared/DesktopDialogProvider'
import { ToolDialog } from '../../shared/ToolDialog'
import { useToast } from '../../shared/ToastProvider'
import { canMoveVaultEntry, readDraggedVaultEntry, renamedVaultPath, uniqueDuplicatePath, vaultDragDestination, vaultDragKindType, vaultDragPathType } from './jsonVaultActions'
import { GitDiffView } from '../quickNote/QuickNoteGitPanel'
import { WorkspacePanes } from '../../shared/WorkspacePanes'
import { toolWebviewApis } from '../../platform/api/toolWebviewApi'
import { FuncHistoryDialog } from '../history/FuncHistoryDialog'
import { useOperationHistory } from '../history/useOperationHistory'
import { parseOperationMetadata, useOperationRestore } from '../history/operationRestore'
import { useSettings } from '../settings/SettingsProvider'
import { FontSelect } from '../../shared/components/FontSelect'
import { recordJsonVaultActivity, setJsonVaultEditorDirty } from '../settings/vaultCheckpoints'
import { describeJsonSession } from './jsonSession'
import { jsonMessages } from './jsonMessages'
import { JsonPathPicker } from './JsonPathPicker'
import { formatJson, validateJson, JsonToolError, type JsonPathEntry } from './jsonTools'
import { JsonTaskError, runJsonTask, type JsonInspection, type JsonTask, type JsonTaskResult } from './jsonTask'
import './jsonDialogs.css'

type JsonMessageKey = LocalizedMessageKey<typeof jsonMessages>
type JsonNotice = { key: JsonMessageKey; values?: MessageValues } | { raw: string }
type JsonAction = Exclude<JsonTask, { kind: 'inspect' }>
type JsonTransform = Exclude<JsonAction, { kind: 'paths' }>
const backgroundValidationThreshold = 50_000
const emptySnippet = '{\n\n}'
const exampleSnippet = JSON.stringify({ name: 'MooTool', tools: ['JSON', 'PDF'], local: true }, null, 2)

const jsonHistorySummary: Partial<Record<JsonMessageKey, JsonMessageKey>> = {
  'notice.formatted': 'action.format',
  'notice.minified': 'action.minify',
  'notice.escaped': 'action.escape',
  'notice.unescaped': 'action.unescape',
  'notice.escapedText': 'action.escapeText',
  'notice.unescapedText': 'action.unescapeText',
  'notice.swapped': 'history.swap',
  'notice.toXml': 'history.toXml',
  'notice.toJson': 'history.toJson',
  'notice.toBean': 'history.toBean',
  'notice.beanToJson': 'history.beanToJson'
}

const jsonEditorLayout = { id: 'json-two-pane', sizes: [190, 800], minimums: [150, 360] }
const jsonInspectorLayout = { id: 'json-three-pane', legacyId: 'json-workbench', sizes: [190, 520, 280], minimums: [150, 360, 220] }

function JsonIconAction({ label, ...props }: ComponentProps<'button'> & { label: string }) {
  return <button type="button" className="toolbar-button toolbar-button--icon" aria-label={label} title={label} {...props} />
}

function JsonWorkspace({ inspectorVisible, children: [vault, editor, inspector] }: {
  inspectorVisible: boolean
  children: [ReactElement, ReactElement, ReactElement]
}) {
  return <WorkspacePanes className="json-workbench__content" layout={inspectorVisible ? jsonInspectorLayout : jsonEditorLayout}
    compact={{ below: 1080, layout: jsonEditorLayout }} left={vault} editor={editor} right={inspectorVisible ? inspector : undefined} />
}

interface EditorMetrics {
  content: string
  anchor: number
  head: number
  line: number
  scrollTop: number
}

type VaultSelection = { path: string; kind: 'file' | 'folder' }

export function JsonToolSurface() {
  const dialog = useDesktopDialog()
  const showToast = useToast()
  const { settings, save, ready: settingsReady } = useSettings()
  const { t, locale } = useLocalizedMessages(jsonMessages)
  const { t: settingsText } = useI18n()
  const recordOperation = useOperationHistory('json')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [outputDialog, setOutputDialog] = useState<{ title: string; value: string } | null>(null)
  const [inputConversion, setInputConversion] = useState<'xmlToJson' | 'beanToJson' | null>(null)
  const [conversionInput, setConversionInput] = useState('')
  const [conversionError, setConversionError] = useState('')
  const [calculating, setCalculating] = useState(false)
  const [taskError, setTaskError] = useState('')
  const taskController = useRef<AbortController | undefined>(undefined)
  const historyCompartment = useRef(new Compartment())
  const readOnlyCompartment = useRef(new Compartment())
  const hostRef = useRef<HTMLDivElement>(null)
  const importedPath = useRef<string | undefined>(undefined)
  const editorRef = useRef<EditorView | undefined>(undefined)
  const sessionId = useRef(crypto.randomUUID())
  const revision = useRef(0)
  const wrapCompartment = useRef(new Compartment())
  const ariaCompartment = useRef(new Compartment())
  const searchCompartment = useRef(new Compartment())
  const findIndexRef = useRef(0)
  const findInputRef = useRef<HTMLInputElement>(null)
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [replaceText, setReplaceText] = useState('')
  const [findOptions, setFindOptions] = useState<FindReplaceOptions>(defaultFindReplaceOptions)
  const [replacedCount, setReplacedCount] = useState(0)
  const [metrics, setMetrics] = useState<EditorMetrics>({
    content: '',
    anchor: 0,
    head: 0,
    line: 1,
    scrollTop: 0
  })
  const [wrap, setWrap] = useState(settings.editor.softWrap)
  const [indent, setIndent] = useState<2 | 4>(2)
  const [sortKeys, setSortKeys] = useState(false)
  const [ignoreCase, setIgnoreCase] = useState(false)
  const [checkDuplicateKeys, setCheckDuplicateKeys] = useState(true)
  const formatOptions = { indent, sortKeys, ignoreCase, checkDuplicateKeys }
  const formatOptionsRef = useRef(formatOptions)
  formatOptionsRef.current = formatOptions
  const [className, setClassName] = useState('Root')
  const [jsonPath, setJsonPath] = useState('$')
  const [pathEntries, setPathEntries] = useState<JsonPathEntry[]>()
  const [inspection, setInspection] = useState<{ input: string; details: boolean; ignoreCase: boolean } & (
    { result: JsonInspection } | { error: unknown }
  )>()
  const [notice, setNotice] = useState<JsonNotice>({ key: 'notice.ready' })
  const [copied, setCopied] = useState(false)
  const [compositionStarts, setCompositionStarts] = useState(0)
  const [compositionEnds, setCompositionEnds] = useState(0)
  const [reportError, setReportError] = useState('')
  const [vault, setVault] = useState<VaultSnapshot>()
  const [readyVaultRoot, setReadyVaultRoot] = useState<string | null>(null)
  const [vaultDocument, setVaultDocument] = useState<VaultDocument>()
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const inspectorButton = useRef<HTMLButtonElement>(null)
  const [vaultSelection, setVaultSelection] = useState<VaultSelection>()
  const [vaultQuery, setVaultQuery] = useState('')
  const [vaultIncludeContent, setVaultIncludeContent] = useState(true)
  const [vaultSort, setVaultSort] = useState<VaultListSort>('name')
  const [contentMatches, setContentMatches] = useState<ReadonlySet<string>>(new Set())
  const moreMenuRef = useRef<HTMLDetailsElement>(null)
  const jsonExpandMode = settings.vault.jsonTreeExpandMode === 'collapseAll' ? 'collapseAll' : 'expandAll'
  const vaultSelectionPath = vaultSelection?.path ?? ''
  const [vaultBusy, setVaultBusy] = useState(false)
  const [gitRunning, setGitRunning] = useState(false)
  const [gitRequestId, setGitRequestId] = useState('')
  const [gitDetailsOpen, setGitDetailsOpen] = useState(false)
  const gitOpener = useRef<HTMLButtonElement | null>(null)
  const [gitNotice, setGitNotice] = useState<{ text: string; failed: boolean }>()
  const [gitDetails, setGitDetails] = useState<VaultGitDetails>({ diff: '', commits: [] })
  const [gitDiff, setGitDiff] = useState<VaultGitDiffResult>({ files: [] })
  const [gitDiffPath, setGitDiffPath] = useState('')
  const [gitTab, setGitTab] = useState<'changes' | 'history'>('changes')
  const [gitSelected, setGitSelected] = useState('')
  const [gitRemoteDraft, setGitRemoteDraft] = useState(settings.vault.gitRemote)
  const [gitCommitMessage, setGitCommitMessage] = useState(t('git.defaultMessage'))
  const [vaultMenu, setVaultMenu] = useState<{ entry: VaultSelection; paths: string[]; left: number; top: number } | null>(null)
  const [vaultDropTarget, setVaultDropTarget] = useState<string | null>(null)
  const draggedVaultEntry = useRef<VaultSelection | null>(null)
  const [gitDetailsBusy, setGitDetailsBusy] = useState(false)
  const metricsRef = useRef(metrics)
  const vaultDocumentRef = useRef(vaultDocument)
  const vaultSnapshotRef = useRef<VaultSnapshot | undefined>(undefined)
  const vaultRefreshRequest = useRef(0)
  const vaultOpenRequest = useRef(0)
  const pendingWrite = useRef<Promise<boolean> | undefined>(undefined)
  const failedWrite = useRef<{ document: VaultDocument; text: string } | undefined>(undefined)
  const openWorkspaceRequested = useRef(false)
  const detachedVaultDraft = useRef(false)
  metricsRef.current = metrics
  vaultDocumentRef.current = vaultDocument
  const savedEditorText = useMemo(() => vaultDocument && editorText(vaultDocument.content), [vaultDocument])
  const vaultDirty = savedEditorText !== undefined && metrics.content !== savedEditorText
  const emptyWorkspace = Boolean(vault?.rootPath && vault.rootPath === readyVaultRoot
    && !vaultDocument && !metrics.content && !detachedVaultDraft.current)
  const noticeText = localizeNotice(notice, t)
  const vaultFileKey = vault?.files.map((file) => `${file.relativePath}\0${file.modifiedAt}\0${file.sizeBytes}`).join('\n') ?? ''
  const vaultRows = useMemo(() => vault
    ? selectVaultRows(vault.files, vault.directories, vaultQuery, vaultIncludeContent, contentMatches, vaultSort) : [],
  [vault, vaultQuery, vaultIncludeContent, contentMatches, vaultSort])
  const vaultFolders = useMemo(() => vault ? [...collectVaultFolders(vault.files, vault.directories)] : [], [vault])
  const vaultTree = useVaultTree(vaultFolders, jsonExpandMode, vaultSelectionPath,
    (expanded) => vaultRows.filter((row) => ancestorDirectoryPaths(vaultRowPath(row)).every((parent) => expanded.has(parent))),
    vaultRowPath)
  const { rows: visibleVaultRows, paths: selectedVaultPaths, expanded: expandedFolders } = vaultTree
  const multipleVaultSelection = selectedVaultPaths.length > 1
  const selectedRow = selectedVaultPaths.length === 1 ? visibleVaultRows.find((row) => vaultRowPath(row) === selectedVaultPaths[0]) : undefined
  const selectedEntry = selectedRow && { kind: selectedRow.kind, path: vaultRowPath(selectedRow) }
  const vaultLocatePath = vaultDocument?.relativePath ?? ''

  useEffect(() => { setJsonVaultEditorDirty(vaultDirty) }, [vaultDirty])

  const saveOnIdle = useEffectEvent(() => {
    if (vaultBusy || gitDetailsOpen || !vaultDirty || !vaultDocument || editorRef.current?.composing) return
    // A conflict must not create a background retry loop. Editing or explicitly saving retries it.
    if (failedWrite.current?.document === vaultDocument && failedWrite.current.text === metrics.content) return
    void saveVaultDocument(true)
  })

  useEffect(() => {
    if (!vaultDirty || vaultBusy || gitDetailsOpen || !vault?.rootPath || vault.rootPath !== readyVaultRoot) return
    const timer = window.setTimeout(saveOnIdle, 250)
    return () => window.clearTimeout(timer)
  }, [vaultDirty, vaultBusy, gitDetailsOpen, vault?.rootPath, readyVaultRoot, vaultDocument, metrics.content, compositionEnds])

  useEffect(() => {
    const keyword = vaultQuery.trim().toLocaleLowerCase()
    if (!vault || !keyword || !vaultIncludeContent) {
      setContentMatches(new Set())
      return
    }
    let cancelled = false
    const candidates = vault.files.filter((file) => file.sizeBytes <= 20 * 1024 * 1024 && !file.relativePath.toLocaleLowerCase().includes(keyword))
    void (async () => {
      const matched = new Set<string>()
      for (const file of candidates) {
        if (cancelled) return
        try {
          const document = await vaultApi.read(file.relativePath)
          if (document.content.toLocaleLowerCase().includes(keyword)) matched.add(file.relativePath)
        } catch {
          // A file that cannot be read does not match the content search.
        }
      }
      if (!cancelled) setContentMatches(matched)
    })()
    return () => { cancelled = true }
  }, [vault, vaultFileKey, vaultIncludeContent, vaultQuery])
  useEffect(() => {
    const menu = moreMenuRef.current
    if (!menu) return
    const close = () => { menu.open = false }
    const outside = (event: Event) => {
      if (menu.open && event.target instanceof Node && !menu.contains(event.target)) close()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !menu.open) return
      event.preventDefault()
      event.stopPropagation()
      close()
      menu.querySelector('summary')?.focus()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('keydown', escape, true)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', close)
    }
  }, [vault?.rootPath])

  useEffect(() => {
    if (vault?.rootPath && vaultDocument) {
      rememberVaultSelection('json', vault.rootPath, vaultDocument.relativePath)
    }
  }, [vault?.rootPath, vaultDocument?.relativePath])

  useExternalFileImport('json', async (path) => {
    importedPath.current = path
    vaultOpenRequest.current += 1
    try {
      await refreshVault(false)
      setVaultQuery('')
      await openVaultDocument(path)
      recordJsonVaultActivity('Import external file')
    } finally {
      importedPath.current = undefined
    }
  }, (cause) => setNotice({ raw: errorMessage(cause, 'json.vault.import') }))

  useOperationRestore('json', (entry) => {
    const metadata = parseOperationMetadata(entry)
    if (metadata.indent === 2 || metadata.indent === 4) setIndent(metadata.indent)
    if (typeof metadata.sortKeys === 'boolean') setSortKeys(metadata.sortKeys)
    if (typeof metadata.ignoreCase === 'boolean') setIgnoreCase(metadata.ignoreCase)
    if (typeof metadata.checkDuplicateKeys === 'boolean') setCheckDuplicateKeys(metadata.checkDuplicateKeys)
    if (typeof metadata.className === 'string') setClassName(metadata.className)
    if (typeof metadata.wrap === 'boolean') setWrap(metadata.wrap)
    if (typeof metadata.jsonPath === 'string') setJsonPath(metadata.jsonPath)
    replaceDocument(entry.outputText || entry.inputText, { key: 'notice.ready' })
  })

  useEffect(() => {
    setWrap(settings.editor.softWrap)
  }, [settings.editor.softWrap])

  const inspectorVisible = inspectorOpen && !emptyWorkspace
  const filePath = vaultDocument?.relativePath

  function closeInspector(): void {
    setInspectorOpen(false)
    inspectorButton.current?.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (!emptyWorkspace && filePath) editorRef.current?.focus()
  }, [emptyWorkspace, filePath])

  useEffect(() => () => { taskController.current?.abort() }, [
    filePath, vault?.rootPath, conversionInput, inputConversion, jsonPath, className,
    indent, sortKeys, ignoreCase, checkDuplicateKeys, locale
  ])

  useEffect(() => {
    const desktopLayout = window.matchMedia('(min-width: 1321px)')
    const syncInspector = () => {
      if (!desktopLayout.matches) setInspectorOpen(false)
    }
    desktopLayout.addEventListener('change', syncInspector)
    return () => desktopLayout.removeEventListener('change', syncInspector)
  }, [])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const length = metrics.content.length

    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: metrics.content,
        selection: { anchor: Math.min(metrics.anchor, length), head: Math.min(metrics.head, length) },
        extensions: [
          historyCompartment.current.of(history()),
          lineNumbers(),
          drawSelection(),
          highlightActiveLine(),
          highlightActiveLineGutter(),
          bracketMatching(),
          json(),
          electronCodeHighlighting(),
          keymap.of([
            ...defaultKeymap,
            ...historyKeymap,
            indentWithTab
          ]),
          wrapCompartment.current.of(wrap ? EditorView.lineWrapping : []),
          readOnlyCompartment.current.of(EditorState.readOnly.of(!vaultDocument)),
          searchCompartment.current.of(findOpen ? codeEditorSearchHighlight(findQuery, findOptions) : []),
          ariaCompartment.current.of(EditorView.contentAttributes.of({
            'aria-label': t('aria.editor'),
            spellcheck: 'false',
            autocapitalize: 'off',
            autocomplete: 'off'
          })),
          transformPastedDocument(() => (content) => {
            try {
              return formatJson(content, formatOptionsRef.current)
            } catch {
              // Paste invalid or duplicate-key input as typed so it remains editable.
              return content
            }
          }),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged && !update.selectionSet) return
            if (update.docChanged) {
              taskController.current?.abort()
              failedWrite.current = undefined
              setPathEntries(undefined)
              setNotice({ key: 'notice.ready' })
              setTaskError('')
            }
            const selection = update.state.selection.main
            setMetrics((current) => ({
              ...current,
              content: update.state.doc.toString(),
              anchor: selection.anchor,
              head: selection.head,
              line: update.state.doc.lineAt(selection.head).number
            }))
          })
        ]
      })
    })

    const handleScroll = () => {
      setMetrics((current) => ({ ...current, scrollTop: view.scrollDOM.scrollTop }))
    }
    const handleCompositionStart = () => setCompositionStarts((value) => value + 1)
    const handleCompositionEnd = () => setCompositionEnds((value) => value + 1)

    view.scrollDOM.scrollTop = metrics.scrollTop
    view.scrollDOM.addEventListener('scroll', handleScroll, { passive: true })
    view.contentDOM.addEventListener('compositionstart', handleCompositionStart)
    view.contentDOM.addEventListener('compositionend', handleCompositionEnd)
    editorRef.current = view
    view.focus()

    return () => {
      view.scrollDOM.removeEventListener('scroll', handleScroll)
      view.contentDOM.removeEventListener('compositionstart', handleCompositionStart)
      view.contentDOM.removeEventListener('compositionend', handleCompositionEnd)
      editorRef.current = undefined
      view.destroy()
    }
  }, [])

  useEffect(() => {
    editorRef.current?.dispatch({
      effects: readOnlyCompartment.current.reconfigure(EditorState.readOnly.of(!vaultDocument))
    })
  }, [vaultDocument])

  useEffect(() => {
    if (!settingsReady) return
    let cancelled = false
    let dispose: (() => void) | undefined
    void refreshVault(false, true).catch((cause: unknown) => {
      if (!cancelled) setNotice({ raw: errorMessage(cause, 'json.vault.snapshot') })
    })
    void vaultApi.subscribe(() => {
      void refreshVault(true).catch((cause: unknown) => {
        if (!cancelled) setNotice({ raw: errorMessage(cause, 'json.vault.watch') })
      })
    }).then((unlisten) => {
      if (cancelled) unlisten()
      else dispose = unlisten
    }).catch((cause: unknown) => {
      if (!cancelled) setNotice({ raw: errorMessage(cause, 'json.vault.subscribe') })
    })
    return () => {
      cancelled = true
      dispose?.()
    }
  }, [settingsReady, settings.data.directory, settings.vault.hideGitignoredFiles, settings.vault.jsonPath, settings.vault.rootDirectory])

  useEffect(() => {
    if (!vaultMenu) return
    const close = () => setVaultMenu(null)
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    const focusFrame = window.requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.json-vault-menu button:not(:disabled)')?.focus())
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', closeOnEscape)
    window.addEventListener('blur', close)
    return () => {
      window.cancelAnimationFrame(focusFrame)
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('blur', close)
    }
  }, [vaultMenu])

  useEffect(() => {
    const view = editorRef.current
    if (!view) return
    view.dispatch({
      effects: wrapCompartment.current.reconfigure(wrap ? EditorView.lineWrapping : [])
    })
  }, [wrap])

  useEffect(() => {
    const view = editorRef.current
    if (!view) return
    view.dispatch({
      effects: searchCompartment.current.reconfigure(findOpen ? codeEditorSearchHighlight(findQuery, findOptions) : [])
    })
  }, [findOpen, findOptions, findQuery])

  useEffect(() => {
    const handleFindShortcut = (event: KeyboardEvent) => {
      if (emptyWorkspace || document.querySelector('dialog[open]') || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return
      const key = event.key.toLowerCase()
      if (key !== 'f' && key !== 'r') return
      event.preventDefault()
      openJsonFind()
    }
    window.addEventListener('keydown', handleFindShortcut)
    return () => window.removeEventListener('keydown', handleFindShortcut)
  })

  useEffect(() => {
    const view = editorRef.current
    if (!view) return
    view.dispatch({
      effects: ariaCompartment.current.reconfigure(EditorView.contentAttributes.of({
        'aria-label': t('aria.editor'),
        spellcheck: 'false',
        autocapitalize: 'off',
        autocomplete: 'off'
      }))
    })
  }, [t])

  const inspectInBackground = metrics.content.length >= backgroundValidationThreshold || (inspectorVisible && Boolean(metrics.content))
  const smallValidation = useMemo(() => inspectInBackground ? undefined : validateJson(metrics.content), [inspectInBackground, metrics.content])
  useEffect(() => {
    if (!inspectInBackground) return
    const controller = new AbortController()
    const input = metrics.content
    const details = inspectorVisible
    const timer = window.setTimeout(() => {
      void runJsonTask({ kind: 'inspect', input, details, ignoreCase }, controller.signal).then((result) => {
        if (!controller.signal.aborted) setInspection({ input, details, ignoreCase, result })
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) setInspection({ input, details, ignoreCase, error })
      })
    }, 150)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [metrics.content, ignoreCase, inspectorVisible, inspectInBackground])

  const currentInspection = inspectInBackground && inspection?.input === metrics.content
    && inspection.details === inspectorVisible && inspection.ignoreCase === ignoreCase ? inspection : undefined
  const inspected = currentInspection && 'result' in currentInspection ? currentInspection.result : undefined
  const validation = smallValidation ?? (currentInspection && 'error' in currentInspection ? { kind: 'error' as const, cause: currentInspection.error }
    : inspected?.status === 'valid' ? { kind: 'valid' as const, rootType: inspected.rootType }
    : { kind: inspected ? 'idle' as const : 'pending' as const })
  const findMatches = useMemo(() => findAllMatches(metrics.content, findQuery, findOptions), [findOptions, findQuery, metrics.content])
  const analysis = inspected?.analysis
  const duplicates = inspected?.duplicates ?? []
  const session = useMemo(() => describeJsonSession({
    ...metrics,
    wrap,
    indent,
    sortKeys,
    jsonPath,
    compositionStarts,
    compositionEnds
  }), [
    compositionEnds,
    compositionStarts,
    indent,
    jsonPath,
    metrics,
    sortKeys,
    wrap
  ])
  const sessionSummary = t('session.summary', {
    length: session.contentLength,
    line: session.line,
    from: session.selectionFrom,
    to: session.selectionTo
  })
  const inspectorShowsValidation = !('raw' in notice) && notice.key === 'notice.ready'
  const validationText = validation.kind === 'valid' ? t('validation.valid', { type: validation.rootType })
    : validation.kind === 'error' ? jsonErrorText(validation.cause, t)
    : t(validation.kind === 'pending' ? 'validation.pending' : 'validation.idle')

  useEffect(() => {
    revision.current += 1
    void toolWebviewApis.json.report({
      sessionId: sessionId.current,
      stateRevision: revision.current,
      stateDigest: session.digest,
      stateSummary: sessionSummary
    }).then(() => setReportError('')).catch((cause: unknown) => {
      setReportError(errorMessage(cause, 'json.session.report'))
    })
  }, [session.digest, sessionSummary])

  function replaceDocument(content: string, message: JsonNotice, source: 'edit' | 'disk' = 'edit'): void {
    taskController.current?.abort()
    const view = editorRef.current
    if (!view) return
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: content },
      selection: { anchor: 0 },
      scrollIntoView: true,
      annotations: isolateHistory.of('full'),
      effects: source === 'disk' ? historyCompartment.current.reconfigure([]) : undefined
    })
    // A disk load starts a new undo history. Never autosave an undo from another file.
    if (source === 'disk') view.dispatch({ effects: historyCompartment.current.reconfigure(history()) })
    setNotice(message)
    view.focus()
  }

  function openJsonFind(): void {
    const view = editorRef.current
    const selection = view?.state.selection.main
    const selected = selection && selection.to > selection.from ? metrics.content.slice(selection.from, selection.to) : undefined
    findIndexRef.current = 0
    setReplacedCount(0)
    if (selected !== undefined) setFindQuery(selected)
    setFindOpen(true)
    findInputRef.current?.select()
  }

  function closeJsonFind(): void {
    setFindOpen(false)
    setReplacedCount(0)
    editorRef.current?.focus()
  }

  function notifyFind(key: 'find.noMatches' | 'find.wrappedStart' | 'find.wrappedEnd'): void {
    setNotice({ key })
    showToast({ tone: 'info', message: t(key) })
  }

  function selectJsonRange(start: number, end: number): void {
    const view = editorRef.current
    if (!view) return
    view.dispatch({ selection: { anchor: start, head: end }, scrollIntoView: true })
  }

  function findJsonAround(forward: boolean): void {
    if (!findQuery) return
    const selection = editorRef.current?.state.selection.main
    const fromIndex = forward ? selection?.to ?? findIndexRef.current : selection?.from ?? findIndexRef.current
    const result = findNextMatchWithWrap(metrics.content, findQuery, findOptions, fromIndex, forward)
    if (!result) {
      notifyFind('find.noMatches')
      return
    }
    if (result.wrapped) notifyFind(forward ? 'find.wrappedStart' : 'find.wrappedEnd')
    findIndexRef.current = forward ? result.match.end : result.match.start
    selectJsonRange(result.match.start, result.match.end)
  }

  function replaceJson(all: boolean): void {
    const view = editorRef.current
    if (!view || !findQuery) return
    if (all) {
      const result = replaceAllMatches(metrics.content, findQuery, replaceText, findOptions)
      if (result.count === 0) notifyFind('find.noMatches')
      else {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: result.content } })
        setReplacedCount(result.count)
      }
      return
    }
    const selection = view.state.selection.main
    const result = replaceCurrentMatch(metrics.content, findQuery, replaceText, findOptions, { start: selection.from, end: selection.to })
    if (!result.replaced) {
      notifyFind('find.noMatches')
      return
    }
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: result.content } })
    setReplacedCount((count) => count + 1)
    findIndexRef.current = result.nextFrom
    const query = findQuery
    const options = findOptions
    window.requestAnimationFrame(() => {
      const match = findNextMatch(result.content, query, options, result.nextFrom, true)
      if (match) {
        findIndexRef.current = match.end
        selectJsonRange(match.start, match.end)
      }
    })
  }

  async function calculate<T extends JsonAction>(task: T): Promise<JsonTaskResult<T>> {
    taskController.current?.abort()
    const controller = new AbortController()
    taskController.current = controller
    setCalculating(true)
    setTaskError('')
    try {
      const result = await runJsonTask(task, controller.signal)
      controller.signal.throwIfAborted()
      return result
    } finally {
      if (taskController.current === controller) {
        taskController.current = undefined
        setCalculating(false)
      }
    }
  }

  function cancelCalculation(): void {
    taskController.current?.abort()
    setCalculating(false)
  }

  async function showOutput(task: JsonTransform, titleKey: JsonMessageKey): Promise<void> {
    const input = task.input
    try {
      const output = await calculate(task)
      setOutputDialog({ title: t(titleKey), value: output })
      setNotice({ raw: t(titleKey) })
      recordOperation(t(titleKey), t('operation.content', { length: input.length }), 'success', {
        inputText: input, outputText: output, metadata: { indent, sortKeys, ignoreCase, checkDuplicateKeys, wrap, jsonPath, className }
      })
      void localDataApi.saveFuncHistory({ funcType: 'json', summary: t(titleKey), inputText: input, outputText: output }).catch(() => undefined)
    } catch (cause) {
      if (isJsonAbort(cause)) return
      const message = jsonErrorText(cause, t)
      setTaskError(message)
      setNotice({ raw: message })
      recordOperation(t(titleKey), message, 'error', {
        inputText: input, metadata: { indent, sortKeys, ignoreCase, checkDuplicateKeys, wrap, jsonPath, className }
      })
    }
  }

  function closeInputConversion(): void {
    cancelCalculation()
    setInputConversion(null)
    setConversionError('')
  }

  function openInputConversion(kind: 'xmlToJson' | 'beanToJson', opener: HTMLButtonElement): void {
    cancelCalculation()
    setConversionInput('')
    setConversionError('')
    setInputConversion(kind)
    if (opener.getClientRects().length) opener.focus()
  }

  async function runInputConversion(): Promise<void> {
    if (!inputConversion) return
    const input = conversionInput
    const summaryKey = inputConversion === 'xmlToJson' ? 'history.toJson' : 'history.beanToJson'
    setConversionError('')
    try {
      const output = await calculate({ kind: inputConversion === 'xmlToJson' ? 'fromXml' : 'fromBean', input })
      setInputConversion(null)
      setConversionInput('')
      replaceDocument(output, { raw: t(summaryKey) })
      recordOperation(t(summaryKey), t('operation.content', { length: input.length }), 'success', {
        inputText: input, outputText: output, metadata: { indent, sortKeys, className }
      })
      void localDataApi.saveFuncHistory({ funcType: 'json', summary: t(summaryKey), inputText: input, outputText: output }).catch(() => undefined)
    } catch (cause) {
      if (isJsonAbort(cause)) return
      const message = jsonErrorText(cause, t)
      setConversionError(message)
      setNotice({ raw: message })
      recordOperation(t(summaryKey), message, 'error', { inputText: input, metadata: { indent, className } })
    }
  }

  function formatDocument(): void {
    void runTransform(
      { kind: 'format', input: metrics.content, options: { indent: 2, sortKeys: false, checkDuplicateKeys: false } },
      'notice.formatted'
    )
  }

  async function runTransform(task: JsonTransform, success: JsonMessageKey, summary?: JsonMessageKey): Promise<void> {
    const input = task.input
    try {
      const output = await calculate(task)
      replaceDocument(output, { key: success })
      recordOperation(t(success), t('operation.content', { length: input.length }), 'success', {
        inputText: input, outputText: output, metadata: { indent, sortKeys, ignoreCase, checkDuplicateKeys, wrap, jsonPath, className }
      })
      const summaryKey = summary ?? jsonHistorySummary[success]
      if (summaryKey) void localDataApi.saveFuncHistory({ funcType: 'json', summary: t(summaryKey), inputText: input, outputText: output }).catch(() => undefined)
    } catch (cause) {
      if (isJsonAbort(cause)) return
      const message = jsonErrorText(cause, t)
      setTaskError(message)
      setNotice({ raw: message })
      recordOperation(t(success), message, 'error', {
        inputText: input, metadata: { indent, sortKeys, ignoreCase, checkDuplicateKeys, wrap, jsonPath, className }
      })
    }
  }

  async function importContent(asSnippet = emptyWorkspace): Promise<void> {
    const root = vaultSnapshotRef.current?.rootPath
    try {
      const file = await userFilesApi.pickText(asSnippet ? 'json' : undefined)
      if (!file) return
      let content = file.content
      if (asSnippet && root) {
        if (!await createVaultDocument({ name: file.name, content }, root)) return
      } else {
        if (file.name.toLocaleLowerCase().endsWith('.xml')) content = await calculate({ kind: 'fromXml', input: content })
        replaceDocument(content, { key: 'notice.imported', values: { name: file.name } })
      }
      showToast({ tone: 'success', message: t('notice.imported', { name: file.name }) })
      recordOperation(t('operation.import'), `${file.name} · ${content.length}`, 'success', {
        outputText: content, metadata: { fileName: file.name, indent, sortKeys, wrap, jsonPath }
      })
    } catch (cause) {
      if (isJsonAbort(cause)) return
      const message = jsonErrorText(cause, t)
      setNotice({ raw: message })
      showToast({ tone: 'error', message })
      recordOperation(t('operation.import'), message, 'error')
    }
  }

  async function exportContent(): Promise<void> {
    try {
      const path = await userFilesApi.exportText(vaultDocument?.relativePath.split('/').at(-1) ?? 'mootool.json', metrics.content)
      if (!path) return
      setNotice({ key: 'notice.exported', values: { path } })
      showToast({ tone: 'success', message: t('notice.exported', { path }) })
      recordOperation(t('operation.export'), `${path} · ${metrics.content.length}`, 'success')
    } catch (cause) {
      const message = errorMessage(cause, 'json.export')
      showToast({ tone: 'error', message })
      setNotice({ raw: message })
      recordOperation(t('operation.export'), message, 'error')
    }
  }

  async function openPathPicker(): Promise<void> {
    try {
      const entries = await calculate({ kind: 'paths', input: metrics.content })
      setPathEntries(entries)
    } catch (cause) {
      if (isJsonAbort(cause)) return
      const message = jsonErrorText(cause, t)
      setTaskError(message)
      setNotice({ raw: message })
    }
  }

  async function runJsonPath(): Promise<void> {
    const input = metrics.content
    try {
      const output = await calculate({ kind: 'query', input, path: jsonPath })
      setOutputDialog({ title: t('history.query'), value: output })
      setNotice({ raw: t('history.query') })
      recordOperation(t('action.query'), `${jsonPath} · ${output.length}`, 'success', {
        inputText: input, outputText: output, metadata: { operation: 'jsonPath', jsonPath, indent, sortKeys, wrap }
      })
      void localDataApi.saveFuncHistory({ funcType: 'json', summary: t('history.query'), inputText: input, outputText: output }).catch(() => undefined)
    } catch (cause) {
      if (isJsonAbort(cause)) return
      const message = jsonErrorText(cause, t)
      setTaskError(message)
      setNotice({ raw: message })
      recordOperation(t('action.query'), message, 'error', { inputText: input, metadata: { operation: 'jsonPath', jsonPath } })
    }
  }

  async function copyContent(value = metrics.content): Promise<void> {
    try {
      await clipboardApi.writeText(value)
      setCopied(true)
      setNotice({ key: 'notice.copied' })
      showToast({ tone: 'success', message: t('notice.copied') })
      window.setTimeout(() => setCopied(false), 1400)
    } catch {
      setNotice({ key: 'notice.copyFailed' })
      showToast({ tone: 'error', message: t('notice.copyFailed') })
    }
  }

  async function refreshVault(external: boolean, openWorkspace = false): Promise<VaultSnapshot> {
    if (openWorkspace) openWorkspaceRequested.current = true
    const request = ++vaultRefreshRequest.current
    const snapshot = await vaultApi.snapshot()
    if (request !== vaultRefreshRequest.current) return snapshot
    const previousRoot = vaultSnapshotRef.current?.rootPath
    vaultSnapshotRef.current = snapshot
    setVault(snapshot)
    const opened = vaultDocumentRef.current
    if (previousRoot !== snapshot.rootPath) {
      setGitDetailsOpen(false)
      setVaultMenu(null)
      draggedVaultEntry.current = null
      setReadyVaultRoot(null)
      openWorkspaceRequested.current = true
      // Imports and conversions can produce a draft before a Vault is connected.
      if (previousRoot || (!opened && metricsRef.current.content)) {
        vaultOpenRequest.current += 1
        detachedVaultDraft.current ||= opened
          ? metricsRef.current.content !== editorText(opened.content)
          : Boolean(metricsRef.current.content)
        clearVaultDocument()
        setVaultQuery('')
        if (detachedVaultDraft.current) setNotice({ key: 'notice.vaultChangedDraft' })
        else replaceDocument('', { key: 'notice.ready' }, 'disk')
      }
    }
    if (openWorkspaceRequested.current) {
      openWorkspaceRequested.current = false
      if (!vaultDocumentRef.current && snapshot.rootPath && !detachedVaultDraft.current && !importedPath.current) {
        await openVaultWorkspace(snapshot, snapshot.rootPath)
        return vaultSnapshotRef.current ?? snapshot
      }
      setReadyVaultRoot(snapshot.rootPath)
    }
    setVaultSelection((selected) => {
      if (!selected) return selected
      const exists = selected.kind === 'file'
        ? snapshot.files.some((file) => file.relativePath === selected.path)
        : snapshot.directories.includes(selected.path)
      return exists ? selected : undefined
    })
    if (!opened || opened !== vaultDocumentRef.current || !snapshot.rootPath) return snapshot
    if (!snapshot.files.some((file) => file.relativePath === opened.relativePath)) {
      if (external) setNotice({ key: 'notice.externalRemoved', values: { path: opened.relativePath } })
      return snapshot
    }
    const previousText = editorText(opened.content)
    if (metricsRef.current.content !== previousText) {
      if (external) setNotice({ key: 'notice.externalDirty' })
      return snapshot
    }
    const latest = await vaultApi.read(opened.relativePath, snapshot.rootPath)
    if (request !== vaultRefreshRequest.current || opened !== vaultDocumentRef.current
      || metricsRef.current.content !== previousText) return snapshot
    if (latest.fingerprint !== opened.fingerprint) {
      setVaultDocument(latest)
      replaceDocument(latest.content, { key: 'notice.externalLoaded', values: { path: latest.relativePath } }, 'disk')
    }
    return snapshot
  }

  async function openVaultWorkspace(snapshot: VaultSnapshot, root: string): Promise<void> {
    const request = ++vaultOpenRequest.current
    const current = () => request === vaultOpenRequest.current && root === vaultSnapshotRef.current?.rootPath
      && !vaultDocumentRef.current && !detachedVaultDraft.current && !importedPath.current
    const previous = readVaultSelection('json', root)
    const path = snapshot.files.find((entry) => entry.relativePath === previous)?.relativePath
      ?? selectVaultRows(snapshot.files, snapshot.directories, '', false, new Set(), 'name')
        .find((entry) => entry.kind === 'file')?.file.relativePath
    try {
      const document = path ? await vaultApi.read(path, root) : await vaultApi.ensureWorkspaceDocument(root)
      if (!document || !current()) return
      activateVaultDocument(document)
      if (!path) {
        recordJsonVaultActivity('Create JSON snippet')
        await refreshVault(false)
      }
    } catch (cause) {
      if (current()) throw cause
    } finally {
      if (request === vaultOpenRequest.current && root === vaultSnapshotRef.current?.rootPath) setReadyVaultRoot(root)
    }
  }

  function activateVaultDocument(document: VaultDocument): void {
    detachedVaultDraft.current = false
    vaultDocumentRef.current = document
    setVaultDocument(document)
    setVaultSelection({ path: document.relativePath, kind: 'file' })
    vaultTree.selectOnly(document.relativePath)
    replaceDocument(document.content, { key: 'notice.ready' }, 'disk')
  }

  function clearVaultDocument(): void {
    vaultDocumentRef.current = undefined
    setVaultDocument(undefined)
    setVaultSelection(undefined)
    vaultTree.selectOnly('')
  }

  async function chooseVault(): Promise<void> {
    const root = await vaultApi.chooseRootDirectory()
    if (!root) return
    setVaultBusy(true)
    try {
      await vaultApi.configure(root)
      await refreshVault(false, true)
    } catch (cause) {
      setNotice({ raw: errorMessage(cause, 'json.vault.configure') })
    } finally {
      setVaultBusy(false)
    }
  }

  async function openVaultDocument(relativePath: string): Promise<void> {
    const request = ++vaultOpenRequest.current
    const root = vaultSnapshotRef.current?.rootPath ?? undefined
    const before = metricsRef.current.content
    const current = () => request === vaultOpenRequest.current && vaultSnapshotRef.current?.rootPath === root
      && metricsRef.current.content === before
    const restoreSelection = () => {
      const path = vaultDocumentRef.current?.relativePath
      if (request !== vaultOpenRequest.current || !path) return
      vaultTree.selectOnly(path)
      setVaultSelection({ path, kind: 'file' })
    }
    cancelCalculation()
    if (detachedVaultDraft.current) {
      if (!await dialog.confirm(t('confirm.openDirty'), { dangerous: true })) return restoreSelection()
    } else if ((vaultDirty || pendingWrite.current) && !await saveVaultDocument()) return restoreSelection()
    if (!current()) return restoreSelection()
    setVaultBusy(true)
    try {
      const document = await vaultApi.read(relativePath, root)
      if (!current()) return restoreSelection()
      activateVaultDocument(document)
    } catch (cause) {
      restoreSelection()
      if (request === vaultOpenRequest.current) setNotice({ raw: errorMessage(cause, 'json.vault.read') })
    } finally {
      setVaultBusy(false)
    }
  }

  async function commitVaultEdit<T>(root: string, write: () => Promise<T>, apply: (value: T) => void): Promise<void> {
    if (vaultSnapshotRef.current?.rootPath !== root) throw new Error(t('notice.vaultChangedBeforeSave'))
    setVaultBusy(true)
    try {
      const value = await write()
      if (vaultSnapshotRef.current?.rootPath !== root) return
      apply(value)
      setVaultQuery('')
      // A failed refresh must not offer to repeat an already committed write.
      await refreshVault(false).catch((cause) => {
        showToast({ tone: 'error', message: errorMessage(cause, 'json.vault.refresh') })
      })
    } finally {
      setVaultBusy(false)
    }
  }

  function newVaultPath(input: string, file: boolean): string {
    const path = input.trim().replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/$/, '')
    if (path.split('/').some((part) => !part || part.startsWith('.')) || (!file && /\.json$/i.test(path))) {
      throw new Error(t('prompt.invalidPath'))
    }
    return file && !/\.json$/i.test(path) ? `${path}.json` : path
  }

  async function createVaultDocument(
    seed = { name: 'snippet.json', content: metricsRef.current.content || emptySnippet },
    root = vaultSnapshotRef.current?.rootPath
  ): Promise<boolean> {
    const snapshot = vaultSnapshotRef.current
    if (!root) {
      await chooseVault()
      return false
    }
    if (!snapshot || snapshot.rootPath !== root) return false
    if (vaultDirty && !await saveVaultDocument()) return false
    const suggestion = unusedSnippetPath(seed.name, selectedEntry ?? vaultSelection, snapshot)
    const name = await dialog.prompt(t('prompt.newFile'), suggestion, {
      title: t('vault.new'), confirmLabel: t('prompt.create'), placeholder: t('prompt.fileHint'),
      submit: (input) => {
        const relativePath = newVaultPath(input, true)
        const request = ++vaultOpenRequest.current
        return commitVaultEdit(root, () => vaultApi.save({
          rootDirectory: root, relativePath, content: seed.content, expectedFingerprint: null
        }), (document) => {
          if (request !== vaultOpenRequest.current) return
          activateVaultDocument(document)
          setNotice({ key: 'notice.created', values: { path: document.relativePath } })
          recordJsonVaultActivity('Create JSON snippet')
        })
      }
    })
    if (name === null) return false
    window.requestAnimationFrame(() => {
      if (vaultSnapshotRef.current?.rootPath === root && !document.querySelector('dialog[open]')) editorRef.current?.focus()
    })
    return true
  }

  async function saveVaultDocument(automatic = false): Promise<boolean> {
    if (pendingWrite.current) return pendingWrite.current
    const document = vaultDocumentRef.current
    if (!document) {
      if (automatic) return false
      if (!vaultSnapshotRef.current?.rootPath) await chooseVault()
      const root = vaultSnapshotRef.current?.rootPath
      if (!root || vaultDocumentRef.current) return false
      return createVaultDocument(undefined, root)
    }
    const root = vaultSnapshotRef.current?.rootPath
    if (!root || root !== vault?.rootPath) return false
    const text = metricsRef.current.content
    if (text === editorText(document.content)) return true
    const write = writeVaultSnapshot(root, document, text, automatic)
    pendingWrite.current = write
    try {
      return await write
    } finally {
      pendingWrite.current = undefined
    }
  }

  async function writeVaultSnapshot(root: string, document: VaultDocument, text: string, automatic: boolean): Promise<boolean> {
    const original = document.content
    const usesCrlf = original.includes('\r\n') && !/[\r\n]/.test(original.replaceAll('\r\n', ''))
    setVaultBusy(true)
    try {
      const saved = await vaultApi.save({
        rootDirectory: root,
        relativePath: document.relativePath,
        content: usesCrlf ? text.replace(/\n/g, '\r\n') : text,
        expectedFingerprint: document.fingerprint
      })
      if (vaultSnapshotRef.current?.rootPath !== root || vaultDocumentRef.current !== document) return false
      failedWrite.current = undefined
      vaultDocumentRef.current = saved
      setVaultDocument(saved)
      if (!automatic && metricsRef.current.content === text) setNotice({ key: 'notice.saved', values: { path: saved.relativePath } })
      recordJsonVaultActivity('Update JSON snippet')
      await refreshVault(false).catch((cause) => {
        showToast({ tone: 'error', message: errorMessage(cause, 'json.vault.refresh') })
      })
      // Another edit during the write stays dirty and gets its own idle save.
      return vaultDocumentRef.current === saved && metricsRef.current.content === text
    } catch (cause) {
      if (vaultSnapshotRef.current?.rootPath !== root || vaultDocumentRef.current !== document) return false
      failedWrite.current = { document, text }
      const message = errorMessage(cause, 'json.vault.save')
      setNotice({ raw: message })
      showToast({ tone: 'error', message })
      return false
    } finally {
      setVaultBusy(false)
    }
  }

  async function createVaultDirectory(): Promise<void> {
    const root = vault?.rootPath
    if (!root) return chooseVault()
    const suggestion = [selectedDirectory(selectedEntry ?? vaultSelection), t('prompt.defaultFolder')].filter(Boolean).join('/')
    await dialog.prompt(t('prompt.newFolder'), suggestion, {
      title: t('vault.newFolder'), confirmLabel: t('prompt.create'),
      submit: (input) => commitVaultEdit(root, () => vaultApi.createDirectory(newVaultPath(input, false), root), (path) => {
        vaultTree.expand(path)
        setVaultSelection({ path, kind: 'folder' })
        setNotice({ key: 'notice.folderCreated', values: { path } })
        recordJsonVaultActivity('Create JSON Vault folder')
      })
    })
  }

  async function moveVaultEntry(entry: VaultSelection, destination: string, rename = false): Promise<void> {
    const root = vault?.rootPath
    if (!root || destination === entry.path) return
    await commitVaultEdit(root, async () => {
      const opened = vaultDocumentRef.current
      const fingerprint = entry.kind === 'file'
        ? (opened?.relativePath === entry.path ? opened : await vaultApi.read(entry.path, root)).fingerprint
        : null
      return vaultApi.move(entry.path, destination, fingerprint, root)
    }, (path) => {
      if (entry.kind === 'folder') vaultTree.moveFolder(entry.path, path)
      setVaultSelection({ path, kind: entry.kind })
      const opened = vaultDocumentRef.current
      if (opened && (opened.relativePath === entry.path || (entry.kind === 'folder' && opened.relativePath.startsWith(`${entry.path}/`)))) {
        const moved = { ...opened, relativePath: path + opened.relativePath.slice(entry.path.length) }
        vaultDocumentRef.current = moved
        setVaultDocument(moved)
      }
      setNotice({ key: rename ? 'vault.renamed' : 'notice.moved', values: { path } })
      recordJsonVaultActivity(rename ? 'Rename JSON Vault entry' : 'Move JSON Vault entry')
    })
  }

  async function chooseVaultDestination(entry: VaultSelection): Promise<void> {
    const parent = parentDirectory(entry.path)
    const choices = ['', ...vaultFolders.slice().sort((a, b) => a.localeCompare(b))]
      .filter((path) => path === parent || canMoveVaultEntry(entry.path, path))
      .map((value) => ({ value, label: value || t('prompt.root') }))
    await dialog.prompt(t('prompt.moveTo'), parent, {
      title: t('vault.contextMove'), confirmLabel: t('action.save'), choices,
      submit: (directory) => moveVaultEntry(entry, vaultDragDestination(entry.path, directory))
    })
  }

  async function renameVaultEntry(entry: VaultSelection): Promise<void> {
    const leaf = entry.path.split('/').at(-1) ?? entry.path
    const current = entry.kind === 'file' ? leaf.replace(/\.json$/i, '') : leaf
    await dialog.prompt(t('vault.renamePrompt'), current, {
      title: t('vault.rename'), confirmLabel: t('action.save'),
      submit: (name) => moveVaultEntry(entry, renamedVaultPath(entry.path, name, entry.kind === 'file'), true)
    })
  }

  async function exportSelectedVaultFile(paths: string[] = vaultFilePaths()): Promise<void> {
    if (!paths.length) return
    if (vaultDirty && vaultDocument && paths.includes(vaultDocument.relativePath)) {
      const saved = await saveVaultDocument()
      if (!saved) return
    }
    const selected = await open({ directory: true, multiple: false, title: t('vault.export') })
    const directory = Array.isArray(selected) ? selected[0] : selected
    if (!directory) return
    setVaultBusy(true)
    try {
      const count = await vaultApi.exportFiles(directory, paths)
      setNotice({ key: 'vault.exported', values: { count } })
    } catch (cause) {
      setNotice({ raw: errorMessage(cause, 'json.vault.export') })
    } finally {
      setVaultBusy(false)
    }
  }

  async function revealVaultEntry(entry: VaultSelection): Promise<void> {
    try {
      await vaultApi.revealEntry(entry.path)
    } catch (cause) {
      setNotice({ raw: errorMessage(cause, 'json.vault.reveal') })
    }
  }

  function openVaultMenu(entry: VaultSelection, clientX: number, clientY: number): void {
    const paths = selectedVaultPaths.includes(entry.path) ? selectedVaultPaths : [entry.path]
    if (!selectedVaultPaths.includes(entry.path)) {
      vaultTree.selectOnly(entry.path)
      setVaultSelection(entry)
    }
    setVaultMenu({
      entry,
      paths,
      left: Math.min(clientX, window.innerWidth - 180),
      top: Math.min(clientY, window.innerHeight - 220)
    })
  }

  function chooseVaultRow(entry: VaultSelection, gesture: SelectionGesture): boolean {
    const plain = vaultTree.select(entry.path, gesture)
    if (plain) setVaultSelection(entry)
    return plain
  }

  function vaultFilePaths(paths = selectedVaultPaths): string[] {
    const files = new Set(vault?.files.map((file) => file.relativePath) ?? [])
    return paths.filter((path) => files.has(path))
  }

  function startVaultDrag(event: React.DragEvent, entry: VaultSelection): void {
    draggedVaultEntry.current = entry
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(vaultDragPathType, entry.path)
    event.dataTransfer.setData(vaultDragKindType, entry.kind)
  }

  function allowVaultDrop(event: React.DragEvent, targetDirectory: string): void {
    const entry = draggedVaultEntry.current
    if (!entry || !canMoveVaultEntry(entry.path, targetDirectory)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'move'
    if (vaultDropTarget !== targetDirectory) setVaultDropTarget(targetDirectory)
  }

  function dropVaultEntry(event: React.DragEvent, targetDirectory: string): void {
    event.preventDefault()
    event.stopPropagation()
    const entry = readDraggedVaultEntry(event.dataTransfer) ?? draggedVaultEntry.current
    draggedVaultEntry.current = null
    setVaultDropTarget(null)
    if (!entry || !canMoveVaultEntry(entry.path, targetDirectory)) return
    void moveVaultEntry(entry, vaultDragDestination(entry.path, targetDirectory)).catch((cause) => {
      showToast({ tone: 'error', message: errorMessage(cause, 'json.vault.move') })
    })
  }

  function endVaultDrag(): void {
    draggedVaultEntry.current = null
    setVaultDropTarget(null)
  }

  async function openVaultFolder(): Promise<void> {
    try {
      await vaultApi.revealRoot()
    } catch (cause) {
      setNotice({ raw: errorMessage(cause, 'json.vault.open') })
    }
  }

  async function duplicateVaultDocument(paths: string[] = vaultFilePaths()): Promise<void> {
    const root = vault?.rootPath
    if (!root || !paths.length) return
    if (vaultDirty && !await saveVaultDocument()) return
    if (vaultSnapshotRef.current?.rootPath !== root) return
    const failures: string[] = []
    try {
      await commitVaultEdit(root, async () => {
        const taken = new Set([...vault.files.map((file) => file.relativePath), ...vault.directories])
        let last: VaultDocument | undefined
        for (const path of paths) {
          if (vaultSnapshotRef.current?.rootPath !== root) break
          try {
            const opened = vaultDocumentRef.current
            const source = opened?.relativePath === path ? opened : await vaultApi.read(path, root)
            const destination = uniqueDuplicatePath(path, taken)
            last = await vaultApi.duplicate(path, destination, source.fingerprint, root)
            taken.add(destination)
          } catch (cause) {
            failures.push(`${path}: ${errorMessage(cause, 'json.vault.duplicate')}`)
          }
        }
        return last
      }, (last) => {
        if (!last) return
        const opened = vaultDocumentRef.current
        if (!detachedVaultDraft.current && (!opened || metricsRef.current.content === editorText(opened.content))) {
          activateVaultDocument(last)
        }
        setNotice({ key: 'notice.duplicated', values: { path: last.relativePath } })
        recordJsonVaultActivity('Duplicate JSON snippet')
      })
    } catch (cause) {
      failures.push(errorMessage(cause, 'json.vault.duplicate'))
    }
    if (failures.length) showToast({ tone: 'error', message: failures.join('\n') })
  }

  async function deleteVaultEntry(entry: VaultSelection | undefined): Promise<void> {
    const root = vault?.rootPath
    if (!root || !entry || !await dialog.confirm(t('confirm.remove', { path: entry.path }), {
      dangerous: true, confirmLabel: t('prompt.delete')
    })) return
    setVaultBusy(true)
    try {
      if (vaultSnapshotRef.current?.rootPath !== root) throw new Error(t('notice.vaultChangedBeforeSave'))
      const expectedFingerprint = entry.kind === 'file'
        ? (vaultDocument?.relativePath === entry.path ? vaultDocument : await vaultApi.read(entry.path, root)).fingerprint
        : null
      await vaultApi.deleteEntry(entry.path, expectedFingerprint, root)
      if (vaultSnapshotRef.current?.rootPath !== root) return
      const opened = vaultDocumentRef.current
      const removesOpenDocument = opened?.relativePath === entry.path
        || (entry.kind === 'folder' && opened?.relativePath.startsWith(`${entry.path}/`))
      if (removesOpenDocument) {
        vaultOpenRequest.current += 1
        clearVaultDocument()
        setVaultQuery('')
        replaceDocument('', { key: 'notice.recovered' }, 'disk')
      } else {
        setNotice({ key: 'notice.recovered' })
      }
      setVaultSelection(undefined)
      recordJsonVaultActivity('Delete JSON Vault entry')
      await refreshVault(false, Boolean(removesOpenDocument))
    } catch (cause) {
      showToast({ tone: 'error', message: errorMessage(cause, 'json.vault.delete') })
    } finally {
      setVaultBusy(false)
    }
  }

  async function disconnectVault(): Promise<void> {
    if (vaultDirty && !await dialog.confirm(t('confirm.disconnectDirty'), { dangerous: true })) return
    setVaultBusy(true)
    try {
      await vaultApi.disconnect()
      vaultOpenRequest.current += 1
      clearVaultDocument()
      if (!detachedVaultDraft.current) replaceDocument('', { key: 'notice.disconnected' }, 'disk')
      await refreshVault(false, true)
    } catch (cause) {
      setNotice({ raw: errorMessage(cause, 'json.vault.disconnect') })
    } finally {
      setVaultBusy(false)
    }
  }

  function reportGitError(cause: unknown, context: string): void {
    const text = errorMessage(cause, context)
    setGitNotice({ text, failed: true })
    setNotice({ raw: text })
  }

  function clearGitDiff(): void {
    setGitSelected('')
    setGitDiff({ files: [] })
    setGitDiffPath('')
  }

  async function refreshAfterGit(root: string, discardedPath?: string): Promise<VaultSnapshot> {
    const document = vaultDocumentRef.current
    const text = metricsRef.current.content
    const snapshot = await refreshVault(false)
    if (!document || root !== snapshot.rootPath || root !== vaultSnapshotRef.current?.rootPath
      || document.relativePath !== vaultDocumentRef.current?.relativePath) return snapshot

    const discarded = discardedPath === document.relativePath
    if (!discarded && text !== editorText(document.content)) return snapshot
    if (!snapshot.files.some((entry) => entry.relativePath === document.relativePath)) {
      if (vaultDocumentRef.current !== document || metricsRef.current.content !== text) return snapshot
      clearVaultDocument()
      replaceDocument('', { key: 'notice.ready' }, 'disk')
      return refreshVault(false, true)
    }
    if (discarded && metricsRef.current.content === text) {
      const current = await vaultApi.read(document.relativePath, root)
      if (root === vaultSnapshotRef.current?.rootPath && document.relativePath === vaultDocumentRef.current?.relativePath
        && metricsRef.current.content === text) activateVaultDocument(current)
    }
    return snapshot
  }

  async function runGit(operation: VaultGitOperation, extra: { message?: string; path?: string; strategy?: 'ours' | 'theirs' } = {}): Promise<void> {
    const root = vaultSnapshotRef.current?.rootPath
    if (!root || gitBusy) return
    setGitRunning(true)
    setGitNotice(undefined)
    try {
      if ((operation === 'pull' || operation === 'continueOperation') && vaultDirty && !await saveVaultDocument()) {
        setGitNotice({ text: t('git.saveBlocked'), failed: true })
        return
      }
      if (root !== vaultSnapshotRef.current?.rootPath) return
      const requestId = crypto.randomUUID()
      setGitRequestId(requestId)
      const result = await vaultApi.runGit({ requestId, rootDirectory: root, operation, editorDirty: false, ...extra })
      setGitRequestId('')
      if (root !== vaultSnapshotRef.current?.rootPath) return
      const workingTreeChanged = operation === 'pull' || (result.success && (
        operation === 'discard' || operation === 'abortMerge' || operation === 'resolveConflict' || operation === 'continueOperation'
      ))
      const snapshot = workingTreeChanged ? await refreshAfterGit(root, operation === 'discard' ? extra.path : undefined) : await refreshVault(false)
      if (snapshot.rootPath === root && vaultSnapshotRef.current?.rootPath === root) {
        const details = snapshot.git.repository ? await vaultApi.gitDetails() : { diff: '', commits: [] }
        if (vaultSnapshotRef.current?.rootPath !== root) return
        if (workingTreeChanged || (result.success && operation === 'commit')) clearGitDiff()
        setGitRemoteDraft(snapshot.git.remote || settings.vault.gitRemote)
        setGitDetails(details)
        const text = (result.success ? result.stdout.trim() : result.stderr.trim() || result.stdout.trim())
          || t(result.success ? 'notice.gitDone' : 'notice.gitFailed', { operation })
        setGitNotice({ text, failed: !result.success })
        setNotice({ raw: text })
      }
    } catch (cause) {
      if (root === vaultSnapshotRef.current?.rootPath) reportGitError(cause, `json.vault.git.${operation}`)
    } finally {
      setGitRequestId('')
      setGitRunning(false)
    }
  }

  async function cancelGit(): Promise<void> {
    if (!gitRequestId) return
    try { await vaultApi.cancelGit(gitRequestId) } catch (cause) { reportGitError(cause, 'json.vault.git.cancel') }
  }

  async function loadGitDetails(open = true): Promise<void> {
    if (!vault?.rootPath) return
    if (open) {
      setGitDetailsOpen(true)
      setGitTab('changes')
      clearGitDiff()
    }
    setGitDetailsBusy(true)
    setGitNotice(undefined)
    try {
      const snapshot = await refreshVault(false)
      setGitRemoteDraft(snapshot.git.remote || settings.vault.gitRemote)
      setGitDetails(snapshot.git.repository ? await vaultApi.gitDetails() : { diff: '', commits: [] })
    } catch (cause) {
      reportGitError(cause, 'json.vault.git.details')
    } finally { setGitDetailsBusy(false) }
  }

  async function showGitDiff(input: { path?: string; commit?: string }, selected: string): Promise<void> {
    setGitSelected(selected)
    setGitDiffPath(selected)
    setGitDiff({ files: [] })
    setGitDetailsBusy(true)
    setGitNotice(undefined)
    try {
      setGitDiff(await vaultApi.gitDiff(input))
    } catch (cause) {
      reportGitError(cause, 'json.vault.git.diff')
    } finally {
      setGitDetailsBusy(false)
    }
  }

  function selectGitTab(next: 'changes' | 'history'): void {
    setGitTab(next)
    clearGitDiff()
  }

  async function saveGitRemote(): Promise<void> {
    const root = vault?.rootPath
    if (!root || !vault.git.repository || gitBusy) return
    const value = gitRemoteDraft.trim()
    setGitDetailsBusy(true)
    setGitNotice(undefined)
    try {
      const git = await vaultApi.configureGitRemote(value, root)
      if (vaultSnapshotRef.current?.rootPath !== root) return
      setVault((current) => current?.rootPath === root ? { ...current, git } : current)
      setGitRemoteDraft(git.remote)
      await save((current) => ({ ...current, vault: { ...current.vault, gitRemote: value } }))
      const key = value ? 'notice.remoteSaved' : 'notice.remoteRemoved'
      setGitNotice({ text: t(key), failed: false })
      setNotice({ key })
    } catch (cause) {
      reportGitError(cause, 'json.vault.git.remote')
    } finally {
      setGitDetailsBusy(false)
    }
  }

  const selectedGitChange = vault?.git.changes.find((change) => change.path === gitSelected)
  const gitBusy = gitRunning || gitDetailsBusy
  const closeGit = () => { if (!gitRunning) setGitDetailsOpen(false) }

  return (
    <main className={emptyWorkspace ? 'json-workbench json-workbench--empty' : 'json-workbench'}>
      <h1 className="visually-hidden">JSON</h1>
      <JsonWorkspace inspectorVisible={inspectorVisible}>
        <aside className="json-vault">
          <h2 className="visually-hidden">{t('vault.workspace')}</h2>
          {vault?.rootPath ? (
            <>
              <code className="json-vault__root visually-hidden">{vault.rootPath}</code>
              <label className="json-vault__search" title={vault.rootPath}><Search /><input aria-label={t('vault.search')} value={vaultQuery} placeholder={t('vault.search')} onChange={(event) => setVaultQuery(event.target.value)} /></label>
              <div className="json-vault__list-controls">
                <label><input type="checkbox" checked={vaultIncludeContent} onChange={(event) => setVaultIncludeContent(event.target.checked)} />{t('vault.searchContent')}</label>
                <select aria-label={t('vault.sort')} value={vaultSort} onChange={(event) => setVaultSort(event.target.value as VaultListSort)}>
                  <option value="name">{t('vault.sortName')}</option>
                  <option value="modified">{t('vault.sortModified')}</option>
                </select>
                <details ref={moreMenuRef} className="json-toolbar-more json-vault-more">
                  <summary className="icon-button" aria-label={t('vault.more')} title={t('vault.more')}><MoreHorizontal /></summary>
                  <div onClickCapture={(event) => {
                    if (event.target instanceof Element && event.target.closest('button:enabled') && moreMenuRef.current) {
                      moreMenuRef.current.open = false
                    }
                  }}>
                    <button type="button" disabled={!selectedEntry || vaultBusy} onClick={() => selectedEntry && void renameVaultEntry(selectedEntry)}><Pencil />{t('vault.rename')}</button>
                    <button type="button" disabled={!selectedEntry || vaultBusy} onClick={() => selectedEntry && void chooseVaultDestination(selectedEntry)}><Move />{t('vault.contextMove')}</button>
                    <button type="button" disabled={!vaultFilePaths().length || vaultBusy} onClick={() => void duplicateVaultDocument()}><Copy />{t('vault.contextDuplicate')}</button>
                    <button type="button" disabled={!vaultFilePaths().length || vaultBusy} onClick={() => void exportSelectedVaultFile()}><Download />{t('vault.export')}</button>
                    <button type="button" disabled={vaultBusy} onClick={() => void chooseVault()}><FolderOpen />{t('action.switchVault')}</button>
                    <button type="button" disabled={vaultBusy} onClick={() => void disconnectVault()}><Unplug />{t('vault.disconnect')}</button>
                    <button type="button" disabled={vaultBusy} onClick={() => void refreshVault(false)}><RefreshCw />{t('vault.refresh')}</button>
                    <button type="button" disabled={vaultBusy} onClick={() => void openVaultFolder()}><FolderOpen />{t('vault.openFolder')}</button>
                  </div>
                </details>
              </div>
              <VaultTreeActions className="json-vault__actions"
                create={{ label: t('vault.new'), disabled: vaultBusy, onClick: () => void createVaultDocument() }}
                folder={{ label: t('vault.newFolder'), disabled: vaultBusy, onClick: () => void createVaultDirectory() }}
                save={{ label: t('vault.save'), active: vaultDirty, disabled: vaultBusy || !vaultDirty, onClick: () => void saveVaultDocument() }}
                remove={{ label: t('vault.recover'), disabled: !selectedEntry || vaultBusy, onClick: () => void deleteVaultEntry(selectedEntry) }}
                git={{ label: t('git.open'), badge: vault.git.changedFiles, disabled: vaultBusy || gitBusy, onClick: (event) => {
                  gitOpener.current = event.currentTarget
                  void loadGitDetails()
                } }}
                expanded={jsonExpandMode === 'expandAll'}
                toggle={{ label: t(jsonExpandMode === 'expandAll' ? 'vault.collapseAll' : 'vault.expandAll'), disabled: vaultBusy,
                  onClick: () => void save((current) => ({ ...current, vault: { ...current.vault, jsonTreeExpandMode: jsonExpandMode === 'expandAll' ? 'collapseAll' : 'expandAll' } })) }}
                locate={{ label: t('vault.locate'), disabled: !vaultLocatePath || vaultBusy, onClick: () => {
                  setVaultQuery('')
                  setVaultSelection({ path: vaultLocatePath, kind: 'file' })
                  vaultTree.locate(vaultLocatePath)
                } }}
              />
              <div
                ref={vaultTree.treeRef}
                className={vaultDropTarget === '' ? 'json-vault__files json-vault__files--drop' : 'json-vault__files'}
                role="tree"
                aria-multiselectable="true"
                aria-label={t('vault.workspace')}
                onDragOver={(event) => allowVaultDrop(event, '')}
                onDrop={(event) => dropVaultEntry(event, '')}
              >
                {visibleVaultRows.length ? visibleVaultRows.map((row) => row.kind === 'folder' ? (
                  <button
                    key={`folder:${row.path}`}
                    className={['json-vault__folder', selectedVaultPaths.includes(row.path) ? 'json-vault__folder--selected' : '', vaultSelection?.kind === 'folder' && vaultSelection.path === row.path ? 'json-vault__folder--active' : '', vaultDropTarget === row.path ? 'json-vault__folder--drop' : ''].filter(Boolean).join(' ')}
                    type="button"
                    role="treeitem"
                    aria-selected={selectedVaultPaths.includes(row.path)}
                    aria-expanded={expandedFolders.has(row.path)}
                    aria-level={row.depth + 1}
                    data-path={row.path}
                    title={row.path}
                    style={{ paddingLeft: `${row.depth * 14 + 9}px` }}
                    disabled={vaultBusy}
                    draggable={!vaultBusy && !multipleVaultSelection}
                    onDragStart={(event) => startVaultDrag(event, { path: row.path, kind: 'folder' })}
                    onDragEnd={endVaultDrag}
                    onDragOver={(event) => allowVaultDrop(event, row.path)}
                    onDrop={(event) => dropVaultEntry(event, row.path)}
                    onContextMenu={(event) => { event.preventDefault(); openVaultMenu({ path: row.path, kind: 'folder' }, event.clientX, event.clientY) }}
                    onClick={(event) => {
                      const entry = { path: row.path, kind: 'folder' as const }
                      if (!chooseVaultRow(entry, event)) return
                      vaultTree.toggle(row.path)
                    }}
                  >{(expandedFolders.has(row.path)) ? <ChevronDown /> : <ChevronRight />}<FolderOpen /><span>{row.name}</span></button>
                ) : (
                  <button
                    key={row.file.relativePath}
                    className={['json-vault__file', selectedVaultPaths.includes(row.file.relativePath) ? 'json-vault__file--selected' : '', vaultSelection?.kind === 'file' && vaultSelection.path === row.file.relativePath ? 'json-vault__file--active' : ''].filter(Boolean).join(' ')}
                    type="button"
                    role="treeitem"
                    aria-selected={selectedVaultPaths.includes(row.file.relativePath)}
                    aria-level={row.depth + 1}
                    data-path={row.file.relativePath}
                    title={`${row.file.relativePath} · ${formatBytes(row.file.sizeBytes)}`}
                    style={{ paddingLeft: `${row.depth * 14 + 24}px` }}
                    disabled={vaultBusy}
                    draggable={!vaultBusy && !multipleVaultSelection}
                    onDragStart={(event) => startVaultDrag(event, { path: row.file.relativePath, kind: 'file' })}
                    onDragEnd={endVaultDrag}
                    onContextMenu={(event) => { event.preventDefault(); openVaultMenu({ path: row.file.relativePath, kind: 'file' }, event.clientX, event.clientY) }}
                    onClick={(event) => {
                      const entry = { path: row.file.relativePath, kind: 'file' as const }
                      if (!chooseVaultRow(entry, event)) return
                      if (entry.path !== vaultLocatePath) void openVaultDocument(entry.path)
                    }}
                  >
                    <span>{row.name.replace(/\.json$/i, '')}{vaultDocument?.relativePath === row.file.relativePath && vaultDirty && <i className="json-vault__dirty" />}</span>
                  </button>
                )) : <p className="json-vault__empty">{t(vaultQuery.trim() ? 'vault.noMatches' : 'vault.empty')}</p>}
              </div>
              {multipleVaultSelection && <div className="json-vault__selection">{t('vault.selected', { count: selectedVaultPaths.length })}</div>}
            </>
          ) : (
            <div className="json-vault__empty json-vault__empty--setup">
              <FolderOpen /><p>{t('vault.setup')}</p>
              <button className="secondary-button" type="button" onClick={() => void chooseVault()}>{t('action.chooseDirectory')}</button>
            </div>
          )}
        </aside>
        <div className="json-editor-card editor-shell">
          {!emptyWorkspace && (
            <section className="json-toolbar editor-toolbar" aria-label={t('aria.operations')}>
              <button className="primary-execution-button" type="button" data-json-command="format"
                title={t('action.format')} aria-label={t('action.format')}
                onClick={formatDocument}>
                <Sparkles size={14} /><span>{t('action.format')}</span>
              </button>
              <button className="toolbar-button" type="button" title={t('action.minify')} aria-label={t('action.minify')}
                onClick={() => void runTransform({ kind: 'compress', input: metrics.content }, 'notice.minified')}>
                <Minimize2 size={14} /><span>{t('action.minify')}</span>
              </button>
              <FontSelect className="editor-font-select" ariaLabel={t('action.font')}
                value={settings.editor.jsonFontName} labels={{ 'ui-monospace': settingsText('settings.interfaceFontMono') }}
                onChange={(jsonFontName) => void save((current) => ({ ...current, editor: { ...current.editor, jsonFontName } }))} />
              <JsonIconAction label={wrap ? t('action.wrapOff') : t('action.wrapOn')} onClick={() => setWrap((value) => !value)}>
                <WrapText size={14} />
              </JsonIconAction>
              <JsonIconAction label={copied ? t('action.copied') : t('action.copy')} onClick={() => void copyContent()}><Copy size={14} /></JsonIconAction>
              <span className="json-toolbar__drag" data-tauri-drag-region />
              <span className="toolbar-divider" />
              <JsonIconAction label={t('action.find')} aria-pressed={findOpen}
                onClick={findOpen ? closeJsonFind : openJsonFind}>
                <Search size={14} />
              </JsonIconAction>
              <JsonIconAction label={t('action.import')} onClick={() => void importContent()}><FolderOpen size={14} /></JsonIconAction>
              <JsonIconAction label={t('action.export')} disabled={!metrics.content} onClick={() => void exportContent()}><Download size={14} /></JsonIconAction>
              {!vaultDocument && <JsonIconAction label={t('action.saveToVault')} disabled={vaultBusy} onClick={() => void saveVaultDocument()}><Save size={14} /></JsonIconAction>}
              <JsonIconAction label={t('action.history')} onClick={() => setHistoryOpen(true)}><History size={14} /></JsonIconAction>
              <JsonIconAction label={t('action.more')} ref={inspectorButton} aria-pressed={inspectorVisible}
                onClick={() => setInspectorOpen((value) => !value)}>
                <MoreHorizontal size={14} />
              </JsonIconAction>
              <JsonIconAction label={t('action.clear')} onClick={() => replaceDocument('', { key: 'notice.cleared' })}><Eraser size={14} /></JsonIconAction>
            </section>
          )}
          {emptyWorkspace && (
            <div className="json-empty-state">
              <FileJson size={36} aria-hidden="true" />
              <h2>{t('empty.title')}</h2>
              <p>{t('empty.description')}</p>
              <div className="json-empty-state__actions">
                <button className="tool-dialog-command tool-dialog-command--primary" type="button" disabled={vaultBusy} onClick={() => void createVaultDocument()}><FilePlus2 size={15} />{t('empty.new')}</button>
                <button className="tool-dialog-command" type="button" disabled={vaultBusy} onClick={() => void importContent(true)}><FolderOpen size={15} />{t('empty.import')}</button>
                <button className="tool-dialog-command" type="button" disabled={vaultBusy} onClick={() => void createVaultDocument({ name: 'example.json', content: exampleSnippet })}><Sparkles size={15} />{t('empty.example')}</button>
              </div>
            </div>
          )}
          {findOpen && !emptyWorkspace && (
            <div className="json-find" onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Escape') {
                event.preventDefault()
                closeJsonFind()
              } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault()
                findJsonAround(event.key === 'ArrowDown')
              }
            }}>
              <div className="json-find__row">
                <input ref={findInputRef} aria-label={t('find.placeholder')} autoFocus value={findQuery} placeholder={t('find.placeholder')}
                  onFocus={(event) => event.target.select()}
                  onChange={(event) => { findIndexRef.current = 0; setReplacedCount(0); setFindQuery(event.target.value) }}
                  onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); findJsonAround(!event.shiftKey) } }} />
                <button type="button" disabled={!findQuery} onClick={() => findJsonAround(true)}>{t('action.find')}</button>
                <div className="json-find__controls">
                  <JsonIconAction label={t('find.previous')} disabled={!findQuery} onClick={() => findJsonAround(false)}><ChevronUp size={14} /></JsonIconAction>
                  <JsonIconAction label={t('find.next')} disabled={!findQuery} onClick={() => findJsonAround(true)}><ChevronDown size={14} /></JsonIconAction>
                  <span>{t('find.found', { count: findMatches.length })}</span>
                  {(['matchCase', 'wholeWord', 'regex'] as const).map((key) => (
                    <label key={key}><input type="checkbox" checked={findOptions[key]} onChange={(event) => {
                      findIndexRef.current = 0
                      setReplacedCount(0)
                      setFindOptions({ ...findOptions, [key]: event.target.checked })
                    }} />{t(`find.${key}`)}</label>
                  ))}
                </div>
                <JsonIconAction label={t('find.close')} onClick={closeJsonFind}><X size={14} /></JsonIconAction>
              </div>
              <div className="json-find__row">
                <input aria-label={t('find.replacePlaceholder')} value={replaceText} placeholder={t('find.replacePlaceholder')}
                  onChange={(event) => setReplaceText(event.target.value)}
                  onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); replaceJson(false) } }} />
                <button type="button" disabled={!findQuery} onClick={() => replaceJson(false)}>{t('find.replace')}</button>
                <div className="json-find__controls">
                  <button type="button" disabled={!findQuery} onClick={() => replaceJson(true)}>{t('find.replaceAll')}</button>
                  <span>{t('find.replaced', { count: replacedCount })}</span>
                </div>
              </div>
            </div>
          )}
          <div ref={hostRef} className="json-editor" hidden={emptyWorkspace} onKeyDownCapture={(event) => {
            if (event.nativeEvent.isComposing || !(event.metaKey || event.ctrlKey)) return
            if ((event.shiftKey && event.code === 'KeyF') || (event.metaKey && event.altKey && event.code === 'KeyL')) {
              event.preventDefault()
              formatDocument()
            } else if (!event.altKey && !event.shiftKey && event.code === 'KeyS') {
              event.preventDefault()
              if (!vaultBusy && !event.repeat) void saveVaultDocument()
            }
          }} />
          {!emptyWorkspace && <footer className="json-statusbar">
            {detachedVaultDraft.current ? (
              <span role="status" title={t('notice.vaultChangedDraft')}>{t('notice.vaultChangedDraft')}</span>
            ) : (
              <span title={vaultDocument?.relativePath ?? ''}>{vaultDirty ? '• ' : ''}{vaultDocument?.relativePath ?? ''}</span>
            )}
            <span className={validation.kind === 'valid' ? 'json-statusbar__validation json-statusbar--valid' : validation.kind === 'error' ? 'json-statusbar__validation json-statusbar--error' : 'json-statusbar__validation'}>
              {validation.kind === 'valid' ? <CheckCircle2 size={12} /> : validation.kind === 'error' ? <XCircle size={12} /> : <FileJson size={12} />}
              <span>{validationText}</span>
            </span>
            {calculating && !inputConversion && <span className="json-task-status">
              <span role="status">{t('task.running')}</span>
              <button className="toolbar-button" type="button" onClick={cancelCalculation}>{t('task.cancel')}</button>
            </span>}
            {taskError && <span className="json-task-status" role="alert">{taskError}</span>}
          </footer>}
        </div>
        <aside className="json-inspector" onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.defaultPrevented) return
          event.preventDefault()
          closeInspector()
        }}>
          <section className="inspector-section">
            <header className="json-inspector-format-header">
              <h2>{t('format.title')}</h2>
              <button autoFocus type="button" aria-label={t('find.close')} title={t('find.close')} onClick={closeInspector}><X size={14} /></button>
            </header>
            <label className="option-row option-row--select">
              <span>{t('option.indent')}</span>
              <select value={indent} onChange={(event) => setIndent(Number(event.target.value) as 2 | 4)}>
                <option value={2}>2</option>
                <option value={4}>4</option>
              </select>
            </label>
            <label className="option-row"><input type="checkbox" checked={sortKeys} onChange={(event) => setSortKeys(event.target.checked)} />{t('option.sortKeys')}</label>
            <label className="option-row"><input type="checkbox" checked={ignoreCase} onChange={(event) => setIgnoreCase(event.target.checked)} />{t('option.ignoreCase')}</label>
            <label className="option-row"><input type="checkbox" checked={checkDuplicateKeys} onChange={(event) => setCheckDuplicateKeys(event.target.checked)} />{t('option.duplicateKeys')}</label>
            <button className="inspector-action inspector-action--primary" type="button" onClick={() => void runTransform(
              { kind: 'format', input: metrics.content, options: formatOptions },
              'notice.formatted',
              'format.apply'
            )}><Sparkles size={14} />{t('format.apply')}</button>
          </section>
          <section className="inspector-section">
            <h2>{t('inspector.convert')}</h2>
            <div className="inspector-action-grid">
              <button className="inspector-action" type="button" onClick={() => void showOutput({ kind: 'toXml', input: metrics.content }, 'history.toXml')}>{t('history.toXml')}</button>
              <button className="inspector-action" type="button" onClick={(event) => openInputConversion('xmlToJson', event.currentTarget)}>{t('history.toJson')}</button>
              <button className="inspector-action" type="button" onClick={(event) => openInputConversion('beanToJson', event.currentTarget)}>{t('history.beanToJson')}</button>
              <button className="inspector-action" type="button" onClick={() => void showOutput({ kind: 'toBean', input: metrics.content, className }, 'history.toBean')}>{t('history.toBean')}</button>
              <button className="inspector-action" type="button" onClick={() => void runTransform({ kind: 'swap', input: metrics.content }, 'notice.swapped')}>{t('history.swap')}</button>
              <button className="inspector-action" type="button" onClick={() => void runTransform({ kind: 'escape', input: metrics.content }, 'notice.escaped')}>{t('action.escape')}</button>
              <button className="inspector-action" type="button" onClick={() => void runTransform({ kind: 'unescape', input: metrics.content }, 'notice.unescaped')}>{t('action.unescape')}</button>
              <button className="inspector-action" type="button" onClick={() => void runTransform({ kind: 'escapeText', input: metrics.content }, 'notice.escapedText')}>{t('action.escapeText')}</button>
              <button className="inspector-action" type="button" onClick={() => void runTransform({ kind: 'unescapeText', input: metrics.content }, 'notice.unescapedText')}>{t('action.unescapeText')}</button>
            </div>
            <label className="class-name-field">
              <span>{t('bean.className')}</span>
              <input value={className} spellCheck={false} onChange={(event) => setClassName(event.target.value)} />
            </label>
          </section>
          <section className="inspector-section">
            <h2>JSON Path</h2>
            <input className="inspector-input" aria-label="JSONPath" placeholder={t('path.placeholder')}
              value={jsonPath} spellCheck={false} onChange={(event) => setJsonPath(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) void runJsonPath()
              }} />
            <div className="inspector-inline-actions">
              <button className="inspector-action inspector-action--primary" type="button" onClick={() => void runJsonPath()}>{t('action.query')}</button>
              <button className="inspector-action" type="button" onClick={(event) => {
                event.currentTarget.focus()
                void openPathPicker()
              }}><ListTree size={14} />{t('path.picker')}</button>
            </div>
          </section>
          <section className="inspector-section json-inspector-result">
            <h2>{t('inspector.result')}</h2>
            <p className={taskError || (inspectorShowsValidation && validation.kind === 'error') ? 'json-inspector-result--error' : undefined}>
              {inspectorShowsValidation ? validationText : noticeText}
            </p>
            {!!duplicates.length && <div className="json-duplicate-list" role="alert">{duplicates.map((path) => <code key={path}>{path}</code>)}</div>}
            <details>
              <summary>{t('inspector.title')}</summary>
              <dl className="json-analysis">
                <div><dt>{t('analysis.rootType')}</dt><dd>{analysis?.rootType ?? '—'}</dd></div>
                <div><dt>{t('analysis.nodes')}</dt><dd>{analysis?.nodes ?? '—'}</dd></div>
                <div><dt>{t('analysis.keys')}</dt><dd>{analysis?.keys ?? '—'}</dd></div>
                <div><dt>{t('analysis.maxDepth')}</dt><dd>{analysis?.maxDepth ?? '—'}</dd></div>
                <div><dt>{t('analysis.duplicates')}</dt><dd className={duplicates.length ? 'json-duplicate-count json-duplicate-count--error' : 'json-duplicate-count'}>{validation.kind === 'pending' ? '—' : duplicates.length}</dd></div>
                <div><dt>UTF-8</dt><dd>{analysis ? `${analysis.bytes} B` : '—'}</dd></div>
              </dl>
            </details>
          </section>
        </aside>
      </JsonWorkspace>

      {gitDetailsOpen && vault && <ToolDialog title={t('git.details')} closeLabel={t('git.close')} width={920} onClose={closeGit}
        returnFocusTo={gitOpener.current ?? undefined}
        footer={<button className="tool-dialog-command" type="button" disabled={gitRunning} onClick={closeGit}>{t('git.close')}</button>}>
        <section className="quick-note-git quick-note-git--modal json-vault-git-panel" aria-busy={gitBusy}>
        <header className="quick-note-git__status">
          <div>
            <GitBranch size={15} />
            <strong>{vault.git.repository ? t('git.branch', { branch: vault.git.branch || 'HEAD' }) : t('git.noRepo')}</strong>
            {vault.git.repository && <span>{t('git.sync', { ahead: String(vault.git.ahead), behind: String(vault.git.behind) })}</span>}
          </div>
          <div>
            <button type="button" disabled={gitBusy} onClick={() => void loadGitDetails(false)}><RefreshCw size={13} />{t('git.refresh')}</button>
            {!vault.git.repository && <button type="button" disabled={gitBusy || vault.git.available === false} onClick={() => void runGit('init')}><GitBranch size={13} />{t('git.init')}</button>}
            {vault.git.repository && <button type="button" disabled={gitBusy || !vault.git.remote} onClick={() => void runGit('fetch')}><CloudDownload size={13} />{t('git.fetch')}</button>}
            {vault.git.repository && <button type="button" disabled={gitBusy || vault.git.merging || !vault.git.remote} onClick={() => void runGit('pull')}>{t('git.pull')}</button>}
            {vault.git.repository && <button type="button" disabled={gitBusy || vault.git.merging || !vault.git.remote} onClick={() => void runGit('push')}><CloudUpload size={13} />{t('git.push')}</button>}
            {vault.git.repository && (vault.git.merging || vault.git.conflicts > 0) && <button type="button" disabled={gitBusy} onClick={() => { void dialog.confirm(t('git.confirmAbort'), { dangerous: true }).then((confirmed) => { if (confirmed) void runGit('abortMerge') }) }}>{t('git.abortMerge')}</button>}
            {vault.git.repository && vault.git.merging && vault.git.conflicts === 0 && <button type="button" disabled={gitBusy} onClick={() => void runGit('continueOperation')}>{t('git.continueOperation')}</button>}
            {gitRequestId && <button type="button" onClick={() => void cancelGit()}><LoaderCircle className="spin" size={13} />{t('git.cancelAction')}</button>}
          </div>
        </header>
        {gitNotice && <p className="quick-note-git__notice" role={gitNotice.failed ? 'alert' : 'status'}>{gitNotice.text}</p>}
        {vault.git.available === false ? <div className="quick-note-git__empty">{t('git.unavailable')}</div> : (
          <>
            <div className="quick-note-git__remote">
              <label htmlFor="json-git-remote">{t('git.remote')}</label>
              <input id="json-git-remote" value={gitRemoteDraft} disabled={gitBusy} placeholder={t('git.remotePlaceholder')} onChange={(event) => setGitRemoteDraft(event.target.value)} />
              <button type="button" disabled={gitBusy || !vault.git.repository || (!gitRemoteDraft.trim() && !vault.git.remote)} onClick={() => void saveGitRemote()}>{gitRemoteDraft.trim() ? t('git.saveRemote') : t('git.removeRemote')}</button>
            </div>
            <div className="quick-note-git__workspace">
              <div>
                <div className="quick-note-git__tabs" role="tablist">
                  <button className={gitTab === 'changes' ? 'utility-segment utility-segment--active' : 'utility-segment'} type="button" role="tab" aria-selected={gitTab === 'changes'} disabled={gitBusy} onClick={() => selectGitTab('changes')}>{t('git.changes')} {vault.git.changes.length}</button>
                  <button className={gitTab === 'history' ? 'utility-segment utility-segment--active' : 'utility-segment'} type="button" role="tab" aria-selected={gitTab === 'history'} disabled={gitBusy} onClick={() => selectGitTab('history')}>{t('git.history')}</button>
                </div>
                <div className="quick-note-git__list">
                  {gitTab === 'changes' ? (
                    vault.git.changes.length ? vault.git.changes.map((change) => (
                      <button className={gitSelected === change.path ? 'quick-note-git__item quick-note-git__item--selected' : 'quick-note-git__item'} type="button" key={`${change.status}-${change.path}`} disabled={gitBusy} onClick={() => void showGitDiff({ path: change.path }, change.path)}>
                        <code>{change.status}</code><span>{change.path}</span>{change.conflict && <em>{t('git.conflict')}</em>}
                      </button>
                    )) : <div className="quick-note-git__empty">{t('git.emptyChanges')}</div>
                  ) : (
                    gitDetails.commits.length ? gitDetails.commits.map((commit) => (
                      <button className={gitSelected === commit.hash ? 'quick-note-git__item quick-note-git__item--selected' : 'quick-note-git__item'} type="button" key={commit.hash} disabled={gitBusy} onClick={() => void showGitDiff({ commit: commit.hash }, commit.hash)}>
                        <code>{commit.hash.slice(0, 7)}</code><span><strong>{commit.subject}</strong><small>{commit.author} · {new Date(commit.timestamp * 1000).toLocaleString(locale)}</small></span>
                      </button>
                    )) : <div className="quick-note-git__empty">{t('git.emptyHistory')}</div>
                  )}
                </div>
                {vault.git.repository && gitTab === 'changes' && selectedGitChange && (
                  <div className="quick-note-git__change-actions">
                    <button type="button" disabled={gitBusy} onClick={() => {
                      const path = selectedGitChange.path
                      const discardsDraft = vaultDirty && vaultDocument?.relativePath === path
                      void dialog.confirm(t(discardsDraft ? 'git.confirmDiscardDraft' : 'git.confirmDiscard', { path }), { dangerous: true })
                        .then((confirmed) => { if (confirmed) void runGit('discard', { path }) })
                    }}><Undo2 size={13} />{t('git.discard')}</button>
                    {selectedGitChange.conflict && <>
                      <button type="button" disabled={gitBusy} onClick={() => void runGit('resolveConflict', { path: selectedGitChange.path, strategy: 'ours' })}>{t('git.useOurs')}</button>
                      <button type="button" disabled={gitBusy} onClick={() => void runGit('resolveConflict', { path: selectedGitChange.path, strategy: 'theirs' })}>{t('git.useTheirs')}</button>
                    </>}
                  </div>
                )}
                {vault.git.repository && gitTab === 'changes' && (
                  <div className="quick-note-git__commit">
                    <input aria-label={t('git.commitMessage')} value={gitCommitMessage} disabled={gitBusy} onChange={(event) => setGitCommitMessage(event.target.value)} />
                    <button type="button" disabled={gitBusy || vault.git.merging || vault.git.conflicts > 0 || vault.git.changes.length === 0 || !gitCommitMessage.trim()} onClick={() => void runGit('commit', { message: gitCommitMessage })}><GitCommitHorizontal size={13} />{t('git.commit')}</button>
                  </div>
                )}
              </div>
              <GitDiffView
                files={gitDiff.files}
                selectedPath={gitDiffPath}
                onSelectPath={setGitDiffPath}
                labels={{
                  title: gitDetailsBusy ? t('git.loading') : t('git.diff'),
                  before: t('git.diffBefore'),
                  after: t('git.diffAfter'),
                  empty: t('git.noDiff'),
                  binary: t('git.diffBinary'),
                  tooLarge: t('git.diffTooLarge'),
                  file: t('git.diffFile')
                }}
              />
            </div>
          </>
        )}
        </section>
      </ToolDialog>}

      {vaultMenu && createPortal(
        <div className="quick-note-tree-menu json-vault-menu" role="menu" style={{ left: vaultMenu.left, top: vaultMenu.top }} onPointerDown={(event) => event.stopPropagation()}>
          <button type="button" role="menuitem" disabled={!vaultFilePaths(vaultMenu.paths).length || vaultBusy} onClick={() => { const paths = vaultFilePaths(vaultMenu.paths); setVaultMenu(null); void duplicateVaultDocument(paths) }}>{t('vault.contextDuplicate')}</button>
          <button type="button" role="menuitem" disabled={!vaultFilePaths(vaultMenu.paths).length || vaultBusy} onClick={() => { const paths = vaultFilePaths(vaultMenu.paths); setVaultMenu(null); void exportSelectedVaultFile(paths) }}>{t('vault.export')}</button>
          <button type="button" role="menuitem" disabled={vaultMenu.paths.length > 1 || vaultBusy} onClick={() => { const entry = vaultMenu.entry; setVaultMenu(null); void renameVaultEntry(entry) }}>{t('vault.rename')}</button>
          <button type="button" role="menuitem" disabled={vaultMenu.paths.length > 1 || vaultBusy} onClick={() => { const entry = vaultMenu.entry; setVaultMenu(null); void chooseVaultDestination(entry) }}>{t('vault.contextMove')}</button>
          <button type="button" role="menuitem" disabled={vaultMenu.paths.length > 1 || vaultBusy} onClick={() => { const entry = vaultMenu.entry; setVaultMenu(null); void deleteVaultEntry(entry) }}>{t('vault.contextDelete')}</button>
          <button type="button" role="menuitem" disabled={vaultMenu.paths.length > 1 || vaultBusy} onClick={() => { const entry = vaultMenu.entry; setVaultMenu(null); void revealVaultEntry(entry) }}>{t('vault.reveal')}</button>
        </div>,
        document.body
      )}

      {reportError && (
        <p className="tool-surface-report-error">{t('report.error', { error: reportError })}</p>
      )}
      {pathEntries && <JsonPathPicker entries={pathEntries} selectedPath={jsonPath} onClose={() => setPathEntries(undefined)} onChoose={(path) => {
        setJsonPath(path)
        setNotice({ key: 'notice.pathApplied' })
        setPathEntries(undefined)
      }} />}
      {outputDialog && (
        <ToolDialog width={640} title={outputDialog.title} closeLabel={t('find.close')} onClose={() => setOutputDialog(null)} footer={
          <>
            <button className="tool-dialog-command" type="button" data-dialog-initial-focus onClick={() => {
              void copyContent(outputDialog.value)
            }}><Copy size={14} />{t('action.copy')}</button>
            <button className="tool-dialog-command tool-dialog-command--primary" type="button"
              onClick={() => { replaceDocument(outputDialog.value, { raw: outputDialog.title }); setOutputDialog(null) }}>
              {t('dialog.useOutput')}
            </button>
          </>
        }>
          <label className="json-dialog-editor">
            <span>{t('dialog.output')}</span>
            <textarea readOnly spellCheck={false} value={outputDialog.value} />
          </label>
        </ToolDialog>
      )}
      {inputConversion && (
        <ToolDialog width={640} title={t(inputConversion === 'xmlToJson' ? 'history.toJson' : 'history.beanToJson')}
          closeLabel={t('find.close')} onClose={closeInputConversion} footer={
            <>
              <button className="tool-dialog-command" type="button" onClick={closeInputConversion}>{t('dialog.cancel')}</button>
              <button className="tool-dialog-command tool-dialog-command--primary" type="button"
                disabled={!conversionInput.trim() || calculating} onClick={() => void runInputConversion()}>
                {t(calculating ? 'task.running' : 'dialog.run')}
              </button>
            </>
          }>
          <label className="json-dialog-editor">
            <span>{t('dialog.input')}</span>
            <textarea data-dialog-initial-focus spellCheck={false} value={conversionInput} onChange={(event) => {
              setConversionError('')
              setConversionInput(event.currentTarget.value)
            }} />
          </label>
          {conversionError && <p className="json-dialog-error" role="alert">{conversionError}</p>}
        </ToolDialog>
      )}
      {historyOpen && <FuncHistoryDialog funcType="json" onClose={() => setHistoryOpen(false)} onApply={(record) => {
        replaceDocument(record.outputText || record.inputText, { key: 'notice.ready' })
        setHistoryOpen(false)
      }} />}
    </main>
  )
}

function editorText(content: string): string {
  return content.replace(/\r\n?/g, '\n')
}

function parentDirectory(path: string): string {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')))
}

function selectedDirectory(selection: VaultSelection | undefined): string {
  return selection?.kind === 'folder' ? selection.path : parentDirectory(selection?.path ?? '')
}

function unusedSnippetPath(name: string, selection: VaultSelection | undefined, vault: VaultSnapshot): string {
  const parent = selectedDirectory(selection)
  const stem = name.trim().replace(/\.json$/i, '').replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '').slice(0, 160) || 'snippet'
  const taken = new Set([...vault.files.map((file) => file.relativePath), ...vault.directories].map((path) => path.toLowerCase()))
  const prefix = parent ? `${parent}/${stem}` : stem
  let path = `${prefix}.json`
  for (let suffix = 2; taken.has(path.toLowerCase()); suffix += 1) path = `${prefix}_${suffix}.json`
  return path
}

function vaultRowPath(row: VaultListRow): string {
  return row.kind === 'folder' ? row.path : row.file.relativePath
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

function localizeNotice(notice: JsonNotice, t: (key: JsonMessageKey, values?: MessageValues) => string): string {
  return 'raw' in notice ? notice.raw : t(notice.key, notice.values)
}

function jsonErrorText(cause: unknown, t: (key: JsonMessageKey, values?: MessageValues) => string): string {
  if (cause instanceof JsonToolError) return t(`error.${cause.code}`, cause.values)
  if (cause instanceof JsonTaskError) return t(`error.${cause.key}`)
  return cause instanceof Error ? cause.message : t('error.parse')
}

function isJsonAbort(cause: unknown): boolean {
  return cause instanceof Error && cause.name === 'AbortError'
}
