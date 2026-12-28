import { useCallback, useContext, useEffect, useEffectEvent, useRef, useState } from 'react'
import { WorkspaceToolActivity } from './useDetachedToolWindows'
import { toolWebviewApis } from '../../platform/api/toolWebviewApi'
import { shellToolWindows } from '../../platform/api/toolWindowApi'
import {
  closedToolWebviewSnapshot,
  type ManagedToolId,
  type ToolWebviewBounds,
  type ToolWebviewPlacement,
  type ToolWebviewSnapshot
} from '../../platform/contracts/toolWebview'

interface ToolWebviewSessionOptions {
  toolId: ManagedToolId
  active: boolean
  autoOpen?: boolean
  containerNotReadyMessage?: string
}

export function useToolWebviewSession({
  toolId,
  active,
  autoOpen = false,
  containerNotReadyMessage = 'The tool WebView container is not ready'
}: ToolWebviewSessionOptions) {
  const api = toolWebviewApis[toolId]
  const reportActivity = useContext(WorkspaceToolActivity)
  const slotRef = useRef<HTMLDivElement>(null)
  const opening = useRef<Promise<ToolWebviewSnapshot> | null>(null)
  const visibility = useRef<Promise<ToolWebviewSnapshot> | null>(null)
  const [snapshot, setSnapshot] = useState(() => closedToolWebviewSnapshot(toolId))
  const [initialized, setInitialized] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')

  const readBounds = useCallback((): ToolWebviewBounds => {
    const slot = slotRef.current
    if (!slot) {
      throw new Error(containerNotReadyMessage)
    }
    const bounds = slot.getBoundingClientRect()
    return {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height)
    }
  }, [containerNotReadyMessage])

  // Navigation can change before the native child has finished opening. All
  // activations must see the same session before deciding whether to show it.
  const open = useCallback(() => {
    opening.current ??= api.open(readBounds()).finally(() => { opening.current = null })
    return opening.current
  }, [api, readBounds])

  // Closing an overlay can request a show before the preceding hide returns.
  // Preserve the order of native visibility changes for this tool.
  const setVisible = useCallback((visible: boolean) => {
    const apply = () => api.setVisible(visible)
    const request = visibility.current?.then(apply, apply) ?? apply()
    visibility.current = request
    return request.finally(() => {
      if (visibility.current === request) visibility.current = null
    })
  }, [api])

  const run = useCallback(async (
    label: string,
    operation: () => Promise<ToolWebviewSnapshot>
  ): Promise<void> => {
    setBusy(label)
    setError('')
    try {
      setSnapshot(await operation())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy('')
    }
  }, [])

  useEffect(() => {
    if (!shellToolWindows.available) return
    return () => reportActivity?.(toolId, false)
  }, [reportActivity, toolId])

  useEffect(() => {
    let cancelled = false
    if (active && shellToolWindows.available) reportActivity?.(toolId, true)
    void (opening.current ?? api.getSnapshot()).then(async (current) => {
      if (cancelled) return
      let next = current
      if (active && autoOpen) {
        // Atomically claim the native view before reading/updating its bounds;
        // a cache retirement racing the preceding read causes a fresh open.
        next = await open()
        if (cancelled) return
        if (next.placement === 'docked') {
          next = await api.updateBounds(readBounds())
          if (cancelled) return
          next = await setVisible(true)
        }
      } else if (current.exists && current.placement === 'docked') {
        if (active) {
          next = await api.updateBounds(readBounds())
          if (cancelled) return
        }
        next = await setVisible(active)
      }
      if (!cancelled) setSnapshot(next)
    }).catch((cause: unknown) => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause))
    }).finally(() => {
      if (cancelled) return
      setInitialized(true)
      // Native children sit above the shell until setVisible(false) completes.
      if (!active && shellToolWindows.available) reportActivity?.(toolId, false)
    })
    return () => {
      cancelled = true
    }
  }, [active, api, autoOpen, open, readBounds, reportActivity, setVisible, toolId])

  const refreshDockedBounds = useEffectEvent((current: ToolWebviewSnapshot) => {
    if (active && slotRef.current && current.exists && current.placement === 'docked') {
      return api.updateBounds(readBounds())
    }
    return current
  })

  const reconcilePlacement = useEffectEvent((placement: ToolWebviewPlacement, current: ToolWebviewSnapshot) => {
    if (placement === 'docked' && current.exists && current.placement === 'docked' && current.visible !== active) {
      return setVisible(active)
    }
    return current
  })

  useEffect(() => {
    if (!shellToolWindows.available) return
    let disposed = false
    let stop: (() => void) | undefined
    void shellToolWindows.subscribe(({ toolId: changed, placement }) => {
      if (changed !== toolId || disposed) return
      // A native window close restores the old docked bounds while hidden.
      // Measure again before showing it, even if the workspace has stopped resizing.
      void api.getSnapshot()
        .then(current => !disposed && placement === 'docked' ? refreshDockedBounds(current) : current)
        .then(current => disposed ? current : reconcilePlacement(placement, current))
        .then(next => { if (!disposed) setSnapshot(next) })
        .catch(() => undefined)
    }).then((unsubscribe) => {
      if (disposed) unsubscribe()
      else stop = unsubscribe
    }).catch(() => undefined)
    return () => { disposed = true; stop?.() }
  }, [api, toolId])

  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => {
      void api.getSnapshot().then(setSnapshot).catch(() => undefined)
    }, 750)
    return () => window.clearInterval(timer)
  }, [active, api])

  useEffect(() => {
    if (!active || !slotRef.current) return
    let frame = 0
    const update = () => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => {
        void api.getSnapshot().then(refreshDockedBounds).then(setSnapshot).catch(() => undefined)
      })
    }
    const observer = new ResizeObserver(update)
    observer.observe(slotRef.current)
    window.addEventListener('resize', update)
    return () => {
      window.cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [active, api])

  return {
    api,
    busy,
    error,
    initialized,
    nativeRuntime: shellToolWindows.available,
    open,
    readBounds,
    run,
    setSnapshot,
    slotRef,
    snapshot
  }
}
