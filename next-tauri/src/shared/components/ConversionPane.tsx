import type { ReactNode } from 'react'
import { SendToolText, type ToolTextSource } from './SendToolText'
import { CodeEditor } from '../CodeEditor'
import type { TextCodeEditorLanguage } from '../codeEditorLanguage'

export function ConversionPane({ source, label, ariaLabel = label, value, language, onChange, actions }: {
  source?: ToolTextSource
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
        {source && <SendToolText source={source} value={value} label={label} />}
      </header>
      <CodeEditor ariaLabel={ariaLabel} value={value} onChange={onChange} readOnly={!onChange}
        language={language} className="text-code-editor conversion-editor" />
    </section>
  )
}
