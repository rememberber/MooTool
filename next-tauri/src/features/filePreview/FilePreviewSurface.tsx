import { ChevronLeft, ChevronRight, Copy, Files, FolderOpen, Minus, Plus, Search, Trash2, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useEffectEvent, useMemo, useRef, useState, type DragEvent, type RefObject } from 'react'
import { EditorView } from '@codemirror/view'
import { useLocalizedMessages, type LocalizedMessageKey } from '../../app/localizedMessages'
import { useToolSessionReport } from '../toolWebview/useToolSessionReport'
import { clipboardApi } from '../../platform/api/clipboardApi'
import { CodeEditor } from '../../shared/CodeEditor'
import { useToast } from '../../shared/ToastProvider'
import type { CodeEditorViewState } from '../../shared/codeEditorViewState'
import { defaultFindReplaceOptions, type FindReplaceOptions } from '../../shared/findReplace'
import {
  classifyPreview,
  decodePreviewText,
  formatPreviewSize,
  jsonPreview,
  PreviewError,
  previewBatchLimit,
  previewLimits,
  readPreviewBytes,
  scanPreviewMatches,
  type PreviewKind,
  type PreviewViewState,
  type TextEncoding
} from './filePreview'
import { filePreviewMessages } from './filePreviewMessages'
import { previewLanguageExtensions } from './previewLanguage'
import './filePreview.css'

const PdfPreview = lazy(() => import('./PdfPreview').then((module) => ({ default: module.PdfPreview })))

type PreviewMessageKey = LocalizedMessageKey<typeof filePreviewMessages>
type PreviewStateProps = { file: File; initialState?: PreviewViewState; onStateChange: (patch: Partial<PreviewViewState>) => void }

export function FilePreviewSurface() {
  const { t } = useLocalizedMessages(filePreviewMessages)
  const [files, setFiles] = useState<File[]>([])
  const [index, setIndex] = useState(0)
  const [notice, setNotice] = useState<PreviewMessageKey | ''>('')
  const [dragging, setDragging] = useState(false)
  const [batch, setBatch] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLElement>(null)
  const views = useRef({ batch: 0, states: new Map<number, PreviewViewState>() })
  const file = files[index]
  const kind = file ? classifyPreview(file.name, file.type) : null
  useToolSessionReport('file-preview', JSON.stringify({ batch, count: files.length, index, kind }), t('title'))

  function select(next: File[]): void {
    if (next.length > previewBatchLimit) {
      setNotice('batchLimit')
      return
    }
    if (!next.length) return
    views.current = { batch: views.current.batch + 1, states: new Map() }
    setFiles(next)
    setIndex(0)
    setNotice('')
    setBatch(views.current.batch)
    root.current?.focus()
  }

  function clearFiles(): void {
    views.current = { batch: views.current.batch + 1, states: new Map() }
    setBatch(views.current.batch)
    setFiles([])
    setIndex(0)
    setNotice('')
  }

  function drop(event: DragEvent): void {
    event.preventDefault()
    setDragging(false)
    if (event.dataTransfer.files.length === 0) return
    event.stopPropagation()
    select(Array.from(event.dataTransfer.files))
  }

  return (
    <main
      ref={root}
      className={`utility-workbench file-preview-workbench${dragging ? ' file-preview-workbench--dragging' : ''}`}
      tabIndex={-1}
      onDragOverCapture={(event) => {
        event.preventDefault()
        if (!event.dataTransfer.types.includes('Files')) return
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'copy'
        setDragging(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false)
      }}
      onDropCapture={drop}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        if (event.target instanceof Element && event.target.closest('input, select, textarea, .cm-editor, [contenteditable="true"]')) return
        if (event.key === 'ArrowLeft' && index > 0) { event.preventDefault(); setIndex(index - 1) }
        if (event.key === 'ArrowRight' && index < files.length - 1) { event.preventDefault(); setIndex(index + 1) }
      }}
    >
      <h1 className="visually-hidden">{t('title')}</h1>
      <div className="file-preview-toolbar">
        <button className="toolbar-button" type="button" onClick={() => input.current?.click()}><FolderOpen size={15} />{t('action.choose')}</button>
        <span className="file-preview-toolbar__drag" data-tauri-drag-region />
        <span className="file-preview-count">{files.length ? `${index + 1} / ${files.length}` : ''}</span>
        <button className="toolbar-button file-preview-icon" type="button" aria-label={t('action.previous')} disabled={index === 0 || !file} onClick={() => setIndex(index - 1)}><ChevronLeft size={16} /></button>
        <button className="toolbar-button file-preview-icon" type="button" aria-label={t('action.next')} disabled={index >= files.length - 1} onClick={() => setIndex(index + 1)}><ChevronRight size={16} /></button>
        <button className="toolbar-button file-preview-icon" type="button" aria-label={t('action.clear')} disabled={!files.length} onClick={clearFiles}><Trash2 size={15} /></button>
      </div>
      <input
        ref={input}
        className="visually-hidden"
        type="file"
        multiple
        tabIndex={-1}
        aria-label={t('action.choose')}
        onChange={(event) => {
          select(Array.from(event.target.files ?? []))
          event.target.value = ''
        }}
      />
      {notice && <p className="file-preview-notice" role="alert">{t(notice)}</p>}
      {file && kind ? (
        <section className="file-preview-workspace">
          <nav className="file-preview-list" aria-label={t('batch')}>
            {files.map((item, position) => (
              <button className={position === index ? 'file-preview-item file-preview-item--active' : 'file-preview-item'}
                type="button" key={position} aria-current={position === index ? 'true' : undefined}
                title={item.name} onClick={() => setIndex(position)}>
                <span>{item.name}</span>
                <small>{t(`kind.${classifyPreview(item.name, item.type)}`)} · {formatPreviewSize(item.size)}</small>
              </button>
            ))}
          </nav>
          <div className="file-preview-detail">
            <header className="file-preview-metadata">
              <strong title={file.name}>{file.name}</strong>
              <span>{formatPreviewSize(file.size)} · {file.lastModified ? new Date(file.lastModified).toLocaleString() : '—'}</span>
            </header>
            {kind === 'unsupported' ? <p className="file-preview-empty" role="status">{t('unsupported')}</p>
              : file.size > previewLimits[kind] ? <p className="file-preview-empty" role="status">{t('tooLarge', { limit: formatPreviewSize(previewLimits[kind]) })}</p>
              : <PreviewPane
                key={`${batch}:${index}`}
                workbench={root}
                file={file}
                kind={kind}
                initialState={views.current.states.get(index)}
                onStateChange={(patch) => {
                  if (views.current.batch !== batch) return
                  views.current.states.set(index, { ...views.current.states.get(index), ...patch })
                }}
              />}
          </div>
        </section>
      ) : (
        <button className="file-preview-empty file-preview-drop" type="button" onClick={() => input.current?.click()}>
          <Files size={38} />
          <strong>{t('empty')}</strong>
          <span>{t('hint')}</span>
        </button>
      )}
      <footer className="file-preview-footer">{t('footer')}</footer>
      {dragging && <div className="file-preview-drop-overlay" aria-hidden="true"><Files size={30} />{t('drop')}</div>}
    </main>
  )
}

