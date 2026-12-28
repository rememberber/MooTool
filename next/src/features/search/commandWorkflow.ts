import { parseTree, type Node } from 'jsonc-parser'
import { actionRegistry, type ActionContext } from '@/app/actionRegistry'
import { normalizeWorkflow, workflowTextLimit, type CommandWorkflow } from '@/shared/contracts/commandPalette'
import { formatJsonAdvanced } from '@/features/json/jsonTools'

export class WorkflowStepError extends Error {
  constructor(readonly step: number, message: string) { super(message) }
}

/** JSON Pointer (RFC 6901), intentionally no eval, filters or JavaScript. Keep original number tokens. */
export function extractJsonPointer(input: string, pointer: string, t: ActionContext['t']): string {
  const normalized = formatJsonAdvanced(input, t, { spaces: 0, checkDuplicateKeys: true, ignoreCase: false, sortKeys: false })
  let node: Node | undefined = parseTree(normalized)
  if (!node) throw new Error('Invalid JSON')
  for (const raw of (pointer === '' ? [] : pointer.slice(1).split('/'))) {
    const key = raw.replace(/~1/g, '/').replace(/~0/g, '~')
    if (node?.type === 'object') {
      node = node.children?.find(property => property.children?.[0]?.value === key)?.children?.[1]
    } else if (node?.type === 'array' && /^(0|[1-9]\d*)$/.test(key) && Number.isSafeInteger(Number(key))) {
      node = node.children?.[Number(key)]
    } else node = undefined
    if (!node) throw new Error('JSON Pointer does not exist')
  }
  return normalized.slice(node.offset, node.offset + node.length)
}

export async function runCommandWorkflow(recipe: CommandWorkflow, input: string, context: ActionContext, cancelled = () => false): Promise<string> {
  const safe = normalizeWorkflow(recipe)
  if (!safe || input.length > workflowTextLimit) throw new Error('Invalid or oversized workflow input')
  let value = input
  for (const [index, step] of safe.steps.entries()) {
    if (cancelled()) throw new WorkflowStepError(index + 1, 'Cancelled')
    try {
      if (step.actionId === 'json-pointer') value = extractJsonPointer(value, step.pointer ?? '', context.t)
      else if (step.actionId === 'trim') value = value.trim()
      else if (step.actionId === 'lowercase') value = value.toLocaleLowerCase()
      else if (step.actionId === 'uppercase') value = value.toLocaleUpperCase()
      else {
        const action = actionRegistry.find(entry => entry.id === step.actionId)
        if (!action || action.input !== 'text') throw new Error('Unsupported processing step')
        value = await action.run(value, context)
      }
      if (value.length > workflowTextLimit) throw new Error('Intermediate result exceeds 100,000 characters')
    } catch (error) { throw new WorkflowStepError(index + 1, error instanceof Error ? error.message : 'Processing failed') }
  }
  if (cancelled()) throw new WorkflowStepError(safe.steps.length, 'Cancelled')
  return value
}
