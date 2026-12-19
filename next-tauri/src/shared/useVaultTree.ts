import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { selectTreePaths, type SelectionGesture } from './vaultSelection'
import { ensureAncestorsExpanded, resolveExpandedPaths, type VaultTreeExpandMode } from './vaultTreeExpand'

export function useVaultTree<Row>(
  directories: string[],
  mode: VaultTreeExpandMode,
  activePath: string,
  nodes: Row[],
  visibleRows: (nodes: Row[], expanded: ReadonlySet<string>) => Row[],
  pathOf: (row: Row) => string
) {
  const treeRef = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(() => resolveExpandedPaths(directories, mode, activePath))
  const known = useRef(new Set(directories))
  const previousMode = useRef(mode)
  const [paths, setPaths] = useState<string[]>(activePath ? [activePath] : [])
  const anchor = useRef(activePath)
  const pendingFocus = useRef('')
  const rows = useMemo(() => visibleRows(nodes, expanded), [nodes, expanded, visibleRows])
  const byPath = useMemo(() => new Map(rows.map(row => [pathOf(row), row])), [rows, pathOf])
  const visible = useMemo(() => [...byPath.keys()], [byPath])
  const selected = useMemo(() => new Set(paths), [paths])

  useLayoutEffect(() => {
    const next = previousMode.current === mode
      ? ensureAncestorsExpanded(expanded, activePath)
      : resolveExpandedPaths(directories, mode, activePath)
    if (mode === 'expandAll') {
      for (const path of directories) if (!known.current.has(path)) next.add(path)
    }
    known.current = new Set(directories)
    previousMode.current = mode
    if (next.size !== expanded.size || [...next].some((path) => !expanded.has(path))) setExpanded(next)
  }, [directories, mode, activePath])

  function selectOnly(path: string) {
    anchor.current = path
    setPaths(path ? [path] : [])
  }

  useLayoutEffect(() => {
    setPaths((current) => {
      const next = current.filter((path) => byPath.has(path))
      return next.length === current.length ? current : next
    })
  }, [byPath])
  // The active file may be revealed by the expansion update in this same commit.
  useLayoutEffect(() => { selectOnly(activePath) }, [activePath])

  // Restoring a file should reveal it after the ancestors expand, without
  // moving keyboard focus away from the editor like an explicit Locate action.
  const activeVisible = Boolean(activePath && byPath.has(activePath))
  useLayoutEffect(() => {
    if (!activeVisible) return
    treeRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(activePath)}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [activePath, activeVisible])

  useLayoutEffect(() => {
    const path = pendingFocus.current
    if (!path) return
    pendingFocus.current = ''
    const row = treeRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest' })
  })

  function locate(path: string) {
    if (!path) return
    pendingFocus.current = path
    setExpanded((current) => ensureAncestorsExpanded(current, path))
    selectOnly(path)
  }

  function select(path: string, gesture: SelectionGesture) {
    const start = anchor.current
    setPaths((current) => selectTreePaths(current, path, start, visible, gesture))
    if (!gesture.shiftKey) anchor.current = path
    return !gesture.ctrlKey && !gesture.metaKey && !gesture.shiftKey
  }

  function expand(path: string) {
    setExpanded((current) => new Set(current).add(path))
  }

  function moveFolder(before: string, after: string) {
    const remap = (path: string) => path === before || path.startsWith(`${before}/`) ? after + path.slice(before.length) : path
    known.current = new Set([...known.current].map(remap))
    setExpanded((current) => new Set([...current].map(remap)))
  }

  function toggle(path: string) {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>, openMenu: (row: Row, x: number, y: number) => void) {
    if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return
    const target = event.target as HTMLElement
    const path = target.dataset.path
    if (!path || target.getAttribute('role') !== 'treeitem') return
    const row = byPath.get(path)
    if (!row) return
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault()
      const bounds = target.getBoundingClientRect()
      openMenu(row, bounds.left + 12, bounds.bottom)
      return
    }
    if (event.shiftKey) return
    const index = visible.indexOf(path)
    let next: string | undefined
    const folder = target.hasAttribute('aria-expanded')
    switch (event.key) {
      case 'Home': next = visible[0]; break
      case 'End': next = visible.at(-1); break
      case 'ArrowUp': next = visible[index - 1]; break
      case 'ArrowDown': next = visible[index + 1]; break
      case 'ArrowLeft':
        if (folder && expanded.has(path)) toggle(path)
        else if (path.includes('/')) next = path.slice(0, path.lastIndexOf('/'))
        break
      case 'ArrowRight':
        if (folder && !expanded.has(path)) expand(path)
        else if (visible[index + 1]?.startsWith(path + '/')) next = visible[index + 1]
        break
      default: return
    }
    event.preventDefault()
    if (next) treeRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(next)}"]`)?.focus()
  }

  return { treeRef, expanded, rows, byPath, selected, paths, selectOnly, select, locate, toggle, expand, moveFolder, navigate }
}
