import { html } from '@codemirror/lang-html'
import { json } from '@codemirror/lang-json'
import { markdown } from '@codemirror/lang-markdown'
import { CodeEditor } from '../../shared/CodeEditor'
import type { CommandFileFormat } from './commandPaletteState'

const previewLanguages = { text: undefined, json: json(), html: html(), markdown: markdown() }

export default function CommandPreview({ ariaLabel, value, format }: {
  ariaLabel: string
  value: string
  format: CommandFileFormat
}) {
  return <CodeEditor className="command-palette__code" ariaLabel={ariaLabel} readOnly value={value} language={previewLanguages[format]} />
}
