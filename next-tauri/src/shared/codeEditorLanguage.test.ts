import type { EditorView } from '@codemirror/view'
import { describe, expect, it, vi } from 'vitest'
import { codeFileLanguage, resolveTextCodeEditorLanguage, textCodeEditorLanguages } from './codeEditorLanguage'

describe('resolveTextCodeEditorLanguage', () => {
  it('maps MIME types used by Quick Note and HTTP bodies', () => {
    expect(resolveTextCodeEditorLanguage(' Application/Problem+JSON; charset=utf-8')).toBe('json')
    expect(resolveTextCodeEditorLanguage('text/plain; name=example.json')).toBe('text')
    expect(resolveTextCodeEditorLanguage('application/json')).toBe('json')
    expect(resolveTextCodeEditorLanguage('application/problem+json')).toBe('json')
    expect(resolveTextCodeEditorLanguage('text/markdown')).toBe('markdown')
    expect(resolveTextCodeEditorLanguage('text/typescript')).toBe('typescript')
    expect(resolveTextCodeEditorLanguage('application/xml')).toBe('xml')
    expect(resolveTextCodeEditorLanguage('text/html')).toBe('html')
  })

  it('uses the same file extensions in previews, note imports and Git diffs', () => {
    expect(codeFileLanguage('folder/README.Markdown')).toBe('markdown')
    expect(codeFileLanguage('folder/settings.jsonc')).toBe('json')
    expect(codeFileLanguage('folder\\App.TSX')).toBe('typescript')
    expect(codeFileLanguage('folder.js/README')).toBe('text')
    expect(codeFileLanguage('notes.constructor')).toBe('text')
  })

  it('accepts short runtime names and safely falls back to text', () => {
    expect(resolveTextCodeEditorLanguage('node')).toBe('javascript')
    expect(resolveTextCodeEditorLanguage('py')).toBe('python')
    expect(resolveTextCodeEditorLanguage('yml')).toBe('yaml')
    expect(resolveTextCodeEditorLanguage('unknown/type')).toBe('text')
    expect(resolveTextCodeEditorLanguage()).toBe('text')
  })
})

describe('on-demand editor grammars', () => {
  it('loads each supported language and preserves syntax support', async () => {
    const { configureEditorLanguage, loadCodeEditorLanguage, codeEditorLanguageExtensions } = await import('./codeEditorGrammars')
    const { Compartment, EditorState } = await import('@codemirror/state')
    const { syntaxTree } = await import('@codemirror/language')
    for (const language of textCodeEditorLanguages) {
      const loading = loadCodeEditorLanguage(language)
      if (language !== 'text') expect(loadCodeEditorLanguage(language)).toBe(loading)
      // A second editor can switch back to plain text before this shared load completes.
      const dispatch = vi.fn()
      const view = { dispatch } as unknown as EditorView
      const slot = new Compartment()
      const dispose = configureEditorLanguage(view, slot, language, true)
      dispose?.()
      configureEditorLanguage(view, slot, 'text', true)
      await loading
      expect(dispatch).toHaveBeenCalledTimes(2)
      const state = EditorState.create({ doc: '{}', extensions: codeEditorLanguageExtensions(language) })
      if (language === 'json') expect(syntaxTree(state).topNode.name).toBe('JsonText')
      expect(syntaxTree(state).length).toBe(language === 'text' ? 0 : 2)
      const large = EditorState.create({ doc: '{}', extensions: codeEditorLanguageExtensions(language, false) })
      expect(syntaxTree(large).length).toBe(0)
    }
  })
})
