import { ChevronDown, ChevronUp, CircleX } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useLocalizedMessages } from '../app/localizedMessages'
import { Tooltip } from './components/Tooltip'
import { useToast } from './ToastProvider'
import type { FindReplaceOptions } from './findReplace'
import { findReplaceMessages } from './findReplaceMessages'

export function useFindBar(initiallyVisible = false) {
  const { t } = useLocalizedMessages(findReplaceMessages)
  const showToast = useToast()
  const [visible, setVisible] = useState(initiallyVisible)
  const [focusRequest, setFocusRequest] = useState(0)

  function open() {
    setVisible(true)
    setFocusRequest((value) => value + 1)
  }

  function notify(key: 'noMatches' | 'wrappedStart' | 'wrappedEnd') {
    showToast({ tone: 'info', message: t(key) })
  }

  return { visible, focusRequest, open, close: () => setVisible(false), notify }
}

interface FindReplaceBarProps {
  className: string
  focusRequest: number
  findText: string
  options: FindReplaceOptions
  matchCount: number
  allowRegex?: boolean
  disabled?: boolean
  onFindTextChange: (text: string) => void
  onOptionsChange: (options: FindReplaceOptions) => void
  onFind: (forward: boolean) => void
  onClose: () => void
  replace?: {
    text: string
    count: number
    onChange: (text: string) => void
    onReplace: (all: boolean) => void
  }
}

export function FindReplaceBar({
  className, focusRequest, findText, options, matchCount, allowRegex = true, disabled,
  onFindTextChange, onOptionsChange, onFind, onClose, replace
}: FindReplaceBarProps) {
  const { t } = useLocalizedMessages(findReplaceMessages)
  const input = useRef<HTMLInputElement>(null)
  const enabled = Boolean(findText) && !disabled

  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [focusRequest])

  return (
    <div className={`find-replace-bar ${className}`} onKeyDown={(event) => {
      if (event.nativeEvent.isComposing) return
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault()
        if (enabled) onFind(event.key === 'ArrowDown')
      }
    }}>
      <div className="find-replace-bar__row">
        <input ref={input} aria-label={t('find')} placeholder={t('find')} value={findText}
          onChange={(event) => onFindTextChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault()
            if (enabled) onFind(!event.shiftKey)
            event.currentTarget.focus()
          }} />
        <button type="button" disabled={!enabled} onClick={() => onFind(true)}>{t('find')}</button>
        <div className="find-replace-bar__controls">
          <Tooltip content={t('previous')}>
            <button type="button" className="toolbar-button toolbar-button--icon" aria-label={t('previous')}
              disabled={!enabled} onClick={() => onFind(false)}><ChevronUp size={14} /></button>
          </Tooltip>
          <Tooltip content={t('next')}>
            <button type="button" className="toolbar-button toolbar-button--icon" aria-label={t('next')}
              disabled={!enabled} onClick={() => onFind(true)}><ChevronDown size={14} /></button>
          </Tooltip>
          <span>{t('found', { count: matchCount })}</span>
          {(['matchCase', 'wholeWord', 'regex'] as const).map((key) => (
            key !== 'regex' || allowRegex ? (
              <label key={key}>
                <input type="checkbox" checked={options[key]}
                  onChange={(event) => onOptionsChange({ ...options, [key]: event.target.checked })} />
                {t(key)}
              </label>
            ) : null
          ))}
        </div>
        <Tooltip content={t('close')}>
          <button type="button" className="toolbar-button toolbar-button--icon" aria-label={t('close')}
            onClick={onClose}><CircleX size={16} /></button>
        </Tooltip>
      </div>
      {replace && (
        <div className="find-replace-bar__row">
          <input aria-label={t('replacePlaceholder')} placeholder={t('replacePlaceholder')} value={replace.text}
            onChange={(event) => replace.onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
              event.preventDefault()
              if (enabled) replace.onReplace(false)
            }} />
          <button type="button" disabled={!enabled} onClick={() => replace.onReplace(false)}>{t('replace')}</button>
          <div className="find-replace-bar__controls">
            <button type="button" disabled={!enabled} onClick={() => replace.onReplace(true)}>{t('replaceAll')}</button>
            <span>{t('replaced', { count: replace.count })}</span>
          </div>
        </div>
      )}
    </div>
  )
}
