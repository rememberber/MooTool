import { Fragment, type ReactElement } from 'react'
import { ResizableColumns, type PaneLayout } from './ResizableColumns'
import './workspacePanes.css'

export function WorkspacePanes({ className, layout, compact, left, editor, right }: {
  className: string
  layout: PaneLayout
  compact?: { below: number; layout: PaneLayout }
  left?: ReactElement
  editor: ReactElement
  right?: ReactElement
}) {
  return (
    <ResizableColumns className={className} id={layout.id} legacyId={layout.legacyId}
      defaultSizes={layout.sizes} minPaneWidths={layout.minimums} workspace={{ compact: right ? compact : undefined }}>
      {left && <Fragment key="left">{left}</Fragment>}
      <Fragment key="editor">{editor}</Fragment>
      {right && <Fragment key="right">{right}</Fragment>}
    </ResizableColumns>
  )
}
