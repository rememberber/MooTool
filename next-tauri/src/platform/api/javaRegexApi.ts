import { invoke } from '@tauri-apps/api/core'
import {
  validateJavaRegexInput,
  parseJavaRegexStdout,
  type JavaRegexInput,
  type JavaRegexResult
} from '../../features/regex/javaRegex'

interface JavaRegexRun {
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
  cancelled: boolean
}

export interface JavaRegexApi {
  match(input: JavaRegexInput, signal: AbortSignal): Promise<JavaRegexResult>
}

const browserApi: JavaRegexApi = {
  match: async () => {
    throw new Error('JAVA_REGEX_UNAVAILABLE')
  }
}

const desktopApi: JavaRegexApi = {
  match: async (input, signal) => {
    signal.throwIfAborted()
    validateJavaRegexInput(input)
    const requestId = `java-regex-${Date.now()}-${crypto.randomUUID()}`
    const cancel = () => { void invoke<boolean>('cancel_java_regex', { requestId }).catch(() => undefined) }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const result = await invoke<JavaRegexRun>('match_java_regex', {
        request: { requestId, pattern: input.pattern, source: input.source, options: input.options }
      })
      signal.throwIfAborted()
      if (result.cancelled) throw new Error('REGEX_CANCELLED')
      if (result.timedOut) throw new Error('REGEX_TIMEOUT')
      if (result.exitCode !== 0) throw new Error(result.stderr.trim() || 'JDK 11+ is required')
      return parseJavaRegexStdout(result.stdout)
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
}

export const javaRegexApi: JavaRegexApi = typeof window !== 'undefined' && window.__TAURI_INTERNALS__
  ? desktopApi
  : browserApi
