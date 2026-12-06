import DOMPurify from 'dompurify'
import { marked } from 'marked'

export function renderReleaseNotes(notes: string | null | undefined): string {
  if (!notes) return ''
  return DOMPurify.sanitize(marked.parse(notes, { async: false }), {
    ALLOWED_TAGS: ['h1', 'h2', 'h3', 'h4', 'p', 'br', 'strong', 'em', 'del', 'code', 'pre', 'ul', 'ol', 'li', 'blockquote', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
    ALLOWED_ATTR: []
  })
}
