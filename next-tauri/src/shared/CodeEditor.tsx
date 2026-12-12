import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, foldGutter } from '@codemirror/language'
import { EditorState, type Extension, Compartment } from '@codemirror/state'
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder as editorPlaceholder
} from '@codemirror/view'
import { useEffect, useRef } from 'react'
import { clampCodeEditorSelection, readCodeEditorViewState, type CodeEditorViewState } from './codeEditorViewState'
import { electronCodeHighlighting } from './codeHighlight'
import { codeEditorSearchHighlight } from './codeEditorSearchHighlight'
import { defaultFindReplaceOptions, type FindReplaceOptions } from './findReplace'

interface CodeEditorProps {
  ariaLabel: string
  placeholder?: string
  value: string
  onChange?(value: string): void
  onReady?(view: EditorView): void
  extensions?: Extension[]
  language?: Extension
  className?: string
  readOnly?: boolean
  lineWrapping?: boolean
  searchQuery?: string
  searchOptions?: FindReplaceOptions
  initialViewState?: CodeEditorViewState
  onViewStateChange?(state: CodeEditorViewState): void
}

export function CodeEditor({
  ariaLabel,
  placeholder,
  value,
  onChange,
  onReady,
  extensions = [],
  language,
  className = '',
  readOnly = false,
  lineWrapping = true,
  searchQuery,
  searchOptions,
  initialViewState,
  onViewStateChange
}: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | undefined>(undefined)
  const wrappingCompartment = useRef(new Compartment())
  const searchCompartment = useRef(new Compartment())
  const placeholderCompartment = useRef(new Compartment())
  const languageCompartment = useRef(new Compartment())
  const onChangeRef = useRef(onChange)
  const onReadyRef = useRef(onReady)
  const onViewStateChangeRef = useRef(onViewStateChange)
  const initialViewStateRef = useRef(initialViewState)
  onChangeRef.current = onChange
  onReadyRef.current = onReady
  onViewStateChangeRef.current = onViewStateChange
  initialViewStateRef.current = initialViewState

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: value,
        selection: clampCodeEditorSelection(initialViewStateRef.current, value.length),
        extensions: [
          history(),
          lineNumbers(),
          drawSelection(),
          highlightActiveLine(),
          highlightActiveLineGutter(),
          bracketMatching(),
          foldGutter(),
          electronCodeHighlighting(),
          keymap.of([
            ...defaultKeymap,
            ...historyKeymap,
            indentWithTab
          ]),
          wrappingCompartment.current.of(lineWrapping ? EditorView.lineWrapping : []),
          searchCompartment.current.of([]),
          placeholderCompartment.current.of([]),
          languageCompartment.current.of([]),
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
          EditorView.contentAttributes.of({
            ...(readOnly ? { tabindex: '0' } : {}),
            'aria-label': ariaLabel,
            spellcheck: 'false',
            autocapitalize: 'off',
            autocomplete: 'off'
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current?.(update.state.doc.toString())
            if (update.docChanged || update.selectionSet) onViewStateChangeRef.current?.(readCodeEditorViewState(update.view))
          }),
          ...extensions
        ]
      })
    })
    viewRef.current = view
    const saved = initialViewStateRef.current
    const restoreFrame = window.requestAnimationFrame(() => {
      if (!saved) return
      view.scrollDOM.scrollTop = saved.scrollTop
      view.scrollDOM.scrollLeft = saved.scrollLeft
    })
    const handleScroll = () => onViewStateChangeRef.current?.(readCodeEditorViewState(view))
    view.scrollDOM.addEventListener('scroll', handleScroll, { passive: true })
    onReadyRef.current?.(view)
    return () => {
      window.cancelAnimationFrame(restoreFrame)
      view.scrollDOM.removeEventListener('scroll', handleScroll)
      viewRef.current = undefined
      view.destroy()
    }
    // Callers configure extra extensions for the lifetime of the editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ariaLabel, readOnly])

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: wrappingCompartment.current.reconfigure(lineWrapping ? EditorView.lineWrapping : [])
    })
  }, [lineWrapping])

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: placeholderCompartment.current.reconfigure(placeholder ? editorPlaceholder(placeholder) : [])
    })
  }, [ariaLabel, placeholder, readOnly])

  useEffect(() => {
    viewRef.current?.dispatch({ effects: languageCompartment.current.reconfigure(language ?? []) })
  }, [ariaLabel, language, readOnly])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (current === value) return
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      selection: { anchor: Math.min(view.state.selection.main.head, value.length) }
    })
  }, [value])

  useEffect(() => {
    const view = viewRef.current
    if (!view || searchQuery === undefined) return
    view.dispatch({
      effects: searchCompartment.current.reconfigure(
        searchQuery ? codeEditorSearchHighlight(searchQuery, { ...defaultFindReplaceOptions, ...searchOptions }) : []
      )
    })
  }, [ariaLabel, readOnly, searchOptions, searchQuery])

  return <div className={`shared-code-editor ${className}`.trim()} ref={hostRef} />
}
