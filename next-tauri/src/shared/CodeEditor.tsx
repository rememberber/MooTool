import { history, isolateHistory, selectAll } from '@codemirror/commands'
import { Annotation, Compartment, EditorState, Text, Transaction, type Extension } from '@codemirror/state'
import { EditorView, placeholder as editorPlaceholder } from '@codemirror/view'
import { useEffect, useRef } from 'react'
import { clampCodeEditorSelection, readCodeEditorViewState, type CodeEditorViewState } from './codeEditorViewState'
import { codeEditorBehavior, richCodeDocumentLimit } from './codeEditorBehavior'
import { configureEditorLanguage } from './codeEditorGrammars'
import type { TextCodeEditorLanguage } from './codeEditorLanguage'
import { codeEditorSearchHighlight } from './codeEditorSearchHighlight'
import { defaultFindReplaceOptions, type FindReplaceOptions } from './findReplace'

const externalValue = Annotation.define<boolean>()

function editorAttributes(ariaLabel: string, readOnly: boolean): Extension {
  return [
    EditorState.readOnly.of(readOnly),
    EditorView.editable.of(!readOnly),
    EditorView.contentAttributes.of({
      ...(readOnly ? { tabindex: '0' } : {}),
      'aria-label': ariaLabel,
      spellcheck: 'false',
      autocapitalize: 'off',
      autocomplete: 'off'
    })
  ]
}

interface CodeEditorProps {
  ariaLabel: string
  placeholder?: string
  value: string
  onChange?(value: string): void
  onReady?(view: EditorView): void | (() => void)
  onScroll?(state: Pick<CodeEditorViewState, 'scrollTop' | 'scrollLeft'>): void
  extensions?: Extension[]
  language?: TextCodeEditorLanguage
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
  onScroll,
  extensions = [],
  language = 'text',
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
  const localValueRef = useRef(value)
  const richLanguage = value.length <= richCodeDocumentLimit
  const attributesCompartment = useRef(new Compartment())
  const wrappingCompartment = useRef(new Compartment())
  const searchCompartment = useRef(new Compartment())
  const placeholderCompartment = useRef(new Compartment())
  const languageCompartment = useRef(new Compartment())
  const onScrollRef = useRef(onScroll)
  const onChangeRef = useRef(onChange)
  const onReadyRef = useRef(onReady)
  const onViewStateChangeRef = useRef(onViewStateChange)
  const initialViewStateRef = useRef(initialViewState)
  onScrollRef.current = onScroll
  onChangeRef.current = onChange
  onReadyRef.current = onReady
  onViewStateChangeRef.current = onViewStateChange
  initialViewStateRef.current = initialViewState

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    // CodeMirror represents every line break as one character, including CRLF.
    const doc = Text.of(value.split(/\r\n?|\n/))
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc,
        selection: clampCodeEditorSelection(initialViewStateRef.current, doc.length),
        extensions: [
          history(),
          codeEditorBehavior,
          wrappingCompartment.current.of(lineWrapping ? EditorView.lineWrapping : []),
          searchCompartment.current.of([]),
          placeholderCompartment.current.of([]),
          languageCompartment.current.of([]),
          attributesCompartment.current.of(editorAttributes(ariaLabel, readOnly)),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !update.transactions.some((transaction) => transaction.annotation(externalValue))) {
              const nextValue = update.state.doc.toString()
              localValueRef.current = nextValue
              onChangeRef.current?.(nextValue)
            }
            if (update.docChanged || update.selectionSet) onViewStateChangeRef.current?.(readCodeEditorViewState(update.view))
          }),
          ...extensions
        ]
      })
    })
    viewRef.current = view
    // On macOS the native Edit menu owns Command+A. Route that action to the
    // CodeMirror model, never the viewport's contenteditable DOM. The event is
    // targeted only to the active WebView and consumed only by its focused editor.
    const selectEntireDocument = (event: Event) => {
      if (event.target !== view.contentDOM || view.root.activeElement !== view.contentDOM) return
      event.preventDefault()
      selectAll(view)
    }
    view.contentDOM.addEventListener('mootool:native-select-all', selectEntireDocument)
    const saved = initialViewStateRef.current
    const restoreFrame = window.requestAnimationFrame(() => {
      if (saved) {
        view.scrollDOM.scrollTop = saved.scrollTop
        view.scrollDOM.scrollLeft = saved.scrollLeft
      }
      view.requestMeasure()
    })
    const handleScroll = () => {
      onScrollRef.current?.({ scrollTop: view.scrollDOM.scrollTop, scrollLeft: view.scrollDOM.scrollLeft })
      onViewStateChangeRef.current?.(readCodeEditorViewState(view))
    }
    view.scrollDOM.addEventListener('scroll', handleScroll, { passive: true })
    const cleanup = onReadyRef.current?.(view)
    return () => {
      window.cancelAnimationFrame(restoreFrame)
      view.scrollDOM.removeEventListener('scroll', handleScroll)
      view.contentDOM.removeEventListener('mootool:native-select-all', selectEntireDocument)
      cleanup?.()
      viewRef.current = undefined
      view.destroy()
    }
    // Callers configure extra extensions for the lifetime of the editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: attributesCompartment.current.reconfigure(editorAttributes(ariaLabel, readOnly))
    })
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
  }, [placeholder])

  useEffect(() => {
    const view = viewRef.current
    if (view) return configureEditorLanguage(view, languageCompartment.current, language, richLanguage)
  }, [language, richLanguage])

  useEffect(() => {
    const view = viewRef.current
    if (!view || localValueRef.current === value) return
    localValueRef.current = value
    const insert = view.state.toText(value)
    view.dispatch({
      // Keep formatting and other whole-document actions separate from adjacent typing.
      annotations: [externalValue.of(true), Transaction.addToHistory.of(!view.state.readOnly), isolateHistory.of('full')],
      changes: { from: 0, to: view.state.doc.length, insert },
      selection: { anchor: Math.min(view.state.selection.main.head, insert.length) }
    })
  }, [value])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: searchCompartment.current.reconfigure(
        searchQuery ? codeEditorSearchHighlight(searchQuery, { ...defaultFindReplaceOptions, ...searchOptions }) : []
      )
    })
  }, [searchOptions, searchQuery])

  return <div className={`shared-code-editor ${className}`.trim()} ref={hostRef} />
}
