import { useMemo, useRef, useState } from 'react'
import type { VaultGitDiffFile } from '../../platform/contracts/vault'
import { PaneLayoutButton } from '../../shared/components/PaneLayoutButton'
import { DiffCodeEditor, type DiffEditorHandle, type DiffEditorScroll } from '../../shared/DiffCodeEditor'
import { gitDiffDecorations, gitDiffLanguage } from './gitDiffDecorations'

export function GitDiffView({ files, selectedPath, onSelectPath, error, labels }: {
  files: VaultGitDiffFile[]
  error?: string
  selectedPath: string
  onSelectPath(path: string): void
  labels: { title: string; before: string; after: string; empty: string; binary: string; tooLarge: string; file: string }
}) {
  const [stacked, setStacked] = useState(false)
  const file = files.find((item) => item.path === selectedPath) ?? files[0]
  const decorations = useMemo(
    () => file?.preview === 'text' ? gitDiffDecorations(file.before, file.after) : { left: [], right: [] },
    [file]
  )
  const language = useMemo(() => gitDiffLanguage(file?.path ?? ''), [file?.path])
  const leftEditorRef = useRef<DiffEditorHandle>(null)
  const rightEditorRef = useRef<DiffEditorHandle>(null)
  const syncingScroll = useRef(false)

  function syncEditorScroll(scroll: DiffEditorScroll, target: DiffEditorHandle | null): void {
    if (!target || syncingScroll.current) return
    syncingScroll.current = true
    target.syncScroll(scroll.scrollTop, scroll.scrollLeft)
    window.requestAnimationFrame(() => { syncingScroll.current = false })
  }

  return (
    <section className="git-diff">
      <header className="git-diff__header">
        <h3>{labels.title}</h3>
        {files.length > 1 ? (
          <select aria-label={labels.file} value={file?.path ?? ''} onChange={(event) => onSelectPath(event.target.value)}>
            {files.map((item) => <option key={`${item.status}-${item.originalPath ?? ''}-${item.path}`} value={item.path}>{diffFileLabel(item)}</option>)}
          </select>
        ) : file ? <code title={diffFileLabel(file)}>{diffFileLabel(file)}</code> : null}
        {file?.preview === 'text' && <PaneLayoutButton stacked={stacked} onChange={setStacked} iconOnly />}
      </header>
      {error ? <div className="git-diff__empty" role="alert">{error}</div> : !file ? <div className="git-diff__empty">{labels.empty}</div> : file.preview !== 'text' ? (
        <div className="git-diff__empty">{file.preview === 'binary' ? labels.binary : labels.tooLarge}</div>
      ) : (
        <div className="git-diff__comparison" data-pane-layout={stacked ? 'stacked' : undefined}>
          <div className="git-diff__pane">
            <span>{labels.before}</span>
            <DiffCodeEditor
              className="text-code-editor diff-editor git-diff-editor"
              ref={leftEditorRef}
              ariaLabel={labels.before}
              decorations={decorations.left}
              extensions={language}
              key={file.path}
              value={file.before}
              onScroll={(scroll) => syncEditorScroll(scroll, rightEditorRef.current)}
            />
          </div>
          <div className="git-diff__pane">
            <span>{labels.after}</span>
            <DiffCodeEditor
              className="text-code-editor diff-editor git-diff-editor"
              ref={rightEditorRef}
              ariaLabel={labels.after}
              decorations={decorations.right}
              extensions={language}
              key={file.path}
              value={file.after}
              onScroll={(scroll) => syncEditorScroll(scroll, leftEditorRef.current)}
            />
          </div>
        </div>
      )}
    </section>
  )
}

function diffFileLabel(file: VaultGitDiffFile): string {
  const path = file.originalPath ? `${file.originalPath} → ${file.path}` : file.path
  return `${file.status.trim() || 'M'}  ${path}`
}
