import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SettingsProvider } from '../settings/SettingsProvider'
import { validateMessageCatalog } from '../../app/localizedMessages'
import { vaultGitMessages } from './vaultGitMessages'
import { GitDiffView } from './GitDiffView'

const labels = {
  title: 'Diff',
  before: 'Before',
  after: 'After',
  empty: 'Empty',
  binary: 'Binary',
  tooLarge: 'Too large',
  file: 'File'
}

describe('GitDiffView', () => {
  it('keeps the shared Git panel labels aligned across locales', () => {
    expect(validateMessageCatalog(vaultGitMessages)).toEqual([])
  })

  it('labels the before and after editors with the git status', () => {
    const html = renderToStaticMarkup(createElement(SettingsProvider, null, createElement(GitDiffView, {
      files: [{ path: 'Work/note.md', status: ' M', before: 'alpha\nkeep', after: 'beta\nkeep', preview: 'text' }],
      selectedPath: 'Work/note.md',
      onSelectPath: () => undefined,
      labels
    })))
    expect(html).toContain('Before')
    expect(html).toContain('After')
    expect(html).toContain('M  Work/note.md')
    expect(html).toContain('git-diff-editor')
    expect(html).toContain('切换为上下布局')
  })

  it('shows the binary placeholder instead of editors', () => {
    const html = renderToStaticMarkup(createElement(SettingsProvider, null, createElement(GitDiffView, {
      files: [{ path: 'image.png', status: 'A', before: '', after: '', preview: 'binary' }],
      selectedPath: 'image.png',
      onSelectPath: () => undefined,
      labels
    })))
    expect(html).toContain('Binary')
    expect(html).not.toContain('git-diff-editor')
  })
})
