import { format, parseTree, type Node } from 'jsonc-parser'

export type DiffSortDirection = 'ascending' | 'descending'

const lineBreak = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/gu

export function prepareDiffInput(text: string, direction: DiffSortDirection | null, formatJson: boolean): string {
  if (!direction && !formatJson) return text

  // Validate before editing so incomplete JSON and JSON-like text use plain line sorting.
  try {
    JSON.parse(text)
  } catch {
    return direction ? sortLines(text, createComparator(direction)) : text
  }

  let result = text
  try {
    if (direction) {
      const root = parseTree(text)
      if (root) {
        const sorted = sortJsonNode(root, text, createComparator(direction))
        result = text.slice(0, root.offset) + sorted + text.slice(root.offset + root.length)
      }
    }
  } catch (error) {
    // The tree parser and traversal are recursive. Keep deeply nested JSON intact.
    if (!(error instanceof RangeError)) throw error
  }
  return formatJson ? formatJsonText(result) : result
}

function formatJsonText(text: string): string {
  const edits = format(text, undefined, { tabSize: 2, insertSpaces: true, eol: '\n' })
  if (!edits.length) return text

  // Apply the formatter's source-ordered edits in one pass for large pastes.
  let offset = 0
  const parts = edits.map((edit) => {
    const unchanged = text.slice(offset, edit.offset)
    offset = edit.offset + edit.length
    return unchanged + edit.content
  })
  parts.push(text.slice(offset))
  return parts.join('')
}

function createComparator(direction: DiffSortDirection): (left: string, right: string) => number {
  const compare = (left: string, right: string) => left.localeCompare(right) || (left < right ? -1 : left > right ? 1 : 0)
  return direction === 'ascending' ? compare : (left, right) => compare(right, left)
}

function sortLines(text: string, compare: (left: string, right: string) => number): string {
  const separators = text.match(lineBreak)
  if (!separators) return text

  const lines = text.split(lineBreak)
  const endsWithSeparator = lines.at(-1) === ''
  if (endsWithSeparator) lines.pop()
  lines.sort(compare)
  return lines.map((line, index) => line + (separators[index] ?? '')).join('')
}

function sortJsonNode(node: Node, text: string, compare: (left: string, right: string) => number): string {
  const children = node.children
  if (!children?.length) return text.slice(node.offset, node.offset + node.length)

  // Move property tokens between their original slots to preserve separators and literal values.
  const sorted = node.type === 'object'
    ? [...children].sort((left, right) => compare(left.children![0].value, right.children![0].value))
    : children
  let offset = node.offset
  const parts = children.map((child, index) => {
    const separator = text.slice(offset, child.offset)
    offset = child.offset + child.length
    return separator + sortJsonNode(sorted[index], text, compare)
  })
  parts.push(text.slice(offset, node.offset + node.length))
  return parts.join('')
}
