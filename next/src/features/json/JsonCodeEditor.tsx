import { forwardRef } from 'react'
import {
  TextCodeEditor,
  type TextCodeEditorHandle
} from '@/shared/components/TextCodeEditor'
import type { CodeEditorViewState } from '@/shared/components/codeEditorViewState'
import { defaultFindReplaceOptions, type FindReplaceOptions } from '@/shared/components/findReplace'

export type JsonCodeEditorHandle = TextCodeEditorHandle

type JsonCodeEditorProps = {
  value: string
  readOnly?: boolean
  wrap: boolean
  fontSize: number
  fontFamily?: string
  searchQuery: string
  searchOptions?: FindReplaceOptions
  ariaLabel: string
  initialViewState?: CodeEditorViewState
  onChange: (value: string) => void
  transformPastedDocument?: (value: string) => string
  onKeyDown?: (event: KeyboardEvent) => void
  onViewStateChange?: (state: CodeEditorViewState) => void
}

export const JsonCodeEditor = forwardRef<JsonCodeEditorHandle, JsonCodeEditorProps>(function JsonCodeEditor(
  { value, readOnly, wrap, fontSize, fontFamily, searchQuery, searchOptions = defaultFindReplaceOptions, ariaLabel, initialViewState, onChange, transformPastedDocument, onKeyDown, onViewStateChange },
  ref
) {
  return (
    <TextCodeEditor
      ref={ref}
      className="json-editor"
      language="json"
      value={value}
      readOnly={readOnly}
      wrap={wrap}
      fontSize={fontSize}
      fontFamily={fontFamily}
      searchQuery={searchQuery}
      searchOptions={searchOptions}
      ariaLabel={ariaLabel}
      initialViewState={initialViewState}
      onChange={onChange}
      transformPastedDocument={transformPastedDocument}
      onKeyDown={onKeyDown}
      onViewStateChange={onViewStateChange}
    />
  )
})
