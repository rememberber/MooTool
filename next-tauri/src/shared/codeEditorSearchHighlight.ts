import { RangeSetBuilder, type Extension } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  MatchDecorator,
  ViewPlugin,
  type ViewUpdate
} from '@codemirror/view'
import {
  buildSearchRegExp,
  defaultFindReplaceOptions,
  searchMatches,
  type FindReplaceOptions
} from './findReplace'

const mark = Decoration.mark({ class: 'cm-searchMatch' })

// MatchDecorator scans line fragments with RegExp.exec. Regex searches need
// document context for anchors and lookarounds, and may match empty strings.
function documentHighlights(expression: RegExp): Extension {
  function visibleMatches(view: EditorView, text: string): DecorationSet {
    const builder = new RangeSetBuilder<Decoration>()
    const ranges = view.visibleRanges
    let current = 0
    for (const match of searchMatches(text, expression)) {
      while (current < ranges.length && ranges[current].to <= match.index) current += 1
      if (current === ranges.length) break
      const end = match.index + match[0].length
      if (end > ranges[current].from) builder.add(match.index, end, mark)
    }
    return builder.finish()
  }

  return ViewPlugin.fromClass(class {
    text: string
    decorations: DecorationSet

    constructor(view: EditorView) {
      this.text = view.state.doc.toString()
      this.decorations = visibleMatches(view, this.text)
    }

    update(update: ViewUpdate): void {
      if (update.docChanged) this.text = update.state.doc.toString()
      if (update.docChanged || update.viewportChanged) {
        this.decorations = visibleMatches(update.view, this.text)
      }
    }
  }, {
    decorations: (value) => value.decorations
  })
}

export function codeEditorSearchHighlight(
  query: string,
  options: FindReplaceOptions = defaultFindReplaceOptions
): Extension {
  const expression = buildSearchRegExp(query, options)
  if (!expression) return []

  if (options.regex || /[\r\n]/.test(query)) return documentHighlights(expression)
  const matcher = new MatchDecorator({ regexp: expression, decoration: mark })

  return ViewPlugin.fromClass(class {
    decorations: DecorationSet

    constructor(view: EditorView) {
      this.decorations = matcher.createDeco(view)
    }

    update(update: ViewUpdate): void {
      this.decorations = matcher.updateDeco(update, this.decorations)
    }
  }, {
    decorations: (value) => value.decorations
  })
}
