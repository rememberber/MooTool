import { compareText } from './diffSegments'
import type { TextDiffInput, TextDiffReply } from './textDiffTask'

self.onmessage = ({ data }: MessageEvent<TextDiffInput>) => {
  let reply: TextDiffReply
  try {
    reply = { result: compareText(data.left, data.right, data.ignoreWhitespace) }
  } catch (error) {
    reply = { error: error instanceof Error ? error.message : String(error) }
  }
  self.postMessage(reply)
}
