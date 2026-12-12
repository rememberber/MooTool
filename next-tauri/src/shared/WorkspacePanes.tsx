import { Fragment, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react'
import { useI18n } from '../app/i18n'
import { useSettings } from '../features/settings/SettingsProvider'
import { normalizePaneSizeList, storedPaneSizes } from '../platform/contracts/settings'
import './workspacePanes.css'

export interface WorkspacePaneLayout {
  id?: string
  legacyId?: string
  sizes: readonly number[]
  minimums: readonly number[]
}

interface Resize {
  layout: WorkspacePaneLayout
  index: number
  pointer: number
  start: number
  widths: number[]
}

const dividerWidth = 6

export function WorkspacePanes({ className, layout, compact, left, editor, right }: {
  className: string
  layout: WorkspacePaneLayout
  compact?: { below: number; layout: WorkspacePaneLayout }
  left?: ReactElement
  editor: ReactElement
  right?: ReactElement
}) {
  const { t } = useI18n()
  const { settings, save } = useSettings()
  const host = useRef<HTMLElement>(null)
  const resize = useRef<Resize | undefined>(undefined)
  const [width, setWidth] = useState(0)
  const [preview, setPreview] = useState<{ layout: WorkspacePaneLayout; sizes: number[] }>()
  const overlayLayout = right && compact && width < compact.below ? compact.layout : undefined
  const current = overlayLayout ?? layout
  const count = current.minimums.length
  const gap = dividerWidth * (count - 1)
  const stacked = count > 1 && width < current.minimums.reduce((sum, size) => sum + size, gap)
  const saved = current.id ? storedPaneSizes(settings.layout.paneSizes, current.id, current.legacyId, count) : null
  const sizes = preview?.layout === current ? preview.sizes : saved ?? current.sizes

  useLayoutEffect(() => {
    const element = host.current
    if (!element) return
    const measure = () => setWidth(element.clientWidth)
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (resize.current && (resize.current.layout !== current || stacked)) {
      resize.current = undefined
      setPreview(undefined)
    }
  }, [current, stacked])

  function paneWidths(): number[] {
    return Array.from(host.current?.children ?? []).slice(0, count).map((pane) => pane.getBoundingClientRect().width)
  }

  function resizeAdjacent(index: number, delta: number, widths: number[]): number[] {
    const next = [...widths]
    const pair = widths[index] + widths[index + 1]
    next[index] = Math.max(current.minimums[index], Math.min(widths[index] + delta, pair - current.minimums[index + 1]))
    next[index + 1] = pair - next[index]
    return normalizePaneSizeList(next)
  }

  function persist(next: number[]): void {
    const id = current.id
    if (!id) return
    const pending = { layout: current, sizes: next }
    setPreview(pending)
    const settle = () => setPreview((value) => value === pending ? undefined : value)
    void save((value) => ({ ...value, layout: { ...value.layout, paneSizes: { ...value.layout.paneSizes, [id]: next } } }))
      .then(settle, settle)
  }

  return (
    <section ref={host} className={`workspace-panes ${className}${overlayLayout ? ' workspace-panes--right-overlay' : ''}${stacked ? ' workspace-panes--stacked' : ''}`}
      style={{
        gridTemplateColumns: stacked ? 'minmax(0, 1fr)' : sizes.map((size, index) => `minmax(${count === 1 ? 0 : current.minimums[index]}px, ${size}fr)`).join(' '),
        columnGap: `${dividerWidth}px`,
        '--workspace-divider-offset': `${dividerWidth / 2}px`
      } as CSSProperties}>
      {left && <Fragment key="left">{left}</Fragment>}
      <Fragment key="editor">{editor}</Fragment>
      {right && <Fragment key="right">{right}</Fragment>}
      {!stacked && current.minimums.slice(1).map((_, index) => (
        <div key={`${current.id}-${index}`} className="workspace-divider" style={{ gridColumn: `${index + 1} / ${index + 2}`, gridRow: '1 / 2' }}
          role="separator" aria-label={t('layout.resizePanels')} aria-orientation="vertical"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(normalizePaneSizeList(sizes)[index] * 100)} tabIndex={0}
          onDoubleClick={() => persist(normalizePaneSizeList(current.sizes))}
          onPointerDown={(event) => {
            if (event.button !== 0 || resize.current) return
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            resize.current = { layout: current, index, pointer: event.pointerId, start: event.clientX, widths: paneWidths() }
          }}
          onPointerMove={(event) => {
            const drag = resize.current
            if (drag?.layout !== current || drag.pointer !== event.pointerId || drag.index !== index) return
            setPreview({ layout: current, sizes: resizeAdjacent(index, event.clientX - drag.start, drag.widths) })
          }}
          onPointerUp={(event) => {
            const drag = resize.current
            if (drag?.layout !== current || drag.pointer !== event.pointerId || drag.index !== index) return
            resize.current = undefined
            persist(resizeAdjacent(index, event.clientX - drag.start, drag.widths))
          }}
          onLostPointerCapture={(event) => {
            if (resize.current?.pointer !== event.pointerId) return
            resize.current = undefined
            setPreview(undefined)
          }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            persist(resizeAdjacent(index, event.key === 'ArrowLeft' ? -16 : 16, paneWidths()))
          }} />
      ))}
    </section>
  )
}
