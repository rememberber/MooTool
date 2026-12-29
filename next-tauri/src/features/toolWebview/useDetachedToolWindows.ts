import { createContext, useEffect, useRef, useState } from 'react'
import { shellToolWindows } from '../../platform/api/toolWindowApi'
import type { ManagedToolId, ToolWebviewBounds, ToolWebviewPlacement } from '../../platform/contracts/toolWebview'

function createWorkspaceActivity(report: (tool: ManagedToolId, active: boolean) => void) {
  let pending: Promise<void> | undefined
  return {
    report,
    beginSwitch() {
      let finish!: () => void
      const showing = new Promise<void>(resolve => { finish = resolve })
      pending = showing
      return () => {
        if (pending === showing) pending = undefined
        finish()
      }
    },
    async waitForSwitch() {
      // A rapid A → B → C can cancel B and start C in the same React commit.
      while (pending) await pending
    }
  }
}

export const WorkspaceToolActivity = createContext<ReturnType<typeof createWorkspaceActivity> | null>(null)

export function useDetachedToolWindows() {
  // Several previously selected tools may still be hiding after rapid navigation.
  const [workspaceTools, setWorkspaceTools] = useState<ReadonlySet<ManagedToolId>>(() => new Set())
  const [activity] = useState(() => createWorkspaceActivity((toolId, active) => {
    setWorkspaceTools(current => {
      if (current.has(toolId) === active) return current
      const next = new Set(current)
      if (active) next.add(toolId)
      else next.delete(toolId)
      return next
    })
  }))

  const [detached, setDetached] = useState<ReadonlySet<ManagedToolId>>(() => new Set())
  const [pending, setPending] = useState<ReadonlySet<ManagedToolId>>(() => new Set())
  const running = useRef(new Set<ManagedToolId>())

  function updatePlacement(toolId: ManagedToolId, placement: ToolWebviewPlacement) {
    setDetached((current) => {
      const next = new Set(current)
      if (placement === 'detached') next.add(toolId)
      else next.delete(toolId)
      return next
    })
  }

  useEffect(() => {
    if (!shellToolWindows.available) return
    let disposed = false
    let stop: (() => void) | undefined
    const changed = new Set<ManagedToolId>()
    void shellToolWindows.subscribe(({ toolId, placement }) => {
      changed.add(toolId)
      if (!disposed) updatePlacement(toolId, placement)
    }).then(async (unsubscribe) => {
      if (disposed) {
        unsubscribe()
        return
      }
      stop = unsubscribe
      const initiallyDetached = await shellToolWindows.listDetached()
      if (disposed) return
      setDetached((current) => new Set([
        ...initiallyDetached.filter((id) => !changed.has(id)),
        ...current
      ]))
    }).catch(() => undefined)
    return () => { disposed = true; stop?.() }
  }, [])

  async function toggle(toolId: ManagedToolId, bounds: ToolWebviewBounds, visibleWhenDocked: boolean) {
    if (running.current.has(toolId)) return
    running.current.add(toolId)
    setPending(new Set(running.current))
    try {
      const snapshot = detached.has(toolId)
        ? await shellToolWindows.dock(toolId, bounds, visibleWhenDocked)
        : await shellToolWindows.detach(toolId, bounds)
      updatePlacement(toolId, snapshot.placement)
    } finally {
      running.current.delete(toolId)
      setPending(new Set(running.current))
    }
  }

  return { available: shellToolWindows.available, detached, pending, toggle, activity, overlayReady: workspaceTools.size === 0 }
}
