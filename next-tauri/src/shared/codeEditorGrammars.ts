import type { LanguageSupport } from '@codemirror/language'
import type { Compartment, Extension } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { codeEditorLanguage } from './codeEditorBehavior'
import type { TextCodeEditorLanguage } from './codeEditorLanguage'

export function codeEditorLanguageExtensions(language: TextCodeEditorLanguage, enabled = true): Extension {
  return codeEditorLanguage(languageCache.get(language), enabled)
}

export function configureEditorLanguage(
  view: EditorView,
  compartment: Compartment,
  language: TextCodeEditorLanguage,
  enabled: boolean
): (() => void) | undefined {
  const apply = () => view.dispatch({ effects: compartment.reconfigure(codeEditorLanguageExtensions(language, enabled)) })
  apply()
  if (!enabled || language === 'text' || languageCache.has(language)) return
  let active = true
  // Keep the document editable as plain text if its grammar cannot be loaded.
  void loadCodeEditorLanguage(language).then(() => {
    if (active) apply()
  }, () => {})
  return () => { active = false }
}

// Cache in-flight loads as well as completed grammars across editors in this renderer.
const languageCache = new Map<TextCodeEditorLanguage, LanguageSupport>()
const languageLoads = new Map<TextCodeEditorLanguage, Promise<void>>()

export function loadCodeEditorLanguage(language: TextCodeEditorLanguage): Promise<void> {
  if (language === 'text' || languageCache.has(language)) return Promise.resolve()
  const existing = languageLoads.get(language)
  if (existing) return existing
  const loading = importLanguage(language).then(support => { languageCache.set(language, support) })
    .finally(() => { languageLoads.delete(language) })
  languageLoads.set(language, loading)
  return loading
}

async function importLanguage(language: Exclude<TextCodeEditorLanguage, 'text'>): Promise<LanguageSupport> {
  switch (language) {
    case 'json': return (await import('@codemirror/lang-json')).json()
    case 'markdown': return (await import('@codemirror/lang-markdown')).markdown()
    case 'java': return (await import('@codemirror/lang-java')).java()
    case 'javascript': return (await import('@codemirror/lang-javascript')).javascript()
    case 'typescript': return (await import('@codemirror/lang-javascript')).javascript({ typescript: true })
    case 'python': return (await import('@codemirror/lang-python')).python()
    case 'xml': return (await import('@codemirror/lang-xml')).xml()
    case 'html': return (await import('@codemirror/lang-html')).html()
    case 'yaml': return (await import('@codemirror/lang-yaml')).yaml()
    case 'sql': return (await import('@codemirror/lang-sql')).sql()
  }
}
