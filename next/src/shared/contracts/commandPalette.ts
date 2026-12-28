import type { MessageKey } from '../i18n/messages'

export const commandActionIds = ['uuid', 'timestamp', 'json-format', 'json-minify', 'base64-encode', 'base64-decode', 'url-encode', 'url-decode', 'deduplicate-lines', 'clipboard-text', 'clipboard-html', 'html-markdown', 'table-json'] as const
export type CommandActionId = (typeof commandActionIds)[number]
export const commandActionTitles: Record<CommandActionId, MessageKey> = {
  uuid: 'app.command.uuid', timestamp: 'app.command.timestamp',
  'json-format': 'app.command.jsonFormat', 'json-minify': 'app.command.jsonMinify',
  'base64-encode': 'app.command.base64Encode', 'base64-decode': 'app.command.base64Decode',
  'url-encode': 'app.command.urlEncode', 'url-decode': 'app.command.urlDecode',
  'deduplicate-lines': 'app.command.deduplicate',
  'clipboard-text': 'app.command.clipboardText', 'clipboard-html': 'app.command.clipboardHtml',
  'html-markdown': 'app.command.htmlMarkdown', 'table-json': 'app.command.tableJson'
}

export type ClipboardTextSnapshot = { text: string; html: string }
export type CommandFileFormat = 'text' | 'markdown' | 'json' | 'html'
export const commandFileExtensions: Record<CommandFileFormat, string> = { text: 'txt', markdown: 'md', json: 'json', html: 'html' }
export function commandOutputFormat(actionId: CommandActionId): CommandFileFormat {
  if (actionId === 'html-markdown') return 'markdown'
  if (actionId === 'clipboard-html') return 'html'
  return ['json-format', 'json-minify', 'table-json'].includes(actionId) ? 'json' : 'text'
}

export type ImportCommandResultInput = { actionId: CommandActionId; content: string }
export type CommandResultImport = { kind: 'json' | 'quickNote'; rootDirectory: string; relativePath: string }
export const toolTextSources = ['encode', 'crypto', 'reformat', 'http', 'protobuf', 'ymlProperties'] as const
export type ToolTextSource = (typeof toolTextSources)[number]
export type SendToolTextInput = { source: ToolTextSource; kind: CommandResultImport['kind']; content: string }
export const toolTextLimit = 1_000_000

export function isToolTextSource(value: unknown): value is ToolTextSource {
  return toolTextSources.some(id => id === value)
}

export function commandImportTarget(actionId: CommandActionId): CommandResultImport['kind'] {
  return commandOutputFormat(actionId) === 'json' ? 'json' : 'quickNote'
}

export function isCommandActionId(value: unknown): value is CommandActionId {
  return typeof value === 'string' && commandActionIds.includes(value as CommandActionId)
}

// Recipe metadata only. Never persist input, intermediate output, or clipboard content.
export const workflowActionIds = [
  'json-format', 'json-minify', 'json-pointer', 'base64-encode', 'base64-decode',
  'url-encode', 'url-decode', 'deduplicate-lines', 'trim', 'lowercase', 'uppercase'
] as const
export type WorkflowActionId = (typeof workflowActionIds)[number]
export type WorkflowStep = { actionId: WorkflowActionId; pointer?: string }
export type CommandWorkflow = { id: string; name: string; steps: WorkflowStep[] }
export const workflowLimit = 30
export const workflowStepLimit = 8
export const workflowTextLimit = 100_000
const validWorkflowId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id)
export function normalizeWorkflow(value: unknown): CommandWorkflow | null {
  if (!value || typeof value !== 'object') return null
  const source = value as Record<string, unknown>
  if (!validWorkflowId(source.id) || typeof source.name !== 'string' || !source.name.trim() || source.name.trim().length > 80
    || !Array.isArray(source.steps) || source.steps.length < 1 || source.steps.length > workflowStepLimit) return null
  const steps: WorkflowStep[] = []
  for (const item of source.steps) {
    if (!item || typeof item !== 'object') return null
    const step = item as Record<string, unknown>
    if (typeof step.actionId !== 'string' || !workflowActionIds.includes(step.actionId as WorkflowActionId)) return null
    const actionId = step.actionId as WorkflowActionId
    if (actionId === 'json-pointer') {
      if (typeof step.pointer !== 'string' || step.pointer.length > 512 ||
        (step.pointer !== '' && !step.pointer.startsWith('/')) || /~(?![01])/u.test(step.pointer)) return null
      steps.push({ actionId, pointer: step.pointer })
    } else steps.push({ actionId })
  }
  return { id: source.id, name: source.name.trim(), steps }
}

