import { CircleAlert, CircleCheck, Info, X } from 'lucide-react'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useLocalizedMessages } from '../app/localizedMessages'
import { clipboardApi } from '../platform/api/clipboardApi'
import { toastMessages } from './toastMessages'
import './toast.css'

export const TOOL_TOAST_EVENT = 'mootool://tool-toast'

export type ToastNotice = {
  message: string
  tone: 'info' | 'success' | 'error'
  duration?: number
}

type Toast = ToastNotice & { id: number }
type ShowToast = (notice: ToastNotice) => (() => void) | undefined

const ToastContext = createContext<ShowToast | null>(null)
const visibleToastLimit = 4
const defaultDuration = 3_200

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const nextId = useRef(0)

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((item) => item.id !== id))
  }, [])

  const show = useCallback<ShowToast>((notice) => {
    if (typeof notice?.message !== 'string' || !notice.message.trim()) return
    const toast = { ...notice, id: nextId.current++ }
    setToasts((current) => {
      const distinct = toast.tone === 'error'
        ? current.filter((item) => item.tone !== 'error' || item.message !== toast.message)
        : current
      const next = [...distinct, toast]
      while (next.length > visibleToastLimit) {
        const oldestTransient = next.findIndex((item) => item.tone !== 'error')
        if (oldestTransient < 0) break
        next.splice(oldestTransient, 1)
      }
      return next
    })
    return () => dismiss(toast.id)
  }, [dismiss])

  useLayoutEffect(() => {
    if (!window.__TAURI_INTERNALS__) return
    const webview = getCurrentWebview()
    if (!webview.label.startsWith('tool-')) return
    let disposed = false
    let stop: (() => void) | undefined
    void webview.listen<ToastNotice>(TOOL_TOAST_EVENT, ({ payload }) => {
      if (!disposed) show(payload)
    }).then((unlisten) => {
      if (disposed) unlisten()
      else stop = unlisten
    }).catch(() => undefined)
    return () => { disposed = true; stop?.() }
  }, [show])

  return (
    <ToastContext.Provider value={show}>
      {children}
      {createPortal(
        <div className="toast-viewport" aria-live="polite" aria-relevant="additions">
          {toasts.map((toast) => <ToastCard key={toast.id} toast={toast} dismiss={dismiss} />)}
        </div>,
        document.body
      )}
    </ToastContext.Provider>
  )
}

export function useToast(): ShowToast {
  const show = useContext(ToastContext)
  if (!show) throw new Error('useToast must be used inside ToastProvider')
  return show
}

function ToastCard({ toast, dismiss }: { toast: Toast; dismiss: (id: number) => void }) {
  const { t } = useLocalizedMessages(toastMessages)
  const [copied, setCopied] = useState(false)
  const isError = toast.tone === 'error'
  const duration = toast.duration ?? (isError ? 0 : defaultDuration)
  const Icon = isError ? CircleAlert : toast.tone === 'success' ? CircleCheck : Info

  useEffect(() => {
    if (duration <= 0) return
    const timer = window.setTimeout(() => dismiss(toast.id), duration)
    return () => window.clearTimeout(timer)
  }, [dismiss, duration, toast.id])

  return (
    <div className={`toast toast--${toast.tone}`} role={isError ? 'alert' : 'status'}>
      <Icon className="toast__icon" size={17} aria-hidden="true" />
      <div className="toast__message">{toast.message}</div>
      <div className="toast__actions">
        {isError && <button className="toast__copy" type="button" onClick={() => {
          void clipboardApi.writeText(toast.message).then(() => setCopied(true)).catch(() => setCopied(false))
        }}>{t(copied ? 'copied' : 'copy')}</button>}
        <button className="toast__dismiss" type="button" aria-label={t('dismiss')} onClick={() => dismiss(toast.id)}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}
