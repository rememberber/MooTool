import { useId, useState } from 'react'
import { useLocalizedMessages } from '../../app/localizedMessages'
import { ToolDialog } from '../../shared/ToolDialog'
import { toolFavoriteMessages } from './toolFavoriteMessages'
import './favoriteActionDialog.css'

type FavoriteActionProps = { onClose(): void; title?: string } & (
  | { prompt: { initialValue?: string; confirmLabel?: string; onConfirm(value: string): void } }
  | { message: string; onConfirm(): void }
)

export function FavoriteActionDialog(props: FavoriteActionProps) {
  const { t } = useLocalizedMessages(toolFavoriteMessages)
  const formId = useId()
  const prompt = 'prompt' in props ? props.prompt : undefined
  const [value, setValue] = useState(prompt?.initialValue ?? '')
  const { onClose, title = t(prompt ? 'dialog.folderPrompt' : 'dialog.confirm') } = props

  return (
    <ToolDialog width={420} title={title} closeLabel={t('dialog.close')} onClose={onClose} footer={
      <>
        <button className="tool-dialog-command" type="button" data-dialog-initial-focus={prompt ? undefined : true} onClick={onClose}>{t('dialog.cancel')}</button>
        {'prompt' in props
          ? <button className="tool-dialog-command tool-dialog-command--primary" form={formId} type="submit" disabled={!value.trim()}>{props.prompt.confirmLabel ?? t('dialog.save')}</button>
          : <button className="tool-dialog-command tool-dialog-command--danger" type="button" onClick={props.onConfirm}>{t('dialog.yes')}</button>}
      </>
    }>
      {'prompt' in props ? (
        <form id={formId} className="favorite-action-prompt" onSubmit={(event) => {
          event.preventDefault()
          if (value.trim()) props.prompt.onConfirm(value)
        }}>
          <input data-dialog-initial-focus aria-label={t('dialog.folderName')} value={value}
            onFocus={(event) => event.currentTarget.select()} onChange={(event) => setValue(event.currentTarget.value)} />
        </form>
      ) : <p className="tool-dialog-message favorite-action-message">{props.message}</p>}
    </ToolDialog>
  )
}