export type CommandPaletteState = { pinnedActionIds: CommandActionId[]; recentActionIds: CommandActionId[]; workflows?: CommandWorkflow[] }
export const defaultCommandPaletteState: CommandPaletteState = { pinnedActionIds: [], recentActionIds: [] }
export type CommandPaletteOperation = { type: 'pin'; actionId: CommandActionId; pinned: boolean }
  | { type: 'record'; actionId: CommandActionId } | { type: 'clear-recent' }
  | { type: 'workflow-save'; workflow: CommandWorkflow } | { type: 'workflow-delete'; id: string }

export function normalizeCommandPaletteState(value: unknown): CommandPaletteState {
  const source = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const ids = (value: unknown, limit: number): CommandActionId[] => Array.isArray(value)
    ? [...new Set(value.filter(isCommandActionId))].slice(0, limit) : []
  const recipes = Array.isArray(source.workflows) ? source.workflows.slice(0, workflowLimit).map(normalizeWorkflow) : []
  const workflows = recipes.filter((item): item is CommandWorkflow => item !== null)
    .filter((item, index, all) => all.findIndex(other => other.id === item.id) === index)
  return { pinnedActionIds: ids(source.pinnedActionIds, commandActionIds.length), recentActionIds: ids(source.recentActionIds, 5),
    ...(workflows.length ? { workflows } : {}) }
}

export function updateCommandPaletteState(value: unknown, operation: unknown): CommandPaletteState {
  const state = normalizeCommandPaletteState(value)
  if (!operation || typeof operation !== 'object') throw new Error('Invalid command palette operation')
  const input = operation as Record<string, unknown>
  if (input.type === 'clear-recent') return { ...state, recentActionIds: [] }
  if (input.type === 'workflow-save') {
    const recipe = normalizeWorkflow(input.workflow)
    if (!recipe) throw new Error('Invalid command workflow')
    const workflows = state.workflows ?? []
    const existing = workflows.findIndex(item => item.id === recipe.id)
    if (existing < 0 && workflows.length >= workflowLimit) throw new Error('Command workflow limit reached')
    return { ...state, workflows: existing < 0 ? [...workflows, recipe] : workflows.map(item => item.id === recipe.id ? recipe : item) }
  }
  if (input.type === 'workflow-delete') {
    if (!validWorkflowId(input.id)) throw new Error('Invalid command workflow id')
    const { workflows: previous, ...other } = state
    const workflows = (previous ?? []).filter(item => item.id !== input.id)
    return workflows.length ? { ...other, workflows } : other
  }
  if (!isCommandActionId(input.actionId)) throw new Error('Invalid command action')
  const actionId = input.actionId
  if (input.type === 'record') return { ...state, recentActionIds: [actionId, ...state.recentActionIds.filter((id) => id !== actionId)].slice(0, 5) }
  if (input.type === 'pin' && typeof input.pinned === 'boolean') return {
    ...state, pinnedActionIds: input.pinned
      ? [...new Set([...state.pinnedActionIds, actionId])] : state.pinnedActionIds.filter((id) => id !== actionId)
  }
  throw new Error('Invalid command palette operation')
}

export type CommandSection = 'pinned' | 'recent' | 'all'
export function orderedCommandActions(value: unknown): Array<{ actionId: CommandActionId; section: CommandSection }> {
  const state = normalizeCommandPaletteState(value)
  const seen = new Set<CommandActionId>()
  const result: Array<{ actionId: CommandActionId; section: CommandSection }> = []
  for (const [section, ids] of [['pinned', state.pinnedActionIds], ['recent', state.recentActionIds], ['all', commandActionIds]] as const) {
    for (const actionId of ids) if (!seen.has(actionId)) {
      seen.add(actionId)
      result.push({ actionId, section })
    }
  }
  return result
}

export function trayCommandActions(value: unknown): CommandActionId[] {
  const state = normalizeCommandPaletteState(value)
  return state.pinnedActionIds.length ? state.pinnedActionIds : ['uuid', 'json-format', 'base64-decode']
}
