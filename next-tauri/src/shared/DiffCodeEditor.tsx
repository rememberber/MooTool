import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view'
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import { CodeEditor } from './CodeEditor'
import type { TextCodeEditorLanguage } from './codeEditorLanguage'
import { transformPastedDocument } from './transformPastedDocument'

export type DiffEditorDecoration = {
  from: number
  to?: number
  className: string
  type: 'line' | 'mark'
}

export type DiffEditorScroll = {
  scrollTop: number
  scrollLeft: number
}

export type DiffEditorHandle = {
  syncScroll: (scrollTop: number, scrollLeft: number) => void
  selectRange: (anchor: number, head: number) => void
}

const replaceDecorations = StateEffect.define<DecorationSet>()

const externalDecorations = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (decorations, transaction) => {
    let next = decorations.map(transaction.changes)
    for (const effect of transaction.effects) {
      if (effect.is(replaceDecorations)) next = effect.value
    }
    return next
  },
  provide: (field) => EditorView.decorations.from(field)
})

function buildDecorations(decorations: readonly DiffEditorDecoration[], documentLength: number): DecorationSet {
  const ranges = decorations.flatMap((decoration) => {
    const from = Math.max(0, Math.min(decoration.from, documentLength))
    if (decoration.type === 'line') {
      if (documentLength === 0) return []
      return [Decoration.line({ attributes: { class: decoration.className } }).range(Math.min(from, documentLength))]
    }
    const to = Math.max(from, Math.min(decoration.to ?? from, documentLength))
    return to > from ? [Decoration.mark({ class: decoration.className }).range(from, to)] : []
  })
  return Decoration.set(ranges, true)
}

export const DiffCodeEditor = forwardRef<DiffEditorHandle, {
  value: string
  ariaLabel: string
  decorations: readonly DiffEditorDecoration[]
  language?: TextCodeEditorLanguage
  className?: string
  lineWrapping?: boolean
  readOnly?: boolean
  onChange?: (value: string) => void
  onScroll?: (scroll: DiffEditorScroll) => void
  preparePaste?: (document: string) => string
}>(function DiffCodeEditor({
  value,
  ariaLabel,
  decorations,
  language,
  className = 'git-diff-editor',
  lineWrapping = false,
  readOnly = true,
  onChange,
  onScroll,
  preparePaste
}, ref) {
  const viewRef = useRef<EditorView | null>(null)
  const preparePasteRef = useRef(preparePaste)
  preparePasteRef.current = preparePaste

  useImperativeHandle(ref, () => ({
    syncScroll: (scrollTop, scrollLeft) => {
      const scroller = viewRef.current?.scrollDOM
      if (!scroller) return
      scroller.scrollTop = scrollTop
      scroller.scrollLeft = scrollLeft
    },
    selectRange: (anchor, head) => {
      const view = viewRef.current
      if (!view) return
      const start = Math.max(0, Math.min(anchor, view.state.doc.length))
      const end = Math.max(start, Math.min(head, view.state.doc.length))
      view.dispatch({ selection: { anchor: start, head: end }, scrollIntoView: true })
      view.focus()
    }
  }), [])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({ effects: replaceDecorations.of(buildDecorations(decorations, view.state.doc.length)) })
  }, [decorations, value])

  return (
    <CodeEditor value={value} ariaLabel={ariaLabel} className={className} readOnly={readOnly}
      language={language} lineWrapping={lineWrapping} onChange={onChange} onScroll={onScroll}
      extensions={[externalDecorations, transformPastedDocument(() => preparePasteRef.current)]}
      onReady={(view) => {
        viewRef.current = view
        return () => { viewRef.current = null }
      }} />
  )
})
