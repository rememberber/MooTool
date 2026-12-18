import type { CommandActionId } from './commandPalette'
import { digestAlgorithmIds } from './nativeFiles'

export const toolIds = [
  'mootool',
  'quickNote',
  'textDiff',
  'reformat',
  'json',
  'java',
  'ymlProperties',
  'protobuf',
  'variables',
  'http',
  'host',
  'net',
  'uaParse',
  'encode',
  'crypto',
  'regex',
  'cron',
  'qrCode',
  'timeConvert',
  'messageBoard',
  'translation',
  'calculator',
  'colorBoard',
  'image',
  'pdf',
  'filePreview',
  'batchRename',
  'hardware'
] as const

export type ToolId = (typeof toolIds)[number]

export const toolDestinations = {
  crypto: ['Base64', 'Base32', ...digestAlgorithmIds],
  encode: ['url', 'unicode', 'hex', 'ascii']
} as const
export type ToolDestination = (typeof toolDestinations)[keyof typeof toolDestinations][number]
export type ToolNavigation = { destination: ToolDestination; sequence: number }

export function isToolDestination(toolId: ToolId, value: unknown): value is ToolDestination {
  return (toolId === 'crypto' || toolId === 'encode') && toolDestinations[toolId].some(id => id === value)
}

export function isToolId(value: unknown): value is ToolId {
  return typeof value === 'string' && toolIds.includes(value as ToolId)
}

export function isDetachableToolId(value: unknown): value is Exclude<ToolId, 'mootool'> {
  return value !== 'mootool' && isToolId(value)
}

export type WorkspaceState = {
  activeToolId: string
  recentToolIds: string[]
}

export const defaultWorkspaceState: WorkspaceState = {
  activeToolId: 'mootool',
  recentToolIds: []
}

export type MessageDialogOptions = {
  title: string
  message: string
  detail?: string
  action?: string
}

export type AppNavigationEvent = 'focus-search' | {
  type: 'run-command-action'
  actionId: CommandActionId
} | {
  type: 'open-tool'
  toolId: ToolId
} | {
  type: 'open-settings'
  category?: string
}

export type ToolWorkspaceBounds = {
  x: number
  y: number
  width: number
  height: number
}

export type ToolWindowStatus = {
  toolId: Exclude<ToolId, 'mootool'>
  navigation?: ToolNavigation
  detached: boolean
  ready: boolean
  failed?: boolean
}

export type ToolWindowSnapshot = {
  enabled: boolean
  activeToolId: ToolId
  tools: ToolWindowStatus[]
}

export const externalPageIds = [
  'home',
  'github',
  'gitee',
  'issues',
  'darcula',
  'hutool',
  'vscodeIcons',
  'wePush',
  'mooInfo',
  'contributorCassianFlorin',
  'contributorFelixcn',
  'contributorFelixnan168',
  'contributorLyp',
  'contributorSunsence',
  'contributorRememberber'
] as const

export type ExternalPageId = (typeof externalPageIds)[number]

export function isExternalPageId(value: unknown): value is ExternalPageId {
  return typeof value === 'string' && externalPageIds.includes(value as ExternalPageId)
}

export type WindowState = {
  bounds: {
    x?: number
    y?: number
    width: number
    height: number
  }
  maximized: boolean
}

export type AppPaths = {
  userData: string
  documents: string
  downloads: string
}

export type RuntimeId = 'java' | 'groovy' | 'python' | 'node'

export type RuntimeStatus = {
  id: RuntimeId
  available: boolean
  command: string
  version: string
}
