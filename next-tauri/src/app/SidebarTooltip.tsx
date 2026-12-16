import type { ComponentProps } from 'react'
import { Tooltip } from '../shared/components/Tooltip'

export function SidebarTooltip(props: ComponentProps<typeof Tooltip>) {
  return <span className="sidebar-tooltip-trigger"><Tooltip {...props} /></span>
}
