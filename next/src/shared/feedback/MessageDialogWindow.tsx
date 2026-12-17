import { useEffect, useLayoutEffect, useState } from 'react'
import { Dialog } from '@/shared/components/Dialog'
import type { MessageDialogOptions } from '@/shared/contracts/app'

export function MessageDialogWindow() {
  const [options, setOptions] = useState<MessageDialogOptions>()
  useEffect(() => { void window.mootool.getMessageDialog().then(setOptions) }, [])
  useLayoutEffect(() => {
    const dialog = document.querySelector<HTMLElement>('.dialog')
    if (dialog) window.mootool.showMessageDialog(dialog.getBoundingClientRect().height)
  }, [options])

  if (!options) return null
  return (
    <Dialog title={options.title} open onClose={() => window.mootool.respondToMessageDialog(false)}
      footer={options.action && (
        <button type="button" className="dialog-button dialog-button--primary" onClick={() => window.mootool.respondToMessageDialog(true)}>
          {options.action}
        </button>
      )}
    >
      <p className="desktop-dialog__message">{options.message}</p>
      {options.detail && <p className="message-dialog__detail">{options.detail}</p>}
    </Dialog>
  )
}
