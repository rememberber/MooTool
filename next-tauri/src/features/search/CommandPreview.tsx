import { CodeEditor } from '../../shared/CodeEditor'
import type { CommandFileFormat } from './commandPaletteState'

export default function CommandPreview({ ariaLabel, value, format }: {
  ariaLabel: string
  value: string
  format: CommandFileFormat
}) {
  return <CodeEditor className="command-palette__code" ariaLabel={ariaLabel} readOnly value={value} language={format} />
}
