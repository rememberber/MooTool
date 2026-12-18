import type { CommandClipboard, CommandClipboardKind } from '../../platform/api/clipboardApi'
import { commandActionSearch } from './commandPaletteMessages'
import type { CommandActionId } from './commandPaletteState'

export type CommandActionInput = 'none' | CommandClipboardKind

export interface CommandAction {
  id: CommandActionId
  titleKey: 'uuid' | 'timestamp' | 'jsonFormat' | 'jsonMinify' | 'base64Encode' | 'base64Decode' | 'urlEncode' | 'urlDecode' | 'deduplicate' | 'clipboardText' | 'clipboardHtml' | 'htmlMarkdown' | 'tableJson'
  keywords: string[]
  aliases: string[]
  input: CommandActionInput
}

function actionSearch(id: keyof typeof commandActionSearch): Pick<CommandAction, 'keywords' | 'aliases'> {
  const item = commandActionSearch[id]
  return { keywords: [...item.keywords], aliases: [...item.aliases] }
}

export const commandActions: CommandAction[] = [
  { id: 'uuid', titleKey: 'uuid', ...actionSearch('uuid'), input: 'none' },
  { id: 'timestamp', titleKey: 'timestamp', ...actionSearch('timestamp'), input: 'text' },
  { id: 'json-format', titleKey: 'jsonFormat', ...actionSearch('json-format'), input: 'text' },
  { id: 'json-minify', titleKey: 'jsonMinify', ...actionSearch('json-minify'), input: 'text' },
  { id: 'base64-encode', titleKey: 'base64Encode', ...actionSearch('base64-encode'), input: 'text' },
  { id: 'base64-decode', titleKey: 'base64Decode', ...actionSearch('base64-decode'), input: 'text' },
  { id: 'url-encode', titleKey: 'urlEncode', ...actionSearch('url-encode'), input: 'text' },
  { id: 'url-decode', titleKey: 'urlDecode', ...actionSearch('url-decode'), input: 'text' },
  { id: 'deduplicate-lines', titleKey: 'deduplicate', ...actionSearch('deduplicate-lines'), input: 'text' },
  { id: 'clipboard-text', titleKey: 'clipboardText', ...actionSearch('clipboard-text'), input: 'text' },
  { id: 'clipboard-html', titleKey: 'clipboardHtml', ...actionSearch('clipboard-html'), input: 'html' },
  { id: 'html-markdown', titleKey: 'htmlMarkdown', ...actionSearch('html-markdown'), input: 'rich-text' },
  { id: 'table-json', titleKey: 'tableJson', ...actionSearch('table-json'), input: 'rich-text' }
]

export interface CommandActionMatch {
  action: CommandAction
  argument?: string
}

export function searchCommandActions(query: string, title: (action: CommandAction) => string): CommandActionMatch[] {
  const source = query.trimStart()
  const normalized = source.trim().toLocaleLowerCase()
  const aliases = commandActions.flatMap((action) => action.aliases.map((alias) => ({ action, alias })))
    .sort((left, right) => right.alias.length - left.alias.length)
  const exact = aliases.find(({ alias }) => alias.toLocaleLowerCase() === normalized)
  const command = !exact && aliases.find(({ action, alias }) => action.input !== 'none' && source.toLocaleLowerCase().startsWith(`${alias.toLocaleLowerCase()} `))
  if (command) return [{ action: command.action, argument: source.slice(command.alias.length + 1) }]
  return commandActions.filter((action) => !normalized || [title(action), action.id, ...action.keywords, ...action.aliases]
    .some((keyword) => keyword.toLocaleLowerCase().includes(normalized))).map((action) => ({ action }))
}

export async function runCommandAction(match: CommandActionMatch, readClipboard: (kind: CommandClipboardKind) => Promise<CommandClipboard>, zone: string): Promise<string> {
  const action = match.action
  const snapshot = match.argument === undefined && action.input !== 'none' ? await readClipboard(action.input) : undefined
  const html = snapshot?.html ?? ''
  const input = match.argument ?? (action.input === 'html' ? html : snapshot?.text ?? '')
  if (input.length > 100_000 || html.length > 100_000 || (snapshot?.text.length ?? 0) > 100_000) throw new Error('tooLarge')
  if (action.input === 'html' && !input.trim()) throw new Error('noHtml')
  if (action.input !== 'none' && !input.trim() && !html.trim()) throw new Error('emptyInput')
  const output = await execute(action.id, input, html, zone)
  if (action.id === 'html-markdown' && !output.trim()) throw new Error('emptyInput')
  return output
}

// The tray needs the action catalog at startup, but only a running action needs its libraries.
async function execute(id: CommandActionId, input: string, html: string, zone: string): Promise<string> {
  if (id === 'uuid') return globalThis.crypto.randomUUID()
  if (id === 'timestamp') {
    const { timestampToLocal } = await import('../timestamp/timeTools')
    return `${timestampToLocal(input, 'second', zone).localTime} (${zone})`
  }
  if (id === 'json-format' || id === 'json-minify') {
    const { formatJson } = await import('../json/jsonTools')
    return formatJson(input, { indent: id === 'json-format' ? 2 : 0, sortKeys: false, checkDuplicateKeys: true })
  }
  if (id === 'base64-encode' || id === 'base64-decode' || id === 'url-encode' || id === 'url-decode') {
    const { textToBase64, base64ToText, urlDecode, urlEncode } = await import('../encode/encodeTools')
    if (id === 'base64-encode' || id === 'base64-decode') {
      try { return id === 'base64-encode' ? textToBase64(input) : base64ToText(input) }
      catch { throw new Error('invalidBase64') }
    }
    if (id === 'url-encode') return urlEncode(input, 'utf-8')
    if (/%(?![\da-fA-F]{2})/.test(input)) throw new Error('invalidUrl')
    return urlDecode(input, 'utf-8')
  }
  if (id === 'deduplicate-lines') {
    const { runQuickReplace } = await import('../quickNote/quickReplace')
    return runQuickReplace(input, 'deduplicateLines')
  }
  if (id === 'clipboard-text' || id === 'clipboard-html') return input
  const { clipboardHtmlToMarkdown, clipboardTableToJson } = await import('./clipboardTransforms')
  if (id === 'html-markdown') return html ? clipboardHtmlToMarkdown(html) : input
  return clipboardTableToJson(input, html)
}
