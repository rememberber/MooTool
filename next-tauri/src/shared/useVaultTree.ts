import { useLayoutEffect, useRef, useState } from 'react'
import { selectTreePaths, type SelectionGesture } from './vaultSelection'
import { ensureAncestorsExpanded, resolveExpandedPaths, type VaultTreeExpandMode } from './vaultTreeExpand'

export function useVaultTree<Row>(
  directories: string[],
  mode: VaultTreeExpandMode,
  activePath: string,
  visibleRows: (expanded: ReadonlySet<string>) => Row[],
  pathOf: (row: Row) => string
) {
  const treeRef = useRef<HTMLDivElement>(null)
  const [expanded, setExpanded] = useState(() => resolveExpandedPaths(directories, mode, activePath))
  const known = useRef(new Set(directories))
  const previousMode = useRef(mode)
  const [paths, setPaths] = useState<string[]>(activePath ? [activePath] : [])
  const anchor = useRef(activePath)
  const pendingFocus = useRef('')
  const rows = visibleRows(expanded)
  const visible = rows.map(pathOf)
  const visibleKey = JSON.stringify(visible)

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
    const available = new Set(visible)
    setPaths((current) => {
      const next = current.filter((path) => available.has(path))
      return next.length === current.length ? current : next
    })
  }, [visibleKey])
  // The active file may be revealed by the expansion update in this same commit.
  useLayoutEffect(() => { selectOnly(activePath) }, [activePath])

  // Restoring a file should reveal it after the ancestors expand, without
  // moving keyboard focus away from the editor like an explicit Locate action.
  const activeVisible = Boolean(activePath && visible.includes(activePath))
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

  return { treeRef, expanded, rows, paths, selectOnly, select, locate, toggle, expand, moveFolder }
}
