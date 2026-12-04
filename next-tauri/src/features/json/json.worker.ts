import type { JsonTask, JsonTaskReply, JsonTaskResult } from './jsonTask'
import {
  analyzeJson,
  escapeJavaString,
  escapeJsonString,
  findDuplicateJsonKeys,
  formatJson,
  javaBeanToJson,
  JsonToolError,
  jsonToJavaBean,
  jsonToXml,
  listJsonPaths,
  minifyJson,
  queryJsonPath,
  swapJsonKeysAndValues,
  unescapeJsonString,
  unescapeJsonText,
  validateJson,
  xmlToJson
} from './jsonTools'

function execute(task: JsonTask): JsonTaskResult<JsonTask> {
  const { input } = task
  switch (task.kind) {
    case 'inspect': {
      const validation = validateJson(input)
      if (validation.kind === 'error') throw validation.cause
      if (validation.kind === 'idle') return { status: 'idle', duplicates: [] }
      const { rootType } = validation
      return {
        status: 'valid',
        rootType,
        analysis: task.details ? analyzeJson(input) : undefined,
        duplicates: task.details ? findDuplicateJsonKeys(input, task.ignoreCase) : []
      }
    }
    case 'format': return formatJson(input, task.options)
    case 'compress': return minifyJson(input)
    case 'toXml': return jsonToXml(input)
    case 'fromXml': return xmlToJson(input)
    case 'toBean': return jsonToJavaBean(input, task.className)
    case 'fromBean': return javaBeanToJson(input)
    case 'swap': return swapJsonKeysAndValues(input)
    case 'escape': return escapeJsonString(input)
    case 'unescape': return unescapeJsonString(input)
    case 'escapeText': return escapeJavaString(input)
    case 'unescapeText': return unescapeJsonText(input)
    case 'query': return queryJsonPath(input, task.path) ?? 'undefined'
    case 'paths': return listJsonPaths(input).map(({ value, ...entry }) => ({ ...entry, preview: valuePreview(value) }))
  }
}

function valuePreview(value: unknown): string {
  const limit = 2_000
  function clip(text: string): string {
    return text.length > limit ? `${text.slice(0, limit)}…` : text
  }
  if (typeof value === 'string') return clip(value)
  let visited = 0
  try {
    const output = JSON.stringify(value, (_key, child) => {
      if (++visited > 64) throw new RangeError()
      return typeof child === 'string' ? clip(child) : child
    }, 2)
    return typeof output === 'string' ? clip(output) : ''
  } catch {
    return Array.isArray(value) ? '[…]' : '{…}'
  }
}

self.onmessage = ({ data }: MessageEvent<JsonTask>) => {
  let reply: JsonTaskReply
  try {
    reply = { result: execute(data) }
  } catch (error) {
    reply = error instanceof JsonToolError
      ? { error: error.message, code: error.code, values: error.values }
      : { error: error instanceof Error ? error.message : String(error) }
  }
  self.postMessage(reply)
}
