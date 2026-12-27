import { Children, useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import { useI18n } from '../app/i18n'
import { useSettings } from '../features/settings/SettingsProvider'
import { normalizePaneSizeList, storedPaneSizes } from '../platform/contracts/settings'

export interface PaneLayout {
  id?: string
  legacyId?: string
  defaultLeftMaxWidth?: number
  sizes: readonly number[]
  minimums: readonly number[]
}

interface ResizableColumnsProps {
  id?: string
  legacyId?: string
  className: string
  minimumWidth?: number
  stacked?: boolean
  primaryCollapsed?: boolean
  secondaryCollapsed?: boolean
  defaultSizes: readonly number[]
  minPaneWidths: readonly number[]
  workspace?: { compact?: { below: number; layout: PaneLayout } }
  children: ReactElement | (ReactElement | undefined)[]
}

interface Drag {
  pointerId: number
  index: number
  startX: number
  widths: number[]
}

// Use the rendered widths, including any pane already pinned to its minimum.
// Only the two panes touching the divider may exchange space.
function resizePair(widths: number[], minimums: readonly number[], index: number, delta: number) {
  const next = [...widths]
  const pair = widths[index] + widths[index + 1]
  next[index] = Math.max(minimums[index], Math.min(widths[index] + delta, pair - minimums[index + 1]))
  next[index + 1] = pair - next[index]
  return normalizePaneSizeList(next)
}

export function ResizableColumns({
  id, legacyId, className, stacked = false, primaryCollapsed, secondaryCollapsed,
  defaultSizes, minPaneWidths, minimumWidth = 720, workspace, children
}: ResizableColumnsProps) {
  const { t } = useI18n()
  const { settings, save } = useSettings()
  const host = useRef<HTMLElement>(null)
  const drag = useRef<Drag | null>(null)
  const [width, setWidth] = useState(0)
  const [preview, setPreview] = useState<{ id: string; ratios: number[] }>()
  const [active, setActive] = useState<number | null>(null)
  const isWorkspace = !!workspace
  // Keep the surviving pane in the same keyed array when its neighbour
  // collapses, so the editor undo stack and the image canvas stay mounted.
  const panels = Children.toArray(children).filter((_, index) =>
    !(primaryCollapsed && index === 0) && !(secondaryCollapsed && index === 1))
  const overlay = workspace?.compact && width < workspace.compact.below ? workspace.compact.layout : undefined
  const layout = overlay ?? { id, legacyId, sizes: defaultSizes, minimums: minPaneWidths }
  const key = layout.id
  const count = layout.minimums.length
  const single = primaryCollapsed || secondaryCollapsed || count === 1
  const vertical = !single && (stacked || (isWorkspace && width < layout.minimums.reduce((a, b) => a + b, 0)))
  // WorkspacePanes already switches to a dedicated compact layout. Its
  // remaining two columns can still be resized down to their actual minimums.
  const enabled = !single && !vertical && !!key && (isWorkspace || width >= minimumWidth)
  const saved = key ? storedPaneSizes(settings.layout.paneSizes, key, layout.legacyId, count) : null
  // Reserve room for the overlay without overriding a user-resized sidebar.
  const defaults = normalizePaneSizeList(layout.sizes)
  const limit = overlay?.defaultLeftMaxWidth
  const initial = limit && count === 2 && width * defaults[0] > limit
    ? normalizePaneSizeList([limit, width - limit])
    : defaults
  const ratios = enabled && preview && preview.id === key ? preview.ratios : enabled ? saved ?? initial : initial

  useLayoutEffect(() => {
    if (!host.current) return
    const element = host.current
    const measure = () => setWidth(element.clientWidth)
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    drag.current = null
    setActive(null)
    setPreview(undefined)
  }, [key, enabled, width])

  function widths() {
    return Array.from(host.current!.children).slice(0, count).map(pane => pane.getBoundingClientRect().width)
  }

  function persist(next: number[]) {
    if (!key) return
    const pending = { id: key, ratios: next }
    setPreview(pending)
    const settle = () => setPreview(current => current === pending ? undefined : current)
    void save(value => ({
      ...value,
      layout: { ...value.layout, paneSizes: { ...value.layout.paneSizes, [key]: next } }
    })).then(settle, settle)
  }

  function cancel(pointerId: number) {
    if (drag.current?.pointerId !== pointerId) return
    drag.current = null
    setActive(null)
    setPreview(undefined)
  }

  function resize(index: number, delta: number) {
    const sizes = widths()
    if (sizes.length === count && sizes.every(value => value > 0)) {
      persist(resizePair(sizes, layout.minimums, index, delta))
    }
  }

  const classes = [
    workspace ? 'workspace-panes' : 'resizable-columns',
    !workspace && count === 3 && 'resizable-three-columns',
    workspace && vertical && 'workspace-panes--stacked',
    overlay && 'workspace-panes--right-overlay',
    active !== null && 'resizable-columns--dragging',
    className
  ].filter(Boolean).join(' ')
  // A fractional track below 1fr can leave unused space after another track
  // hits its minimum. Scale all weights together to keep the full row filled.
  const columns = ratios.map((ratio, i) =>
    `minmax(${layout.minimums[i]}px, ${Math.round(ratio * 1_000_000)}fr)`).join(' ')

  return (
    <section ref={host} className={classes} data-pane-layout={!workspace && vertical ? 'stacked' : undefined}
      style={{ gridTemplateColumns: single || (vertical && workspace) ? 'minmax(0, 1fr)' : vertical ? undefined : columns }}>
      {panels}
      {enabled && layout.minimums.slice(1).map((_, index) => (
        <div key={`${key}-${index}`} className={`resize-separator${active === index ? ' resize-separator--active' : ''}`}
          style={{ gridColumn: `${index + 1} / ${index + 2}`, gridRow: '1 / 2' }}
          role="separator" aria-label={t('layout.resizePanels')} aria-orientation="vertical"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratios.slice(0, index + 1).reduce((a, b) => a + b, 0) * 100)}
          tabIndex={0}
          onDoubleClick={() => persist(initial)}
          onPointerDown={event => {
            if (event.button !== 0 || drag.current) return
            event.preventDefault()
            const sizes = widths()
            if (sizes.length !== count || sizes.some(value => value <= 0)) return
            event.currentTarget.setPointerCapture(event.pointerId)
            drag.current = { pointerId: event.pointerId, index, startX: event.clientX, widths: sizes }
            setActive(index)
          }}
          onPointerMove={event => {
            const start = drag.current
            if (!start || start.pointerId !== event.pointerId || start.index !== index) return
            setPreview({ id: key, ratios: resizePair(start.widths, layout.minimums, index, event.clientX - start.startX) })
          }}
          onPointerUp={event => {
            const start = drag.current
            if (!start || start.pointerId !== event.pointerId || start.index !== index) return
            drag.current = null
            setActive(null)
            if (event.clientX === start.startX) setPreview(undefined)
            else persist(resizePair(start.widths, layout.minimums, index, event.clientX - start.startX))
          }}
          onPointerCancel={event => cancel(event.pointerId)}
          onLostPointerCapture={event => cancel(event.pointerId)}
          onKeyDown={event => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            resize(index, event.key === 'ArrowLeft' ? -16 : 16)
          }} />
      ))}
    </section>
  )
}
