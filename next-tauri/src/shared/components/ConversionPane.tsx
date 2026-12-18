import type { ReactNode } from 'react'
import { CodeEditor } from '../CodeEditor'
import type { TextCodeEditorLanguage } from '../codeEditorLanguage'

export function ConversionPane({ label, ariaLabel = label, value, language, onChange, actions }: {
  label: string
  ariaLabel?: string
  value: string
  language?: TextCodeEditorLanguage
  onChange?(value: string): void
  actions?: ReactNode
}) {
  return (
    <section className="conversion-pane">
      <header>
        <span>{label}</span>
        {actions && <div className="conversion-pane__actions">{actions}</div>}
      </header>
      <CodeEditor ariaLabel={ariaLabel} value={value} onChange={onChange} readOnly={!onChange}
        language={language} className="text-code-editor conversion-editor" />
    </section>
  )
}
