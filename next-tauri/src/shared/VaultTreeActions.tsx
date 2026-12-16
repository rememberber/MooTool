import { Tooltip } from './components/Tooltip'
import { FilePlus2, FoldVertical, FolderPlus, GitBranch, LocateFixed, Save, Trash2, UnfoldVertical } from 'lucide-react'
import type { MouseEventHandler } from 'react'

type Action = {
  label: string
  onClick: MouseEventHandler<HTMLButtonElement>
  disabled?: boolean
  active?: boolean
  badge?: number
}

type VaultTreeActionsProps = {
  className: string
  tooltipSide?: 'bottom' | 'top'
  create: Action
  folder: Action
  save: Action
  remove: Action
  git: Action
  toggle: Action
  expanded: boolean
  locate: Action
}

export function VaultTreeActions({ className, tooltipSide, create, folder, save, remove, git, toggle, expanded, locate }: VaultTreeActionsProps) {
  const actions = [
    [FilePlus2, create], [FolderPlus, folder], [Save, save], [Trash2, remove],
    [GitBranch, git], [expanded ? FoldVertical : UnfoldVertical, toggle], [LocateFixed, locate]
  ] as const
  return (
    <div className={`vault-tree-actions ${className}`}>
      {actions.map(([Icon, action]) => {
        const count = action.badge ?? 0
        const label = count > 0 ? `${action.label} (${count})` : action.label
        return <Tooltip key={action.label} content={label} side={tooltipSide}>
          <button type="button" aria-label={label}
            className={action.active ? 'vault-tree-actions__active' : undefined}
            disabled={action.disabled} onClick={action.onClick}>
            <Icon size={16} />
            {count > 0 && <span className="vault-git-badge">{count > 99 ? '99+' : count}</span>}
          </button>
        </Tooltip>
      })}
    </div>
  )
}
