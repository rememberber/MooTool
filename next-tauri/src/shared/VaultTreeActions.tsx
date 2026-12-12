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
  create: Action
  folder: Action
  save: Action
  remove: Action
  git: Action
  toggle: Action
  expanded: boolean
  locate: Action
}

export function VaultTreeActions({ className, create, folder, save, remove, git, toggle, expanded, locate }: VaultTreeActionsProps) {
  const actions = [
    [FilePlus2, create], [FolderPlus, folder], [Save, save], [Trash2, remove],
    [GitBranch, git], [expanded ? FoldVertical : UnfoldVertical, toggle], [LocateFixed, locate]
  ] as const
  return (
    <div className={`vault-tree-actions ${className}`}>
      {actions.map(([Icon, action]) => (
        <button key={action.label} type="button" aria-label={action.label} title={action.label}
          className={action.active ? 'vault-tree-actions__active' : undefined}
          disabled={action.disabled} onClick={action.onClick}>
          <Icon size={16} />
          {action.badge !== undefined && action.badge > 0 && <span className="vault-git-badge">{action.badge > 99 ? '99+' : action.badge}</span>}
        </button>
      ))}
    </div>
  )
}
