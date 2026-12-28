import { Worker } from 'node:worker_threads'
import type { RenameOptions } from '../../src/shared/contracts/batchRename'

// Static worker source, never interpolated with a filename or pattern. RegExp
// execution lives in a separate thread; terminate it when the whole batch's
// budget expires (not once for every file). Keep the injectable input as data.
const workerSource = String.raw`
const { parentPort, workerData } = require('node:worker_threads')
try {
  const { names, pattern, replacement, caseSensitive, replaceAll } = workerData
  const flags = 'u' + (caseSensitive ? '' : 'i')
  const expression = new RegExp(pattern, flags + (replaceAll ? 'g' : ''))
  // The empty alternative ensures we discover group count even when the
  // supplied pattern does not match any selected filename.
  const count = new RegExp('(?:' + pattern + ')|', flags).exec('').length - 1
  const tokens = []
  for (let i = 0; i < replacement.length; i++) {
    if (replacement[i] !== '$') {
      tokens.push({ value: replacement[i] })
      continue
    }
    const token = replacement.slice(i + 1).match(/^(?:\$|&|[1-9][0-9]?(?![0-9]))/)?.[0]
    if (!token || (/^\d+$/.test(token) && Number(token) > count)) {
      throw new Error('regexReplacement')
    }
    i += token.length
    tokens.push(token === '$' ? { value: '$' } : { group: token === '&' ? 0 : Number(token) })
  }
  const result = names.map(name => {
    let replacementSize = 0
    const replaced = name.replace(expression, (...parts) => {
      const expanded = tokens.map(token => token.value !== undefined ? token.value : parts[token.group] ?? '').join('')
      replacementSize += expanded.length
      if (replacementSize > 4096) throw new Error('regexOutput')
      return expanded
    })
    if (replaced.length > 4096) throw new Error('regexOutput')
    return replaced
  })
  parentPort.postMessage({ result })
} catch (reason) {
  parentPort.postMessage({ error: ['regexOutput', 'regexReplacement'].includes(reason?.message) ? reason.message : 'regexSyntax' })
}
`

/** At most 500 filename stems, 120-character pattern/replacement (validated upstream). */
export function previewRegexStems(names: string[], options: RenameOptions): Promise<string[]> {
  if (names.length > 500 || names.some(name => name.length > 1024)) return Promise.reject(new Error('batchRename.error.regexOutput'))
  return new Promise((resolve, reject) => {
    let worker: Worker
    try {
      worker = new Worker(workerSource, {
        eval: true,
        workerData: { names, pattern: options.find, replacement: options.replacement, caseSensitive: options.caseSensitive, replaceAll: options.replaceAll },
        resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, stackSizeMb: 4 }
      })
    } catch { reject(new Error('batchRename.error.regexWorker')); return }
    let settled = false
    const finish = (reason?: string, result?: string[]) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      void worker.terminate().catch(() => {})
      if (reason) reject(new Error(`batchRename.error.${reason}`))
      else resolve(result!)
    }
    const timeout = setTimeout(() => finish('regexTimeout'), 1500)
    worker.once('message', (message: { error?: string; result?: unknown }) => {
      if (message?.error && ['regexReplacement', 'regexOutput', 'regexSyntax'].includes(message.error)) finish(message.error)
      else if (Array.isArray(message?.result) && message.result.length === names.length
        && message.result.every(name => typeof name === 'string' && name.length <= 4096)) finish(undefined, message.result)
      else finish('regexWorker')
    })
    worker.once('error', () => finish('regexWorker'))
    worker.once('exit', () => finish('regexWorker'))
  })
}
