import { parseTree, type Node } from 'jsonc-parser'
import { normalizeRecipe, type ProcessingRecipe, type RecipeStep } from '../../platform/contracts/commandPalette'
import { formatJson } from '../json/jsonTools'
import { base64ToText, hexToText, textToBase64, textToHex, urlDecode, urlEncode } from '../encode/encodeTools'
import { runQuickReplace } from '../quickNote/quickReplace'

export const maxRecipeText = 100_000
const maxDepth = 48
const maxResults = 256

function bounded(value: string): string {
  if (value.length > maxRecipeText) throw new Error('recipe.tooLarge')
  return value
}

// Reject deep input before parsers recursively descend. Ignore brackets within
// valid string literals; full JSON syntax and duplicate keys are checked next.
function checkDepth(input: string): void {
  let depth = 0, string = false, escape = false
  for (const char of input) {
    if (string) {
      if (escape) escape = false
      else if (char === '\\') escape = true
      else if (char === '"') string = false
    } else if (char === '"') string = true
    else if (char === '[' || char === '{') {
      if (++depth > maxDepth) throw new Error('recipe.depth')
    } else if (char === ']' || char === '}') depth -= 1
  }
}

function strictJsonTree(input: string): Node {
  checkDepth(input)
  // Preserve large integer literals and reject duplicate keys before resolving
  // selectors. formatJson validates using the product's source-preserving parser.
  formatJson(input, { indent: 0, sortKeys: false, checkDuplicateKeys: true })
  const root = parseTree(input)
  if (!root) throw new Error('recipe.invalidJson')
  return root
}

type Selector = { kind: 'key'; value: string } | { kind: 'wildcard' }
function child(node: Node, key: string): Node | undefined {
  if (node.type === 'object') return node.children?.find(property => property.children?.[0]?.value === key)?.children?.[1]
  if (node.type === 'array' && /^(0|[1-9]\d*)$/.test(key) && Number.isSafeInteger(Number(key))) return node.children?.[Number(key)]
  return undefined
}

function pointerSteps(path: string): Selector[] {
  if (!path) return []
  if (!path.startsWith('/') || /~(?![01])/.test(path)) throw new Error('recipe.selector')
  return path.slice(1).split('/').map(value => ({ kind: 'key', value: value.replace(/~1/g, '/').replace(/~0/g, '~') }))
}

// Deliberate bounded JSONPath subset: exact keys, indexes and single-level
// wildcards only. No script evaluation, filters, recursive descent or unions.
export function parseRecipeJsonPath(path: string): Selector[] {
  if (!path.startsWith('$')) throw new Error('recipe.selector')
  let rest = path.slice(1)
  const selectors: Selector[] = []
  while (rest) {
    if (selectors.length >= maxDepth) throw new Error('recipe.selector')
    if (rest.startsWith('.*')) { selectors.push({ kind: 'wildcard' }); rest = rest.slice(2); continue }
    if (rest.startsWith('[*]')) { selectors.push({ kind: 'wildcard' }); rest = rest.slice(3); continue }
    const dot = rest.match(/^\.([A-Za-z_$][A-Za-z0-9_$]*)/)
    if (dot) { selectors.push({ kind: 'key', value: dot[1] }); rest = rest.slice(dot[0].length); continue }
    const index = rest.match(/^\[(0|[1-9]\d*)\]/)
    if (index && Number.isSafeInteger(Number(index[1]))) { selectors.push({ kind: 'key', value: index[1] }); rest = rest.slice(index[0].length); continue }
    const quoted = rest.match(/^\[("(?:[^"\\]|\\.)*")\]/)
    if (quoted) {
      try {
        const value = JSON.parse(quoted[1])
        if (typeof value !== 'string') throw new Error('recipe.selector')
        selectors.push({ kind: 'key', value }); rest = rest.slice(quoted[0].length); continue
      } catch { throw new Error('recipe.selector') }
    }
    const single = rest.match(/^\['([^'\\]*)'\]/)
    if (single) { selectors.push({ kind: 'key', value: single[1] }); rest = rest.slice(single[0].length); continue }
    throw new Error('recipe.selector')
  }
  return selectors
}

function selectJson(input: string, step: RecipeStep): string {
  const root = strictJsonTree(input)
  const pointer = step.operation === 'json-pointer'
  const selectors = pointer ? pointerSteps(step.argument ?? '') : parseRecipeJsonPath(step.argument ?? '')
  if (selectors.length > maxDepth) throw new Error('recipe.selector')
  let nodes = [root]
  for (const selector of selectors) {
    const next: Node[] = []
    const add = (node?: Node) => {
      if (!node) return
      if (next.length >= maxResults) throw new Error('recipe.tooManyResults')
      next.push(node)
    }
    for (const node of nodes) {
      if (selector.kind === 'key') add(child(node, selector.value))
      else if (node.type === 'object') for (const property of node.children ?? []) add(property.children?.[1])
      else if (node.type === 'array') for (const item of node.children ?? []) add(item)
    }
    nodes = next
  }
  const raw = (node: Node) => input.slice(node.offset, node.offset + node.length)
  if (pointer) {
    if (nodes.length !== 1) throw new Error('recipe.noMatch')
    return raw(nodes[0])
  }
  let total = 2
  const values = nodes.map(node => {
    const value = raw(node)
    total += value.length + 1
    if (total > maxRecipeText) throw new Error('recipe.tooLarge')
    return value
  })
  return '[' + values.join(',') + ']'
}

/** A declarative, bounded pipeline. No code execution, filesystem, network or clipboard access. */
export function runProcessingRecipe(recipe: ProcessingRecipe, input: string): string {
  const definition = normalizeRecipe(recipe)
  let value = bounded(input)
  for (const step of definition.steps) {
    switch (step.operation) {
      case 'json-format':
      case 'json-minify':
        checkDepth(value)
        value = formatJson(value, { indent: step.operation === 'json-format' ? 2 : 0, sortKeys: false, checkDuplicateKeys: true })
        break
      case 'json-pointer':
      case 'json-path': value = selectJson(value, step); break
      case 'base64-encode': value = textToBase64(value); break
      case 'base64-decode': value = base64ToText(value); break
      case 'url-encode': value = urlEncode(value, 'utf-8'); break
      case 'url-decode':
        if (/%(?![\da-fA-F]{2})/.test(value)) throw new Error('recipe.invalidUrl')
        value = urlDecode(value, 'utf-8'); break
      case 'hex-encode': value = textToHex(value); break
      case 'hex-decode': value = hexToText(value); break
      case 'deduplicate-lines': value = runQuickReplace(value, 'deduplicateLines'); break
      case 'trim': value = value.trim(); break
    }
    bounded(value)
  }
  return value
}

export function validateProcessingRecipe(recipe: ProcessingRecipe): ProcessingRecipe {
  const definition = normalizeRecipe(recipe)
  for (const step of definition.steps) {
    if (step.operation === 'json-path') parseRecipeJsonPath(step.argument ?? '')
    if (step.operation === 'json-pointer' && pointerSteps(step.argument ?? '').length > maxDepth) throw new Error('recipe.selector')
  }
  return definition
}