function PreviewPane({ kind, workbench, ...props }: PreviewStateProps & {
  kind: Exclude<PreviewKind, 'unsupported'>
  workbench: RefObject<HTMLElement | null>
}) {
  const { t } = useLocalizedMessages(filePreviewMessages)
  if (kind === 'pdf') {
    return (
      <Suspense fallback={<p className="file-preview-empty" role="status">{t('loading')}</p>}>
        <PdfPreview file={props.file} initialPage={props.initialState?.pdfPage ?? 1} initialZoom={props.initialState?.pdfZoom ?? 1} onViewChange={props.onStateChange} />
      </Suspense>
    )
  }
  if (kind === 'image') return <ImagePreview {...props} />
  return <TextPreview {...props} kind={kind} workbench={workbench} />
}

function ImagePreview({ file, initialState, onStateChange }: PreviewStateProps) {
  const { t } = useLocalizedMessages(filePreviewMessages)
  const [imageUrl, setImageUrl] = useState('')
  const [zoom, setZoom] = useState<number | null>(initialState?.imageZoom ?? null)
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null)
  const [imageError, setImageError] = useState(false)

  useEffect(() => {
    const url = URL.createObjectURL(file)
    setImageUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  function changeZoom(next: number | null): void {
    setZoom(next)
    onStateChange({ imageZoom: next })
  }

  return (
    <section className="file-preview-content">
      <div className="file-preview-options">
        <button className="toolbar-button" type="button" aria-pressed={zoom === null} onClick={() => changeZoom(null)}>{t('image.fit')}</button>
        <button className="toolbar-button" type="button" aria-pressed={zoom === 1} onClick={() => changeZoom(1)}>{t('image.actual')}</button>
        <button className="toolbar-button file-preview-icon" type="button" aria-label={t('image.zoomOut')} onClick={() => changeZoom(Math.max(0.1, (zoom ?? 1) / 1.25))}><Minus /></button>
        <button className="toolbar-button file-preview-icon" type="button" aria-label={t('image.zoomIn')} onClick={() => changeZoom(Math.min(4, (zoom ?? 1) * 1.25))}><Plus /></button>
        <span>{zoom !== null ? `${Math.round(zoom * 100)}%` : ''} {dimensions ? `${dimensions.width} × ${dimensions.height}` : ''}</span>
      </div>
      {imageError ? <p className="file-preview-empty" role="status">{t('error.image')}</p> : (
        <div className={zoom === null ? 'file-preview-image-stage file-preview-image--fit' : 'file-preview-image-stage'}>
          {imageUrl && (
            <img
              alt={file.name}
              src={imageUrl}
              style={zoom !== null && dimensions ? { width: dimensions.width * zoom, height: dimensions.height * zoom } : undefined}
              onLoad={(event) => setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
              onError={() => setImageError(true)}
            />
          )}
        </div>
      )}
    </section>
  )
}

const encodings = ['auto', 'utf-8', 'utf-16le', 'utf-16be', 'gb18030'] as const
const focusablePreview = EditorView.contentAttributes.of({ tabindex: '0' })

function TextPreview({ file, kind, initialState, onStateChange, workbench }: PreviewStateProps & {
  kind: 'json' | 'text'
  workbench: RefObject<HTMLElement | null>
}) {
  const { t } = useLocalizedMessages(filePreviewMessages)
  const showToast = useToast()
  const [source, setSource] = useState<{ bytes: Uint8Array } | { error: 'unreadable' }>()
  const [encoding, setEncoding] = useState<TextEncoding>(initialState?.encoding ?? 'auto')
  const [formatted, setFormatted] = useState(initialState?.formatted ?? true)
  const [wrap, setWrap] = useState(initialState?.wrap ?? true)
  const [findQuery, setFindQuery] = useState(initialState?.findQuery ?? '')
  const [findOpen, setFindOpen] = useState(initialState?.findOpen ?? false)
  const [findOptions, setFindOptions] = useState<FindReplaceOptions>(() => ({ ...defaultFindReplaceOptions, ...initialState?.findOptions, regex: false }))
  const [findNotice, setFindNotice] = useState<PreviewMessageKey | ''>('')
  const findInput = useRef<HTMLInputElement>(null)
  const editor = useRef<EditorView | null>(null)
  const editorView = useRef<CodeEditorViewState | undefined>(initialState?.editor)
  const editorExtensions = useMemo(() => [...previewLanguageExtensions(file.name), focusablePreview], [file.name])

  useEffect(() => {
    let active = true
    void readPreviewBytes(file, kind).then((bytes) => {
      if (active) setSource({ bytes })
    }, () => {
      if (active) setSource({ error: 'unreadable' })
    })
    return () => { active = false }
  }, [file, kind])

  const decoded = useMemo(() => {
    if (!source || 'error' in source) return source
    try {
      const decoded = decodePreviewText(source.bytes, encoding)
      return { ...decoded, json: kind === 'json' ? jsonPreview(decoded.text, file.name) : undefined }
    } catch (cause) {
      const error = cause instanceof PreviewError && cause.code !== 'tooLarge' ? cause.code : 'unreadable'
      return { error }
    }
  }, [encoding, file.name, kind, source])
  const preview = decoded && 'text' in decoded ? decoded : undefined
  const error = decoded && 'error' in decoded ? decoded.error : undefined
  const text = formatted && preview?.json ? preview.json.formatted : preview?.text ?? ''
  const matchCount = useMemo(() => findOpen ? scanPreviewMatches(text, findQuery, findOptions).count : 0, [findOpen, findOptions, findQuery, text])

  function openFind(): void {
    setFindOpen(true)
    setFindNotice('')
    onStateChange({ findOpen: true })
    findInput.current?.focus()
  }

  function closeFind(): void {
    setFindOpen(false)
    setFindNotice('')
    onStateChange({ findOpen: false })
    if (editor.current?.dom.isConnected) editor.current.focus()
    else workbench.current?.focus()
  }

  const handleFindShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey) return
    const command = event.metaKey || event.ctrlKey
    if (command && event.key.toLowerCase() === 'f' && preview) {
      event.preventDefault()
      event.stopPropagation()
      openFind()
    } else if (!command && event.key === 'Escape' && !event.repeat && findOpen) {
      event.preventDefault()
      event.stopPropagation()
      closeFind()
    }
  })

  useEffect(() => {
    const root = workbench.current
    if (!root) return
    const onKeyDown = (event: KeyboardEvent) => handleFindShortcut(event)
    root.addEventListener('keydown', onKeyDown, true)
    return () => root.removeEventListener('keydown', onKeyDown, true)
  }, [workbench])

  function jump(forward: boolean): void {
    const view = editor.current
    if (!preview || !findQuery || !view) return
    const selection = view.state.selection.main
    const found = scanPreviewMatches(text, findQuery, findOptions, forward ? selection.to : selection.from, forward)
    if (!found.match) {
      setFindNotice('find.noMatches')
      return
    }
    setFindNotice(found.wrapped ? (forward ? 'find.wrappedStart' : 'find.wrappedEnd') : '')
    view.dispatch({ selection: { anchor: found.match.start, head: found.match.end }, scrollIntoView: true })
    view.focus()
  }

  async function copyText(): Promise<void> {
    try {
      await clipboardApi.writeText(text)
      showToast({ tone: 'success', message: t('notice.copied') })
    } catch {
      showToast({ tone: 'error', message: t('notice.copyFailed') })
    }
  }

  return (
    <section className="file-preview-content file-preview-text">
      <div className="file-preview-options">
        <label>{t('encoding')}
          <select aria-label={t('encoding')} value={encoding} onChange={(event) => { const next = event.target.value as TextEncoding; setEncoding(next); onStateChange({ encoding: next }) }}>
            {encodings.map((value) => <option key={value} value={value}>{value === 'auto' ? t('encoding.auto') : value.toUpperCase()}</option>)}
          </select>
        </label>
        <label><input type="checkbox" checked={wrap} onChange={(event) => { setWrap(event.target.checked); onStateChange({ wrap: event.target.checked }) }} />{t('wrap')}</label>
        {kind === 'json' && <label><input type="checkbox" checked={formatted} onChange={(event) => { setFormatted(event.target.checked); onStateChange({ formatted: event.target.checked }) }} />{t('formatJson')}</label>}
        <button className="toolbar-button file-preview-icon" type="button" aria-label={t('action.find')} title={t('find.shortcut')} disabled={!preview} onClick={openFind}><Search size={14} /></button>
        <button className="toolbar-button file-preview-icon" type="button" aria-label={t('action.copy')} disabled={!preview} onClick={() => void copyText()}><Copy size={14} /></button>
      </div>
      {findOpen && (
        <div className="file-preview-find">
          <input ref={findInput} aria-label={t('action.find')} autoFocus value={findQuery} placeholder={t('action.find')} onChange={(event) => { const findQuery = event.target.value.slice(0, 256); setFindNotice(''); setFindQuery(findQuery); onStateChange({ findQuery }) }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); jump(!event.shiftKey) } }} />
          <button type="button" disabled={!preview || !findQuery} onClick={() => jump(false)}>{t('find.previous')}</button>
          <button type="button" disabled={!preview || !findQuery} onClick={() => jump(true)}>{t('find.next')}</button>
          <span>{findQuery ? t('find.count', { count: matchCount }) : ''}</span>
          <label><input type="checkbox" checked={findOptions.matchCase} onChange={(event) => { const next = { ...findOptions, matchCase: event.target.checked, regex: false }; setFindOptions(next); onStateChange({ findOptions: next }) }} />{t('find.matchCase')}</label>
          <label><input type="checkbox" checked={findOptions.wholeWord} onChange={(event) => { const next = { ...findOptions, wholeWord: event.target.checked, regex: false }; setFindOptions(next); onStateChange({ findOptions: next }) }} />{t('find.wholeWord')}</label>
          {findNotice && <span role="status">{t(findNotice)}</span>}
          <button type="button" aria-label={t('find.close')} onClick={closeFind}><X /></button>
        </div>
      )}
      {error ? <p className="file-preview-empty" role="alert">{t(`error.${error}`)}</p> : preview ? (
        <>
          <div className="file-preview-text-status" role="status">
            {preview.encoding.toUpperCase()} · {preview.json?.valid === false ? t('invalidJson') : t('status.readOnly')}
          </div>
          <CodeEditor
            className="conversion-code-editor"
            ariaLabel={t('text')}
            value={text}
            readOnly
            lineWrapping={wrap}
            searchQuery={findOpen ? findQuery : ''}
            searchOptions={findOptions}
            initialViewState={editorView.current}
            onViewStateChange={(state) => { editorView.current = state; onStateChange({ editor: state }) }}
            extensions={editorExtensions}
            onReady={(view) => { editor.current = view }}
          />
        </>
      ) : <p className="file-preview-empty" role="status">{t('loading')}</p>}
    </section>
  )
}
