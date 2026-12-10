import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

interface ZoomAnchor {
  x: number
  y: number
  xRatio: number
  yRatio: number
}

export function useImagePreviewZoom(imageWidth: number, imageHeight: number) {
  const [canvas, setCanvas] = useState<HTMLDivElement | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [zoom, setZoom] = useState(1)
  const [fit, setFit] = useState(true)
  const anchor = useRef<ZoomAnchor>(null)
  const fitZoom = imageWidth && imageHeight && size.width && size.height
    ? Math.min(size.width / imageWidth, size.height / imageHeight)
    : 1
  const effectiveZoom = fit ? fitZoom : zoom
  const currentZoom = useRef(effectiveZoom)
  currentZoom.current = effectiveZoom
  const maximumZoom = Math.max(5, fitZoom * 4)

  useLayoutEffect(() => {
    if (!canvas) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize((size) => size.width === width && size.height === height ? size : { width, height })
    })
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [canvas])

  const updateZoom = useCallback((next: number, x: number, y: number) => {
    if (!canvas) return
    const rect = canvas.querySelector('img')?.getBoundingClientRect()
    if (!rect?.width || !rect.height) return
    const withinImage = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
    anchor.current = withinImage
      ? { x, y, xRatio: (x - rect.left) / rect.width, yRatio: (y - rect.top) / rect.height }
      : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, xRatio: 0.5, yRatio: 0.5 }
    currentZoom.current = next
    setFit(false)
    setZoom(next)
  }, [canvas])

  useEffect(() => {
    if (!canvas || !imageWidth || !imageHeight) return
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return
      event.preventDefault()
      const next = clampZoom(currentZoom.current * Math.exp(-event.deltaY * 0.01), maximumZoom)
      if (Math.abs(next - currentZoom.current) < 0.001) return
      updateZoom(next, event.clientX, event.clientY)
    }
    canvas.addEventListener('wheel', wheel, { passive: false })
    return () => canvas.removeEventListener('wheel', wheel)
  }, [canvas, imageWidth, imageHeight, maximumZoom, updateZoom])

  useLayoutEffect(() => {
    if (!canvas) return
    if (fit) {
      anchor.current = null
      canvas.scrollLeft = 0
      canvas.scrollTop = 0
      return
    }
    const point = anchor.current
    const rect = canvas.querySelector('img')?.getBoundingClientRect()
    if (!point || !rect) return
    canvas.scrollLeft += rect.left + rect.width * point.xRatio - point.x
    canvas.scrollTop += rect.top + rect.height * point.yRatio - point.y
    anchor.current = null
  }, [canvas, fit, zoom, imageWidth, imageHeight])

  function centerZoom(next: number): void {
    if (!canvas || (!fit && next === currentZoom.current)) return
    const rect = canvas.getBoundingClientRect()
    updateZoom(next, rect.left + rect.width / 2, rect.top + rect.height / 2)
  }

  const fitImage = useCallback(() => setFit(true), [])

  return {
    canvasRef: setCanvas,
    fit,
    fitImage,
    effectiveZoom,
    manualZoom: fit ? 1 : zoom,
    zoomIn: () => centerZoom(clampZoom(currentZoom.current * 1.1, maximumZoom)),
    zoomOut: () => centerZoom(clampZoom(currentZoom.current / 1.1, maximumZoom)),
    actualSize: () => centerZoom(1)
  }
}

function clampZoom(value: number, maximum: number): number {
  return Math.min(maximum, Math.max(0.1, value))
}
