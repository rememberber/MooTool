import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren
} from 'react'
import { useI18n } from '../app/i18n'
import { ToolDialog } from './ToolDialog'

type DialogRequest = { id: number } & (
  | { kind: 'confirm'; message: string; dangerous: boolean; resolve(value: boolean): void }
  | { kind: 'prompt'; message: string; defaultValue: string; resolve(value: string | null): void }
)
type DialogResult = string | boolean | null

interface DesktopDialogContextValue {
  confirm(message: string, options?: { dangerous?: boolean }): Promise<boolean>
  prompt(message: string, defaultValue?: string): Promise<string | null>
}

const DesktopDialogContext = createContext<DesktopDialogContextValue | undefined>(undefined)

export function DesktopDialogProvider({ children }: PropsWithChildren) {
  const [request, setRequest] = useState<DialogRequest>()
  const queue = useRef<DialogRequest[]>([])
  const nextId = useRef(0)

  const enqueue = useCallback((item: DialogRequest) => {
    queue.current.push(item)
    if (queue.current.length === 1) setRequest(item)
  }, [])

  function settle(item: DialogRequest, value: DialogResult) {
    if (item !== queue.current[0]) return
    queue.current.shift()
    setRequest(queue.current[0])
    resolveDialog(item, value)
  }

  useEffect(() => () => {
    for (const item of queue.current.splice(0)) resolveDialog(item, null)
  }, [])

  const value = useMemo<DesktopDialogContextValue>(() => ({
    confirm: (message, options) => new Promise((resolve) => {
      enqueue({ id: nextId.current++, kind: 'confirm', message, dangerous: options?.dangerous ?? false, resolve })
    }),
    prompt: (message, defaultValue = '') => new Promise((resolve) => {
      enqueue({ id: nextId.current++, kind: 'prompt', message, defaultValue, resolve })
    })
  }), [enqueue])

  return (
    <DesktopDialogContext.Provider value={value}>
      {children}
      {request && <DesktopDialog key={request.id} request={request} onResolve={(result) => settle(request, result)} />}
    </DesktopDialogContext.Provider>
  )
}

function resolveDialog(request: DialogRequest, value: DialogResult) {
  if (request.kind === 'confirm') request.resolve(value === true)
  else request.resolve(typeof value === 'string' ? value : null)
}

function DesktopDialog({ request, onResolve }: { request: DialogRequest; onResolve: (value: DialogResult) => void }) {
  const { t } = useI18n()
  const [input, setInput] = useState(request.kind === 'prompt' ? request.defaultValue : '')
  const dangerous = request.kind === 'confirm' && request.dangerous
  const close = () => onResolve(null)
  return (
    <ToolDialog width={420} title={t(request.kind === 'prompt' ? 'dialog.inputTitle' : 'dialog.confirmTitle')}
      closeLabel={t('settings.close')} onClose={close} onSubmit={() => onResolve(request.kind === 'prompt' ? input : true)}
      footer={<>
        <button className="tool-dialog-command" type="button" data-dialog-initial-focus={dangerous || undefined} onClick={close}>{t('dialog.cancel')}</button>
        <button className={`tool-dialog-command tool-dialog-command--${dangerous ? 'danger' : 'primary'}`} type="submit"
          data-dialog-initial-focus={request.kind === 'confirm' && !dangerous || undefined}>{t('dialog.confirm')}</button>
      </>}>
      <p className="tool-dialog-message">{request.message}</p>
      {request.kind === 'prompt' && <input className="tool-dialog-field" aria-label={request.message} data-dialog-initial-focus
        value={input} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setInput(event.target.value)} />}
    </ToolDialog>
  )
}

export function useDesktopDialog(): DesktopDialogContextValue {
  const value = useContext(DesktopDialogContext)
  if (!value) throw new Error('useDesktopDialog must be used inside DesktopDialogProvider')
  return value
}
