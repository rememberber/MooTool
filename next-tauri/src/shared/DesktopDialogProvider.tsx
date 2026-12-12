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
import { errorMessage } from './errors'

type PromptOptions = {
  title: string
  confirmLabel: string
  placeholder?: string
  choices?: { value: string; label: string }[]
  submit(value: string): Promise<void>
}

type DialogRequest = { id: number } & (
  | { kind: 'confirm'; message: string; dangerous: boolean; confirmLabel?: string; resolve(value: boolean): void }
  | { kind: 'prompt'; message: string; defaultValue: string; options?: PromptOptions; resolve(value: string | null): void }
)
type DialogResult = string | boolean | null

interface DesktopDialogContextValue {
  confirm(message: string, options?: { dangerous?: boolean; confirmLabel?: string }): Promise<boolean>
  prompt(message: string, defaultValue?: string, options?: PromptOptions): Promise<string | null>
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
      enqueue({ id: nextId.current++, kind: 'confirm', message, confirmLabel: options?.confirmLabel, dangerous: options?.dangerous ?? false, resolve })
    }),
    prompt: (message, defaultValue = '', options) => new Promise((resolve) => {
      enqueue({ id: nextId.current++, kind: 'prompt', message, defaultValue, options, resolve })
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
  const options = request.kind === 'prompt' ? request.options : undefined
  const confirmLabel = request.kind === 'confirm' ? request.confirmLabel : options?.confirmLabel
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const invalid = Boolean(options && !options.choices && !input.trim())
  const close = () => { if (!pending.current) onResolve(null) }
  const change = (value: string) => { setInput(value); setError('') }
  async function submit() {
    if (pending.current || invalid) return
    if (options) {
      pending.current = true
      setSubmitting(true)
      setError('')
      try {
        await options.submit(input)
      } catch (cause) {
        setError(errorMessage(cause, 'dialog.submit'))
        return
      } finally {
        pending.current = false
        setSubmitting(false)
      }
    }
    onResolve(request.kind === 'prompt' ? input : true)
  }
  return (
    <ToolDialog width={options ? 440 : 420} title={options?.title ?? t(request.kind === 'prompt' ? 'dialog.inputTitle' : 'dialog.confirmTitle')}
      closeLabel={t('settings.close')} onClose={close} onSubmit={() => void submit()}
      footer={<>
        <button className="tool-dialog-command" type="button" disabled={submitting} data-dialog-initial-focus={dangerous || undefined} onClick={close}>{t('dialog.cancel')}</button>
        <button className={`tool-dialog-command tool-dialog-command--${dangerous ? 'danger' : 'primary'}`} type="submit" disabled={invalid || submitting}
          data-dialog-initial-focus={request.kind === 'confirm' && !dangerous || undefined}>{confirmLabel ?? t('dialog.confirm')}</button>
      </>}>
      <p className="tool-dialog-message">{request.message}</p>
      {request.kind === 'prompt' && (options?.choices
        ? <select className="tool-dialog-field" aria-label={request.message} data-dialog-initial-focus disabled={submitting}
            value={input} onChange={(event) => change(event.target.value)}>
            {options.choices.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        : <input className="tool-dialog-field" aria-label={request.message} data-dialog-initial-focus readOnly={submitting}
            placeholder={options?.placeholder} value={input} onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => change(event.target.value)} />)}
      {error && <p role="alert" className="tool-dialog-error">{error}</p>}
    </ToolDialog>
  )
}

export function useDesktopDialog(): DesktopDialogContextValue {
  const value = useContext(DesktopDialogContext)
  if (!value) throw new Error('useDesktopDialog must be used inside DesktopDialogProvider')
  return value
}
