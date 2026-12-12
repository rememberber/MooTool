import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, deleteLine, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, foldGutter, foldKeymap, indentOnInput } from '@codemirror/language'
import { EditorState, type Extension } from '@codemirror/state'
import { drawSelection, dropCursor, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view'
import { electronCodeHighlighting } from './codeHighlight'

export const richCodeDocumentLimit = 1_000_000

export const codeEditorBehavior: Extension = [
  drawSelection(),
  dropCursor(),
  lineNumbers(),
  highlightActiveLine(),
  highlightActiveLineGutter(),
  bracketMatching(),
  EditorState.tabSize.of(4),
  keymap.of([
    { key: 'Mod-d', run: deleteLine },
    ...closeBracketsKeymap,
    ...defaultKeymap,
    ...historyKeymap,
    ...foldKeymap,
    indentWithTab
  ])
]

export function codeEditorLanguage(language: Extension | undefined, enabled: boolean): Extension {
  if (!enabled) return []
  if (!language || (Array.isArray(language) && !language.length)) return closeBrackets()
  return [closeBrackets(), language, indentOnInput(), foldGutter(), electronCodeHighlighting()]
}
