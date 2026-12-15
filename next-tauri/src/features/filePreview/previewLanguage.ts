import type { Extension } from '@codemirror/state'
import { useEffect, useState } from 'react'
import { richCodeDocumentLimit } from '../../shared/codeEditorBehavior'
import { previewLanguage, type PreviewLanguage } from './filePreview'

async function loadLanguage(language: Exclude<PreviewLanguage, 'text'>): Promise<Extension> {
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

export function usePreviewLanguage(name: string, length: number) {
  const language = length > 0 && length <= richCodeDocumentLimit ? previewLanguage(name) : 'text'
  const [loaded, setLoaded] = useState<{ language: PreviewLanguage; extension: Extension }>()
  useEffect(() => {
    if (language === 'text') return
    let active = true
    // A missing syntax module must not prevent reading the file as plain text.
    void loadLanguage(language).then(extension => {
      if (active) setLoaded({ language, extension })
    }).catch(() => {})
    return () => { active = false }
  }, [language])
  return loaded?.language === language ? loaded.extension : undefined
}
