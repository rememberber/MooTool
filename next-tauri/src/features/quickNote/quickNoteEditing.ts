import { formatCodeEditorContent } from '../../shared/codeEditorFormatting'
import type { QuickNote } from '../../platform/contracts/localData'

export function prefixSelectedLines(content: string, start: number, end: number, prefix: 'bullet' | 'numbered'): string {
  const lineStart = content.lastIndexOf('\n', Math.max(0, start - 1)) + 1
  const nextLine = content.indexOf('\n', end)
  const lineEnd = nextLine < 0 ? content.length : nextLine
  const selected = content.slice(lineStart, lineEnd)
  const transformed = selected.split('\n').map((line, index) => `${prefix === 'bullet' ? '- ' : `${index + 1}. `}${line}`).join('\n')
  return `${content.slice(0, lineStart)}${transformed}${content.slice(lineEnd)}`
}

export async function formatNoteContent(content: string, syntax: QuickNote['syntax'], sqlDialect = 'Standard SQL'): Promise<string> {
  return formatCodeEditorContent(content, syntax, { tabWidth: 4, sqlDialect })
}
