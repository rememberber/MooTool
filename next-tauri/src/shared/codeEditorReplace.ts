import { isolateHistory } from '@codemirror/commands'
import type { EditorView } from '@codemirror/view'
import { findNextMatch, replaceAllMatches, replaceCurrentMatch, type FindReplaceOptions } from './findReplace'

// CodeMirror counts every line break as one position. Only convert back to the
// source file's line endings when writing the edited text.
export function editorText(value: string): string {
  return value.replace(/\r\n?/g, '\n')
}

export function restoreLineEndings(source: string, text: string): string {
  if (!source.includes('\r')) return text
  const first = source.match(/\r\n?|\n/)?.[0] ?? '\n'
  if (!/[\r\n]/.test(source.replaceAll(first, ''))) return text.replaceAll('\n', first)

  // Keep the separators of an unchanged suffix when lines are inserted
  // or removed in the middle of a file with mixed line endings.
  const separators = source.match(/\r\n?|\n/g) ?? []
  const before = editorText(source).split('\n')
  const after = text.split('\n')
  let oldEnd = before.length
  let newEnd = after.length
  while (oldEnd && newEnd && before[oldEnd - 1] === after[newEnd - 1]) {
    oldEnd -= 1
    newEnd -= 1
    after[newEnd] += separators[oldEnd] ?? ''
  }
  for (let i = 0; i < newEnd && i < after.length - 1; i += 1) {
    after[i] += i < oldEnd ? separators[i] ?? first : first
  }
  return after.join('')
}

// Apply the replacement and the next selection together. A delayed selection
// could otherwise land in a different document after the user switches files.
export function replaceInEditor(
  view: EditorView | null | undefined, query: string, replacement: string, options: FindReplaceOptions, all: boolean
): number {
  if (!view || !query || view.state.readOnly) return 0
  const source = view.state.doc.toString()
  const annotations = isolateHistory.of('full')
  if (all) {
    const result = replaceAllMatches(source, query, replacement, options)
    if (result.count) view.dispatch({
      changes: { from: 0, to: source.length, insert: result.content }, annotations
    })
    return result.count
  }

  const { from, to } = view.state.selection.main
  const result = replaceCurrentMatch(source, query, replacement, options, { start: from, end: to })
  if (!result.replaced) return 0
  const content = editorText(result.content)
  const after = content === result.content ? result.nextFrom : editorText(result.content.slice(0, result.nextFrom)).length
  const next = findNextMatch(content, query, options, after, true)
  view.dispatch({
    changes: { from: 0, to: source.length, insert: content },
    selection: { anchor: next?.start ?? after, head: next?.end ?? after },
    scrollIntoView: true, annotations
  })
  return 1
}
